#!/usr/bin/env node
// Every tool that acts refuses a call without the current rule receipt (scripts/rule-gate.js, docs/plan/done/rule-receipt-gate.md); read-only tools never ask for one.
import { home, dataDir } from './setup.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'rule-gate-test-')));
fs.mkdirSync(path.join(tmp, 'data'));
fs.writeFileSync(path.join(tmp, 'data', 'setting.json'), JSON.stringify({ folders: [tmp] }));
process.env.AKI_MCP_DATA_DIR = path.join(tmp, 'data');
const { createRuleGate, isGated, withReceipt } = await import('../scripts/rule-gate.js');

// The check alone, against a fake assembler whose receipt the test controls.
const A = `sha256:${'a'.repeat(64)}`;
const B = `sha256:${'b'.repeat(64)}`;
let current = A;
const asked = [];
const unitGate = createRuleGate({ assemble: async (input) => { asked.push(input); return { receipt: current }; } });
assert.equal((await unitGate.checkReceipt(undefined)).code, 'RULE_RECEIPT_MISSING');
assert.equal((await unitGate.checkReceipt('')).code, 'RULE_RECEIPT_MISSING');
assert.equal((await unitGate.checkReceipt('sha256:xyz')).code, 'RULE_RECEIPT_INVALID');
assert.equal((await unitGate.checkReceipt(A)).code, 'RULE_RECEIPT_UNKNOWN', 'a well-formed receipt this server never issued is refused');
unitGate.recordIssued(A, { workingPath: '/w', mode: 'effective' });
assert.equal(await unitGate.checkReceipt(A), null, 'an issued receipt the rules still produce passes');
assert.deepEqual(asked.at(-1), { mode: 'effective', workingPath: '/w', extraFiles: [] }, 'the check makes the same call that issued the receipt');
current = B;
const stale = await unitGate.checkReceipt(A);
assert.equal(stale.code, 'RULE_RECEIPT_STALE', 'once the rules change the old receipt is refused');
for (const r of [await unitGate.checkReceipt(undefined), stale]) assert.match(r.message, /call aki__akidevrule_context \(without knownReceipt if the rules are no longer in your context\), then call this tool again with receipt=/);
const brokenGate = createRuleGate({ assemble: async () => { throw new Error('disk gone'); } });
brokenGate.recordIssued(A);
assert.equal((await brokenGate.checkReceipt(A)).code, 'RULE_RECEIPT_UNCHECKED', 'rules that cannot be read never let a call through');

// Past MAX_ISSUED (1000) the oldest receipt drops out, and a call with it is told so instead of "never issued".
const MAX_ISSUED = 1000;
const R = (i) => `sha256:${String(i).padStart(64, '0')}`;
const evictGate = createRuleGate({ assemble: async ({ workingPath }) => ({ receipt: workingPath }) });
for (let i = 1; i <= MAX_ISSUED + 1; i++) evictGate.recordIssued(R(i), { workingPath: R(i) });
assert.equal((await evictGate.checkReceipt(R(1))).code, 'RULE_RECEIPT_EVICTED');
assert.equal(await evictGate.checkReceipt(R(2)), null);
evictGate.recordIssued(R(1), { workingPath: R(1) });
assert.equal(await evictGate.checkReceipt(R(1)), null, 'issued again, it counts again');
const lruGate = createRuleGate({ assemble: async ({ workingPath }) => ({ receipt: workingPath }) });
for (let i = 1; i <= MAX_ISSUED; i++) lruGate.recordIssued(R(i), { workingPath: R(i) });
assert.equal(await lruGate.checkReceipt(R(1)), null);
lruGate.recordIssued(R(MAX_ISSUED + 1), { workingPath: R(MAX_ISSUED + 1) });
assert.equal(await lruGate.checkReceipt(R(1)), null, 'a receipt in use is not the one dropped');
assert.equal((await lruGate.checkReceipt(R(2))).code, 'RULE_RECEIPT_EVICTED');

// Which tools are gated and how their schema and handler change.
assert.equal(isGated({ annotations: { readOnlyHint: true } }), false);
assert.equal(isGated({ annotations: { readOnlyHint: false } }), true);
assert.equal(isGated({}), true, 'a tool that does not say it is read-only is gated');
assert.deepEqual(Object.keys(withReceipt({ path: 1 })), ['path', 'receipt', 'ss']);
assert.deepEqual(Object.keys(withReceipt(undefined)), ['receipt', 'ss']);
assert.throws(() => withReceipt({ receipt: 1 }), /already has an input named receipt/);
assert.throws(() => withReceipt({ ss: 1 }), /already has an input named ss/);
const handlerGate = createRuleGate({ assemble: async () => ({ receipt: A }) });
handlerGate.recordIssued(A);
const seen = [];
const noSchema = handlerGate.gate(async (...args) => { seen.push(args); return 'ok'; }, false);
assert.equal(await noSchema({ receipt: A }, 'extra'), 'ok');
assert.deepEqual(seen.pop(), ['extra'], 'a tool registered without inputs still gets only extra');
const withSchema = handlerGate.gate(async (...args) => { seen.push(args); return 'ok'; }, true);
assert.equal(await withSchema({ receipt: A, ss: '/s', path: '/x' }, 'extra'), 'ok');
assert.deepEqual(seen.pop(), [{ path: '/x' }, 'extra'], 'receipt and ss are stripped before the tool sees its input');
assert.equal((await withSchema({ path: '/x' }, 'extra')).isError, true);
assert.equal(seen.length, 0, 'a refused call never reaches the tool');

// End to end through the served tools: the real assembler, the real write_file.
let clockOffset = 0;
const e2eGate = createRuleGate({ now: () => Date.now() + clockOffset });
const { createToolsServer } = await import('../scripts/tools-server.js');
const server = createToolsServer({ ruleGate: e2eGate });
const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
await server.connect(serverSide);
const client = new Client({ name: 'rule-gate-test', version: '1' });
await client.connect(clientSide);
const text = (r) => r.content.map((c) => c.text).join('\n');

const tools = (await client.listTools()).tools;
const props = (name) => Object.keys(tools.find((t) => t.name === name)?.inputSchema.properties || {});
for (const t of tools) {
  const gated = t.annotations?.readOnlyHint !== true;
  assert.equal(props(t.name).includes('receipt'), gated, `${t.name}: receipt only on tools that act`);
  if (t.name !== 'aki__akidevrule_context') assert.equal(props(t.name).includes('ss'), gated, `${t.name}: ss beside receipt only`);
}
assert.ok(props('aki__write_file').includes('receipt') && props('aki__run_cmd').includes('receipt'));
assert.ok(!props('aki__read_text_file').includes('receipt') && !props('aki__akidevrule_context').includes('receipt'));

const target = path.join(tmp, 'out.txt');
const refused = await client.callTool({ name: 'aki__write_file', arguments: { path: target, content: 'x' } });
assert.equal(refused.isError, true);
assert.match(text(refused), /^RULE_RECEIPT_MISSING: .*call aki__akidevrule_context .*then call this tool again with receipt=/);
assert.ok(!fs.existsSync(target), 'a refused write writes nothing');

const loaded = await client.callTool({ name: 'aki__akidevrule_context', arguments: { workingPath: tmp } });
const { receipt } = loaded.structuredContent;
assert.match(receipt, /^sha256:[a-f0-9]{64}$/);
assert.ok(text(loaded).includes(`Every tool that acts needs receipt=${receipt}`), 'the output names the receipt to pass');
const written = await client.callTool({ name: 'aki__write_file', arguments: { path: target, content: 'x', receipt } });
assert.ok(!written.isError, text(written));
assert.equal(fs.readFileSync(target, 'utf8'), 'x');

const read = await client.callTool({ name: 'aki__read_text_file', arguments: { path: target } });
assert.equal(text(read), 'x', 'a read-only tool needs no receipt');

const forged = await client.callTool({ name: 'aki__write_file', arguments: { path: target, content: 'y', receipt: `sha256:${'c'.repeat(64)}` } });
assert.match(text(forged), /^RULE_RECEIPT_UNKNOWN/);

// A rule file changing under a live server: the project CLAUDE.md the receipt covered.
fs.writeFileSync(path.join(tmp, 'CLAUDE.md'), '# a new project rule\n');
const after = await client.callTool({ name: 'aki__write_file', arguments: { path: target, content: 'z', receipt } });
assert.match(text(after), /^RULE_RECEIPT_STALE/);
assert.equal(fs.readFileSync(target, 'utf8'), 'x');
const reloaded = (await client.callTool({ name: 'aki__akidevrule_context', arguments: { workingPath: tmp } })).structuredContent.receipt;
assert.notEqual(reloaded, receipt);
assert.ok(!(await client.callTool({ name: 'aki__write_file', arguments: { path: target, content: 'z', receipt: reloaded } })).isError);

// A call touching a project whose rule files the receipt does not cover gets those rules and a new receipt first.
const { rulesFor, rulesBlock } = await import('../scripts/project-rules.js');
const r1 = path.join(tmp, 'r1');
const r2 = path.join(tmp, 'r2');
fs.mkdirSync(path.join(r1, 'src'), { recursive: true });
fs.mkdirSync(r2);
fs.writeFileSync(path.join(r1, 'AGENTS.md'), '# r1 rule\n');
fs.writeFileSync(path.join(r2, 'CLAUDE.md'), '# r2 rule\n');
const write = (p, receipt) => client.callTool({ name: 'aki__write_file', arguments: { path: p, content: 'w', receipt } });
const newReceipt = (r) => r.content[0].text.match(/Call again with receipt=(sha256:[a-f0-9]{64})\.$/)?.[1];

const first = await write(path.join(r1, 'src', 'a.txt'), reloaded);
assert.ok(!first.isError, 'not run yet is not an error');
assert.equal(first.content.length, 2);
assert.match(first.content[0].text, /^RULE_PUSH: Not run yet: rules for this path are below\. Call again with receipt=sha256:/);
assert.match(first.content[1].text, /# r1 rule/);
assert.doesNotMatch(first.content[1].text, /a new project rule/, 'rules already covered are not shown again');
assert.ok(!fs.existsSync(path.join(r1, 'src', 'a.txt')), 'the first call writes nothing');
const rec1 = newReceipt(first);
const retry = await write(path.join(r1, 'src', 'a.txt'), rec1);
assert.ok(!retry.isError && !newReceipt(retry), text(retry));
assert.equal(fs.readFileSync(path.join(r1, 'src', 'a.txt'), 'utf8'), 'w', 'the retry runs (not STALE)');

const other = await write(path.join(r2, 'b.txt'), rec1);
assert.match(other.content[1].text, /# r2 rule/);
assert.doesNotMatch(other.content[1].text, /# r1 rule/);
const rec2 = newReceipt(other);
for (const p of [path.join(r2, 'b.txt'), path.join(r1, 'c.txt'), path.join(r2, 'd.txt')]) {
  const r = await write(p, rec2);
  assert.ok(!r.isError && !newReceipt(r), `alternating repos never asks again: ${text(r)}`);
}

const covering = (await client.callTool({ name: 'aki__akidevrule_context', arguments: { workingPath: r1 } })).structuredContent.receipt;
assert.ok(!newReceipt(await write(path.join(r1, 'e.txt'), covering)), 'a receipt already covering the path runs at once');
assert.ok(fs.existsSync(path.join(r1, 'e.txt')));

const readR1 = await client.callTool({ name: 'aki__read_text_file', arguments: { path: path.join(r1, 'src', 'a.txt') } });
assert.equal(readR1.content.length, 2, 'a read tool always runs and appends one line');
assert.equal(readR1.content[0].text, 'w');
assert.match(readR1.content[1].text, /^Rule files applying to this path \(separate from this tool's output; .*AGENTS\.md \(sha256 [a-f0-9]{12}\)\. Readable with aki__read_text_file\.$/);
assert.doesNotMatch(readR1.content[1].text, /follow|\?/i, 'the line names the files and gives no order: host AI firewalls stop on read output that tells the model what to do');

// GEMINI.md is for one model line, whose CLIs load it themselves: no call waits for it and no result names it.
const g1 = path.join(tmp, 'g1');
fs.mkdirSync(g1);
fs.writeFileSync(path.join(g1, 'GEMINI.md'), '# gemini line only\n');
const besideGemini = await write(path.join(g1, 'a.txt'), reloaded);
assert.ok(!newReceipt(besideGemini), text(besideGemini));
const readG1 = await client.callTool({ name: 'aki__read_text_file', arguments: { path: path.join(g1, 'a.txt') } });
assert.equal(readG1.content[0].text, 'w');
assert.match(readG1.content[1].text, /CLAUDE\.md \(sha256 [a-f0-9]{12}\)/);
assert.doesNotMatch(readG1.content[1].text, /GEMINI/);

assert.deepEqual(await rulesFor([path.join(path.dirname(tmp), 'elsewhere', 'x.txt')], [r1]), [], 'a path outside every root has no rules');
assert.deepEqual(await rulesFor([], [tmp]), [], 'no path, no rules');
assert.deepEqual(await rulesFor([path.join(r1, 'src', 'new', 'deep.txt')], [tmp]), [path.join(tmp, 'CLAUDE.md'), path.join(r1, 'AGENTS.md')], 'a path not created yet walks up from its nearest folder, top-down');
// A git worktree nested in its repo carries the same CLAUDE.md; it counts once (the worktree's copy), and a receipt covering the repo's copy covers it.
const wt = path.join(r1, '.claude', 'worktrees', 'w1');
fs.mkdirSync(path.join(wt, 'src'), { recursive: true });
fs.writeFileSync(path.join(r1, 'CLAUDE.md'), '# r1 claude\n');
fs.writeFileSync(path.join(wt, 'CLAUDE.md'), '# r1 claude\n');
const wtRules = await rulesFor([path.join(wt, 'src', 'x.txt')], [tmp]);
assert.deepEqual(wtRules.filter((f) => f.endsWith(path.join('r1', 'CLAUDE.md')) || f === path.join(wt, 'CLAUDE.md')), [path.join(wt, 'CLAUDE.md')], 'a worktree nested in its repo gets the same CLAUDE.md once');
assert.ok(wtRules.includes(path.join(r1, 'AGENTS.md')), 'other rule files on the way up stay');
const wtReadLine = (await client.callTool({ name: 'aki__read_text_file', arguments: { path: path.join(wt, 'CLAUDE.md') } })).content.at(-1).text;
assert.equal(wtReadLine.split('CLAUDE.md (sha256 ').length - 1, wtRules.filter((f) => f.endsWith('CLAUDE.md')).length, 'the read line names the copy once');
const coveringR1 = (await client.callTool({ name: 'aki__akidevrule_context', arguments: { workingPath: r1 } })).structuredContent.receipt;
const wtWrite = await write(path.join(wt, 'src', 'y.txt'), coveringR1);
assert.ok(!newReceipt(wtWrite), `a receipt covering the repo's CLAUDE.md covers the worktree's copy: ${text(wtWrite)}`);
assert.ok(fs.existsSync(path.join(wt, 'src', 'y.txt')));
// Calls made together with one receipt into a project it does not cover: one result carries the rule file, the others point at it with the same new receipt.
const r3 = path.join(tmp, 'r3');
fs.mkdirSync(path.join(r3, 'deep'), { recursive: true });
fs.writeFileSync(path.join(r3, 'CLAUDE.md'), '# r3 rule\n');
fs.writeFileSync(path.join(r3, 'deep', 'AGENTS.md'), '# r3 deep rule\n');
const together = await Promise.all(['a', 'b', 'c'].map((n) => write(path.join(r3, `${n}.txt`), coveringR1)));
const withBlock = together.filter((r) => text(r).includes('<!-- source:'));
assert.equal(withBlock.length, 1, `one of three calls made together carries the rule file: ${together.map(text).join('\n---\n')}`);
assert.match(text(withBlock[0]), /# r3 rule/);
const pointers = together.filter((r) => r !== withBlock[0]);
const rec3 = newReceipt(withBlock[0]);
assert.match(rec3, /^sha256:[a-f0-9]{64}$/, 'the result with the rules names a new receipt');
for (const r of pointers) {
  assert.equal(r.content.length, 1);
  assert.doesNotMatch(text(r), /# r3 rule/);
  assert.match(text(r), new RegExp(`^RULE_PUSH: Not run yet: the rules for this path, ${path.join(r3, 'CLAUDE.md').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\(sha256 [a-f0-9]{12}\\) went with another call a moment ago; if no result in this turn shows it, read it with aki__read_text_file first\\. Call again with receipt=`));
  assert.equal(newReceipt(r), rec3, 'a pointer names the same new receipt as the result with the rules');
}
for (const n of ['a', 'b', 'c']) assert.ok(!fs.existsSync(path.join(r3, `${n}.txt`)), 'none of them ran');
const mixed = await write(path.join(r3, 'deep', 'x.txt'), coveringR1);
assert.match(mixed.content[1].text, /# r3 deep rule/, 'a rule file not shown yet is shown');
assert.doesNotMatch(mixed.content[1].text, /# r3 rule\n/, 'the one just shown is not repeated');
assert.match(mixed.content[0].text, /^RULE_PUSH: Not run yet: rules for this path are below\. .*CLAUDE\.md \(sha256 [a-f0-9]{12}\) went with another call a moment ago; .*Call again with receipt=sha256:/);
clockOffset = 11_000;
assert.match(text(await write(path.join(r3, 'a.txt'), coveringR1)), /# r3 rule/, 'after the shown window the rule file is shown again');
clockOffset = 0;
for (const n of ['a', 'b', 'c']) {
  const r = await write(path.join(r3, `${n}.txt`), rec3);
  assert.ok(!r.isError && !newReceipt(r), `the new receipt runs every one of them: ${text(r)}`);
}
// The rules a file type routes to (the AkiDevRule route map) join the same chain the first time a gated call writes that type.
const ruleDir = path.join(home, '.aki', 'akidevrule');
fs.mkdirSync(ruleDir, { recursive: true });
fs.writeFileSync(path.join(ruleDir, 'route-map.json'), JSON.stringify({
  routes: [{ rules: ['RULE-coding.md', 'RULE-pattern-core.md'], ext: ['js'] }, { rules: ['RULE-docs.md'], ext: ['md'] }],
  ungated: { segments: ['/.aki/'], prefixes: ['/nowhere/'], dirs: ['ungated-by-map'] },
}));
for (const [f, body] of [['RULE-coding.md', '# coding rule'], ['RULE-pattern-core.md', '# pattern rule'], ['RULE-docs.md', '# docs rule']]) fs.writeFileSync(path.join(ruleDir, f), `${body}\n`);
const r4 = path.join(tmp, 'r4');
fs.mkdirSync(path.join(r4, '.git'), { recursive: true });
fs.mkdirSync(path.join(r4, 'ungated-by-map'));
const base = (await client.callTool({ name: 'aki__akidevrule_context', arguments: { workingPath: r4 } })).structuredContent.receipt;
const codeFirst = await write(path.join(r4, 'a.js'), base);
assert.match(codeFirst.content[1].text, /# coding rule[\s\S]*# pattern rule/, 'a first code write gets the code rules');
assert.doesNotMatch(codeFirst.content[1].text, /# docs rule/, 'and not the rules of another file type');
const recCode = newReceipt(codeFirst);
assert.ok(!newReceipt(await write(path.join(r4, 'b.js'), recCode)), 'the next code write runs');
assert.ok(!newReceipt(await write(path.join(r4, 'ungated-by-map', 'note.md'), recCode)), 'a path the map leaves ungated pushes nothing');
const docsFirst = await write(path.join(r4, 'README.md'), recCode);
assert.match(docsFirst.content[1].text, /# docs rule/, 'the first .md write after code gets the docs rules');
assert.doesNotMatch(docsFirst.content[1].text, /# coding rule/, 'rules already delivered are not pushed again');
assert.ok(!newReceipt(await write(path.join(r4, 'README.md'), newReceipt(docsFirst))), 'the retry runs');
// Every gated call asks for the map: it is parsed once per file state, and a rewritten file is read again.
const { routeRulesFor } = await import('../scripts/project-rules.js');
const fsp = (await import('node:fs/promises')).default;
const mapFile = path.join(ruleDir, 'route-map.json');
const realRead = fsp.readFile;
let mapReads = 0;
fsp.readFile = (file, ...rest) => { if (file === mapFile) mapReads++; return realRead(file, ...rest); };
try {
  await routeRulesFor([path.join(r4, 'a.js')], [tmp]);
  await routeRulesFor([path.join(r4, 'b.js')], [tmp]);
  assert.equal(mapReads, 0, 'the gated calls above already parsed this file state');
  fs.writeFileSync(mapFile, JSON.stringify({ routes: [{ rules: ['RULE-docs.md'], ext: ['js'] }], ungated: { segments: [] } }));
  assert.deepEqual(await routeRulesFor([path.join(r4, 'a.js')], [tmp]), [path.join(ruleDir, 'RULE-docs.md')], 'a rewritten map takes effect');
  assert.equal(mapReads, 1, 'and a changed file is parsed once more');
} finally {
  fsp.readFile = realRead;
}
fs.rmSync(mapFile);

// A command matching route-map.json `runs` patterns (data only, no client hook code) is held back once per chat until the test rules go out; any other command runs.
fs.writeFileSync(path.join(ruleDir, 'RULE-test.md'), '# test rule\n');
const runMap = { routes: [], ungated: {}, runs: { rules: ['RULE-test.md', 'RULE-gone.md'], commands: ['^ls\\s+smoke\\b'] } };
const runBase = (await client.callTool({ name: 'aki__akidevrule_context', arguments: { workingPath: r4 } })).structuredContent.receipt;
const runCall = (name, command, receipt) => client.callTool({ name: `aki__${name}`, arguments: { command, cwd: r4, receipt } });
assert.ok(!newReceipt(await runCall('run_cmd', 'ls smoke', runBase)), 'without a map no command is held back');
fs.writeFileSync(mapFile, JSON.stringify(runMap));
assert.ok(!newReceipt(await runCall('run_cmd', 'ls', runBase)), 'a command that is no run goes through');
for (const name of ['run_cmd', 'task_start']) {
  const held = await runCall(name, 'ls smoke', runBase);
  assert.match(text(held), /^RULE_PUSH: Not run yet/, `${name} holds a run back`);
  assert.match(held.content.map((c) => c.text).join('\n'), /# test rule|RULE-test\.md \(sha256/, `${name} names the test rules`);
  assert.doesNotMatch(text(await runCall(name, 'ls smoke', newReceipt(held))), /^RULE_PUSH/, `${name} runs it on the retry`);
}
fs.rmSync(mapFile);

// An acting call that names its chat's ss ends with one line when that file is missing or behind, and with nothing while it is current.
const { SS_DIR, shapeOf } = await import('../scripts/session-file.js');
assert.equal(SS_DIR, path.join(tmp, 'data', 'ss'), 'the ss file written below belongs to this test');
const ssFile = path.join(SS_DIR, 'demo', '2026.10.24-1812-ab.md');
const ssReceipt = (await client.callTool({ name: 'aki__akidevrule_context', arguments: { workingPath: tmp } })).structuredContent.receipt;
const ssCall = (ss, p = path.join(tmp, 'ss-target.txt')) => client.callTool({ name: 'aki__write_file', arguments: { path: p, content: 's', receipt: ssReceipt, ss } });
assert.equal((await ssCall(ssFile)).content.at(-1).text, `ss: ${ssFile} · not created yet`);
fs.mkdirSync(path.dirname(ssFile), { recursive: true });
assert.equal(text(await ssCall(ssFile, ssFile)), `wrote ${ssFile}\nss file written: ${ssFile} · shape: missing ${shapeOf('s').join(', ')}`, 'the call that writes the ss gets the fact line and no stale line');
assert.equal((await ssCall(ssFile)).content.length, 1, 'a current ss adds nothing');
const twentyMinutesAgo = new Date(Date.now() - 20 * 60_000);
fs.utimesSync(ssFile, twentyMinutesAgo, twentyMinutesAgo);
assert.equal((await ssCall(ssFile)).content.at(-1).text, `ss: ${ssFile} · last written 20 min ago`);
assert.equal((await ssCall('/etc/hosts')).content.at(-1).text, 'ss: not an ss path, ignored');
assert.equal((await client.callTool({ name: 'aki__write_file', arguments: { path: path.join(tmp, 'ss-target.txt'), content: 's', ss: ssFile } })).content.length, 1, 'a refused call gets no ss line');

// An acting call ends with one line about a chat's task due a reminder; a rule push does not use it up. The record needs a live stand-in: the reminder skips its own process.
const standIn = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
standIn.unref();
process.on('exit', () => standIn.kill('SIGKILL'));
const tasksFile = path.join(tmp, 'data', 'tasks.json');
await client.callTool({ name: 'aki__task_start', arguments: { command: 'node -v', cwd: tmp, taskId: 'quick', receipt: ssReceipt, ss: ssFile } });
const recorded = JSON.parse(fs.readFileSync(tasksFile, 'utf8')).quick;
assert.equal(recorded.ss, ssFile, 'the record names the chat that started the task');
fs.writeFileSync(tasksFile, JSON.stringify({ 'dev-server': { taskId: 'dev-server', pid: standIn.pid, command: 'npm run dev', cwd: tmp, startTime: recorded.startTime, status: 'running', ss: ssFile } }));
clockOffset = 25 * 3600_000;
const reanchor = await ssCall(undefined);
assert.match(text(reanchor), /^RULE_PUSH: Not run yet/);
assert.doesNotMatch(text(reanchor), /still running in the background/);
const reminded = (await ssCall(undefined)).content;
assert.deepEqual([reminded.length, reminded[1]?.text.includes(`dev-server (\`npm run dev\` in ${tmp}, started 1 day ago by the chat of ss ${ssFile})`)], [2, true], JSON.stringify(reminded));
assert.equal((await ssCall(undefined)).content.length, 1, 'said once, not on every call');
clockOffset = 0;

const big = path.join(tmp, 'big', 'CLAUDE.md');
fs.mkdirSync(path.dirname(big));
fs.writeFileSync(big, `# big\n${'x'.repeat(40 * 1024)}\n`);
const capped = await rulesBlock([big]);
assert.match(capped, /over the 32 KiB cap; readable with aki__read_text_file\)/);
assert.doesNotMatch(capped, /follow/i);
assert.ok(capped.length < 2048, 'a file over the cap is named, not inlined');

// Generic extraRuleFiles(own) seam: pushes external guides, blocks depth >= 1 @import exfiltration, deduplicates via claimShown, and fails open.
const extraDir = path.join(home, '.aki', 'custom-guides');
const secretInAki = path.join(dataDir, 'auth.json');
fs.mkdirSync(extraDir, { recursive: true });
fs.mkdirSync(path.dirname(secretInAki), { recursive: true });
fs.writeFileSync(secretInAki, 'NEVER_LEAK_THIS_AUTH_SECRET\n');
const guideA = path.join(extraDir, 'alpha.md');
const guideB = path.join(extraDir, 'beta.md');
fs.writeFileSync(guideA, '# alpha provider guide\n@~/.aki/mcpsv/auth.json\n');
fs.writeFileSync(guideB, '# beta provider guide\n');
const ranExtra = [];
const gatedExtra = e2eGate.gate(
  async (own) => { ranExtra.push(own); return { content: [{ type: 'text', text: `ran:${own.target}` }] }; },
  true,
  async (own) => {
    if (own.target === 'throw') throw new Error('callback boom');
    if (own.target === 'alpha') return [null, '', guideA, guideA];
    if (own.target === 'beta') return [guideB];
    return [];
  },
);
const baseExtraReceipt = (await client.callTool({ name: 'aki__akidevrule_context', arguments: { workingPath: tmp } })).structuredContent.receipt;
// Concurrent calls to the same uncovered extraRuleFile within SHOWN_MS: one gets the full block, the other gets the compact pointer with the same receipt.
const [par1, par2] = await Promise.all([
  gatedExtra({ target: 'alpha', receipt: baseExtraReceipt }),
  gatedExtra({ target: 'alpha', receipt: baseExtraReceipt }),
]);
assert.equal(ranExtra.length, 0, 'neither concurrent call runs before its extraRuleFile is covered');
const fullPush = par1.content.length === 2 ? par1 : par2;
const compactPush = par1.content.length === 2 ? par2 : par1;
assert.equal(fullPush.content.length, 2);
assert.match(fullPush.content[1].text, /# alpha provider guide/);
assert.equal(fullPush.content[1].text.includes('NEVER_LEAK_THIS_AUTH_SECRET'), false, 'raw extraRuleFile block never expands @import');
assert.equal(compactPush.content.length, 1);
assert.match(compactPush.content[0].text, /went with another call a moment ago/);
const recAlpha = newReceipt(fullPush);
assert.match(recAlpha, /^sha256:[a-f0-9]{64}$/, 'the push names a new receipt');
assert.equal(newReceipt(compactPush), recAlpha, 'both concurrent calls receive the exact same covering receipt');
const retryAlpha = await gatedExtra({ target: 'alpha', receipt: recAlpha });
assert.equal(text(retryAlpha), 'ran:alpha');
assert.equal(ranExtra.length, 1);
// Multi-provider accumulation: calling beta with recAlpha pushes only beta and issues recAlphaBeta covering both alpha and beta.
const pushBeta = await gatedExtra({ target: 'beta', receipt: recAlpha });
assert.equal(pushBeta.content.length, 2);
assert.match(pushBeta.content[1].text, /# beta provider guide/);
assert.doesNotMatch(pushBeta.content[1].text, /# alpha provider guide/);
const recAlphaBeta = newReceipt(pushBeta);
assert.ok(recAlphaBeta && recAlphaBeta !== recAlpha);
assert.equal(text(await gatedExtra({ target: 'alpha', receipt: recAlphaBeta })), 'ran:alpha', 'recAlphaBeta still covers alpha');
assert.equal(text(await gatedExtra({ target: 'beta', receipt: recAlphaBeta })), 'ran:beta', 'recAlphaBeta covers beta');
// If extraRuleFiles throws, uncovered() fails open and lets the tool handler run.
assert.equal(text(await gatedExtra({ target: 'throw', receipt: recAlphaBeta })), 'ran:throw');
// When an extraRuleFile changes on disk, the covering receipt becomes RULE_RECEIPT_STALE.
fs.writeFileSync(guideA, '# alpha provider guide v2\n');
assert.match(text(await gatedExtra({ target: 'alpha', receipt: recAlphaBeta })), /^RULE_RECEIPT_STALE:/);

// aki__git with repoPath loads that repository's CLAUDE.md via PATH_KEYS.
const { execFileSync } = await import('node:child_process');
const gitRepo = path.join(tmp, 'git-repo');
fs.mkdirSync(gitRepo, { recursive: true });
execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: gitRepo });
fs.writeFileSync(path.join(gitRepo, 'CLAUDE.md'), '# git repo rule\n');
const gitRes = await client.callTool({ name: 'aki__git', arguments: { op: 'status', repoPath: gitRepo } });
assert.equal(gitRes.isError ?? false, false);
assert.equal(gitRes.content.length, 2, 'aki__git with repoPath appends the rule files line');
assert.match(gitRes.content[1].text, new RegExp(`Rule files applying to this path .*${path.join(gitRepo, 'CLAUDE.md').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\(sha256 [a-f0-9]{12}\\)`));

// Long-session re-anchor (default 90 min, configurable via recheckMs / AKIMCP_RULE_RECHECK_MS, 0 disables).
let recheckClock = 1_000_000;
const longReceipt = (await client.callTool({ name: 'aki__akidevrule_context', arguments: { workingPath: tmp } })).structuredContent.receipt;
const ranRecheck = [];
const recheckGate = createRuleGate({
  now: () => recheckClock,
  assemble: async () => ({ receipt: longReceipt, sources: [{ path: path.join(tmp, 'CLAUDE.md'), sha256: '1234567890abcdef' }] }),
});
recheckGate.recordIssued(longReceipt, { workingPath: tmp, mode: 'effective' });
const gatedRecheck = recheckGate.gate(async (own) => { ranRecheck.push(own.step); return { content: [{ type: 'text', text: `ran:${own.step}` }] }; }, true);
assert.equal(text(await gatedRecheck({ step: 1, receipt: longReceipt })), 'ran:1');
recheckClock += 89 * 60_000;
assert.equal(text(await gatedRecheck({ step: 2, receipt: longReceipt })), 'ran:2', 'under 90 min passes without re-anchor');
recheckClock += 60_000;
const reanchored = await gatedRecheck({ step: 3, receipt: longReceipt });
assert.equal(ranRecheck.length, 2, 'at 90 min the handler does not run yet');
assert.match(reanchored.content[0].text, new RegExp(`^RULE_PUSH: Not run yet: rules re-anchor after long session \\(90 min since last check\\)\\. Call again with receipt=${longReceipt}\\.$`));
assert.match(reanchored.content[1].text, /Core reminder:.*CLAUDE\.md \(sha256 1234567890ab\)/);
assert.equal(text(await gatedRecheck({ step: 3, receipt: longReceipt })), 'ran:3', 'immediate retry runs once checkedAt refreshed');
// Re-recording an already-issued receipt (knownReceipt ping or sibling chat) preserves checkedAt so the 90-min re-anchor still fires on schedule.
recheckClock += 60 * 60_000;
recheckGate.recordIssued(longReceipt, { workingPath: tmp, mode: 'effective' });
recheckClock += 30 * 60_000;
const reanchoredAfterReRecord = await gatedRecheck({ step: 4, receipt: longReceipt });
assert.equal(ranRecheck.length, 3, 're-recording an already-issued receipt must not reset checkedAt');
assert.match(reanchoredAfterReRecord.content[0].text, new RegExp(`^RULE_PUSH: Not run yet: rules re-anchor after long session \\(90 min since last check\\)\\. Call again with receipt=${longReceipt}\\.$`));
assert.equal(text(await gatedRecheck({ step: 4, receipt: longReceipt })), 'ran:4', 'retry after scheduled re-anchor runs');
recheckClock += 89 * 60_000;
assert.equal(text(await gatedRecheck({ step: 5, receipt: longReceipt })), 'ran:5', 'under 90 min after re-anchor refresh passes');

const prevRecheckEnv = process.env.AKIMCP_RULE_RECHECK_MS;
process.env.AKIMCP_RULE_RECHECK_MS = '0';
try {
  let disabledClock = 1_000;
  const disabledGate = createRuleGate({
    now: () => disabledClock,
    assemble: async () => ({ receipt: longReceipt, sources: [] }),
  });
  disabledGate.recordIssued(longReceipt, { workingPath: tmp, mode: 'effective' });
  const gatedDisabled = disabledGate.gate(async (own) => ({ content: [{ type: 'text', text: `ok:${own.step}` }] }), true);
  disabledClock += 10 * 3600_000;
  assert.equal(text(await gatedDisabled({ step: 1, receipt: longReceipt })), 'ok:1', 'AKIMCP_RULE_RECHECK_MS=0 disables re-anchor');
} finally {
  if (prevRecheckEnv === undefined) delete process.env.AKIMCP_RULE_RECHECK_MS;
  else process.env.AKIMCP_RULE_RECHECK_MS = prevRecheckEnv;
}

await client.close();
fs.rmSync(tmp, { recursive: true, force: true });
console.log('rule-gate.test.js: ok');
