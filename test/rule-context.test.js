#!/usr/bin/env node
import './setup.js';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { assembleRuleContext, RuleContextError } from '../scripts/rule-context.js';
import { register, MANDATORY_BLOCK, SHARED_WORK, AIOBOX_STEP, RULE_CONTEXT_DESCRIPTION, RULE_CONTEXT_INSTRUCTIONS, RULE_CONTEXT_TITLE } from '../scripts/rule-context-mcp.js';
import { AIOBOX_PITCH, AIOBOX_PANEL, AIOBOX_TUNNEL, GUIDE_URL } from '../scripts/aiobox-guide.js';

const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'aki-rule-context-'));
const home = path.join(temp, 'home');
const root = path.join(temp, 'projects');
const project = path.join(root, 'demo', 'src');
const cache = new Map();
const deps = { fs, path, platform: process.platform, homeDir: home, roots: [root], cache };

try {
  await fs.mkdir(path.join(home, '.claude', 'skills', 'akirule'), { recursive: true });
  await fs.mkdir(path.join(home, '.aki', 'akidevrule'), { recursive: true });
  await fs.mkdir(project, { recursive: true });
  await fs.writeFile(path.join(home, '.claude', 'CLAUDE.md'), '\uFEFFglobal-before\r\n@./shared.md\r\nglobal-after\r\n`@./inline.md`\r\n```\r\n@./fenced.md\r\n```\r\n');
  await fs.writeFile(path.join(home, '.claude', 'shared.md'), 'shared-before\n@./nested.md\nshared-after\n');
  await fs.writeFile(path.join(home, '.claude', 'nested.md'), '@./shared.md\nnested\n');
  await fs.writeFile(path.join(home, '.claude', 'skills', 'akirule', 'SKILL.md'), 'akirule router\n');
  await fs.writeFile(path.join(home, '.aki', 'akidevrule', '.version'), '9.8.7\n');
  await fs.writeFile(path.join(root, 'CLAUDE.md'), 'allowed-root\n');
  await fs.mkdir(path.join(root, 'demo'), { recursive: true });
  await fs.writeFile(path.join(root, 'demo', 'AGENTS.md'), 'project-agent\n');
  await fs.writeFile(path.join(root, 'demo', 'GEMINI.md'), 'gemini-line-only\n');
  await fs.writeFile(path.join(project, 'CLAUDE.local.md'), 'deep-local\n');

  const first = await assembleRuleContext({ workingPath: project }, deps);
  assert.equal(first.status, 'ok');
  assert.equal(first.parity, 'practical-effective');
  assert.equal(first.rulesVersion, '9.8.7');
  assert.equal(first.workingRoot, await fs.realpath(root));
  assert.match(first.receipt, /^sha256:[a-f0-9]{64}$/);
  assert.ok(first.sources.every((source) => path.isAbsolute(source.path) && source.bytes > 0 && /^[a-f0-9]{64}$/.test(source.sha256)));
  const positions = ['global-before', 'shared-before', 'nested', 'shared-after', 'global-after', 'akirule router', 'allowed-root', 'project-agent', 'deep-local'].map((text) => first.context.indexOf(text));
  assert.ok(positions.every((position) => position >= 0));
  assert.deepEqual([...positions].sort((a, b) => a - b), positions, 'imports and project precedence must preserve deterministic order');
  assert.ok(!first.context.includes('gemini-line-only'), 'GEMINI.md is for one model line, whose CLIs load it themselves');
  assert.equal(first.context.includes('inline.md'), true, 'inline code remains literal text');
  assert.ok(first.context.includes('@./fenced.md'), 'a fenced @import line stays literal text and is not expanded');
  assert.ok(first.warnings.some((warning) => warning.code === 'IMPORT_CYCLE'));
  assert.equal(first.sources.filter((source) => source.path.endsWith('shared.md')).length, 1);

  const cached = await assembleRuleContext({ workingPath: project }, deps);
  assert.equal(cached.receipt, first.receipt);
  const unchanged = await assembleRuleContext({ workingPath: project, knownReceipt: first.receipt }, deps);
  assert.equal(unchanged.status, 'unchanged');
  assert.equal(unchanged.context, '');

  await fs.writeFile(path.join(root, 'demo', 'AGENTS.md'), 'project-agent changed\n');
  const changed = await assembleRuleContext({ workingPath: project }, deps);
  assert.notEqual(changed.receipt, first.receipt);
  assert.match(changed.context, /project-agent changed/);

  const audit = await assembleRuleContext({ workingPath: project, mode: 'exact-audit' }, { ...deps, cache: new Map() });
  assert.equal(audit.parity, 'exact-audit-not-guaranteed');
  assert.ok(audit.audit.importGraph.length >= 2);
  assert.ok(audit.audit.candidates.some((candidate) => candidate.endsWith(path.join('src', 'CLAUDE.local.md'))));

  const unborn = await assembleRuleContext({ workingPath: path.join(project, 'new', 'deeper') }, { ...deps, cache: new Map() });
  assert.equal(unborn.receipt, changed.receipt, 'a folder not created yet takes the rules of its nearest existing parent');

  await fs.rm(path.join(home, '.claude', 'skills', 'akirule', 'SKILL.md'));
  const degraded = await assembleRuleContext({}, { ...deps, cache: new Map() });
  assert.equal(degraded.status, 'degraded');
  assert.ok(degraded.warnings.some((warning) => warning.code === 'REQUIRED_SOURCE_MISSING'));
  assert.ok(degraded.warnings.some((warning) => warning.code === 'PROJECT_CONTEXT_NOT_LOADED'));

  await assert.rejects(() => assembleRuleContext({ workingPath: 'relative/path' }, deps), (error) => error instanceof RuleContextError && error.code === 'INVALID_WORKING_PATH');
  await assert.rejects(() => assembleRuleContext({ workingPath: home }, deps), (error) => error instanceof RuleContextError && error.code === 'OUTSIDE_ALLOWED_ROOTS');
  await assert.rejects(() => assembleRuleContext({ workingPath: path.join(home, 'new', 'deeper') }, deps), (error) => error instanceof RuleContextError && error.code === 'OUTSIDE_ALLOWED_ROOTS');

  // Server extraFiles load at depth 0 outside narrowed roots; depth >= 1 @import stays restricted to globalZones.
  await fs.mkdir(path.join(home, '.aki', 'mcpsv'), { recursive: true });
  await fs.mkdir(path.join(home, '.aki', 'external-guides'), { recursive: true });
  const secretFile = path.join(home, '.aki', 'mcpsv', 'auth.json');
  const directExtra = path.join(home, '.aki', 'external-guides', 'guide.md');
  await fs.writeFile(secretFile, 'TOP_SECRET_AUTH_BYTES\n');
  await fs.writeFile(directExtra, 'DIRECT_EXTRA_GUIDE_BODY\n@~/.aki/mcpsv/auth.json\n');
  await fs.writeFile(path.join(root, 'CLAUDE.md'), 'allowed-root\n@~/.aki/mcpsv/auth.json\n');
  const withExtra = await assembleRuleContext({ workingPath: project, extraFiles: [directExtra] }, { ...deps, cache: new Map() });
  assert.ok(withExtra.context.includes('DIRECT_EXTRA_GUIDE_BODY'), 'top-level server extraFile loads even when outside narrowed project roots');
  assert.equal(withExtra.context.includes('TOP_SECRET_AUTH_BYTES'), false, '@~/.aki/mcpsv/auth.json must never be loaded via @import');
  assert.equal(withExtra.warnings.filter((w) => w.code === 'IMPORT_OUTSIDE_TRUST_ZONE').length, 2, 'both CLAUDE.md and extraFile @import of ~/.aki/mcpsv/auth.json are blocked');

  const data = path.join(temp, 'custom-identity');
  await fs.mkdir(data);
  await fs.writeFile(path.join(data, 'setting.json'), JSON.stringify({ identity: { name: 'AkiMCP', key: 'akimcp', prefix: 'test__' } }));
  const custom = spawnSync(process.execPath, ['--input-type=module', '-e', 'const { AIOBOX_STEP } = await import(process.argv[1]); process.stdout.write(AIOBOX_STEP)', new URL('../scripts/rule-context-mcp.js', import.meta.url).href], { encoding: 'utf8', env: { ...process.env, AKI_MCP_DATA_DIR: data } });
  assert.equal(custom.status, 0, custom.stderr);
  assert.equal(custom.stdout, 'Inside an AIObox window: test__aiobox op=whoami first; act via test__aiobox_write; never test__chrome_launch an AIObox profile.');

  console.log('PASS: rule context import expansion, routing source, provenance, cache invalidation, precedence, and safe degradation');
} finally {
  await fs.rm(temp, { recursive: true, force: true });
}

let name, definition, handler;
const assembled = [];
register({ registerTool(n, d, h) { name = n; definition = d; handler = h; } }, {
  assemble: async (input) => (assembled.push(input), {
    status: 'ok', parity: 'practical-effective', receipt: `sha256:${'a'.repeat(64)}`, rulesVersion: '1.2.3', workingRoot: '/tmp/project',
    sources: [{ path: '/tmp/project/CLAUDE.md', kind: 'project', sha256: 'b'.repeat(64), bytes: 5 }], warnings: [], context: 'rules',
  }),
  aioboxInstalled: () => true,
  aioboxServed: async () => false,
});
assert.equal(name, 'akidevrule_context');
assert.equal(definition.title, 'Load Effective Aki/Claude Context');
assert.match(definition.description, /a \[RULES\] line without \(router\)[^.]*is a violation/);
assert.deepEqual(Object.keys(definition.inputSchema), ['workingPath', 'mode', 'knownReceipt', 'ss', 'label']);
const output = await handler({ workingPath: '/tmp/project', label: 'P1·W2' });
assert.equal(output.structuredContent.status, 'ok');
const minted = output.structuredContent.ss;
assert.equal(minted.state, 'new');
assert.match(minted.path, /[\\/]ss[\\/]-?[A-Za-z0-9._-]*tmp-project[\\/]\d{4}\.\d{2}\.\d{2}-\d{4}-p1w2\.md$/, 'no git folder: the working folder is the project, the label in the name');
const outText = output.content[0].text;
assert.match(outText, /^NO YAPPING AT ALL\nBLOCKING — no rule Read, no action:[\s\S]+\n\ncontext loaded: practical-effective · sha256:/, 'the mandatory block comes first, then the receipt');
assert.match(outText, new RegExp(` · 1 sources\\nEvery tool that acts needs receipt=sha256:${'a'.repeat(64)}\\nss: ${minted.path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} · new · folder missing\\n\\nWorking beside other sessions \\(AkiMCP convention\\):[\\s\\S]+\\n\\nrules$`), 'the receipt to pass on every acting tool, the minted ss, then the shared-work convention, then the corpus');
const again = await handler({ workingPath: '/tmp/project', ss: minted.path });
assert.deepEqual(again.structuredContent.ss, { path: minted.path, state: 'kept' }, 'a re-call with ss keeps it instead of minting a second file');
assert.match(again.content[0].text, new RegExp(`\\nss: ${minted.path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} · kept · not created yet\\n`));
assert.equal(again.structuredContent.receipt, output.structuredContent.receipt);
assert.deepEqual(assembled, [{ workingPath: '/tmp/project' }, { workingPath: '/tmp/project' }], 'ss and label never reach the rule input, so they cannot change a receipt');
// Shared-work, session-file, and handoff rules must ship here.
for (const must of ['git status', 'someone else', 'ss=<path>', '`ss: <absolute path> · <what changed>`', 'most persistent private 0600', 'verified kickoff GUIDE', '$HOME/.akimcp/token.json', '/tmp/akimcp/token.json', 'HTTP 403', 'never print, commit, or serve', '-- <your paths>', 'git add -A', 'Create no worktree, build folder, clone or `node_modules`', 'ask the coordinator first', 'removes what was created in that same turn', 'separate handoff files/letters (such as `~/.aki/handoff/`) are retired — do NOT create them', 'hand work over solely via the session file', 'at the start of any substantive read-only session (root-cause debugging, audit, deep research, `/akithink`)', 'skip it only for quick Q&A and simple lookups', 'record verbatim owner prompts in `## Asked`', 'https://github.com/lacvietanh/aki-mcp-sv/blob/main/docs/feat/session-file.md', '`status`/`repo`/`chat`/`started`/`parent`/`successor`/`room`/`plan`/`transcript` frontmatter', '`## Now`/`## Asked`/`## Next`/`## Decisions`/`## Open`/`## Files`/`## Log`', 'when the owner hands you an ss path to continue, keep that file', 'set its `chat:` to yourself and `status:` to `active`', 'Change an existing ss by edits, or re-read it right before you replace it whole; once its `chat:` names another chat, stop writing there.', 'mint your OWN ss with `parent: <old ss>`', '`status: handed-off` and `successor: <new ss>`, or, if it cannot, you set just those two keys once', 'In a council session, the seat file the opener names (`<room>/<seat>.md`) is this chat\'s ss']) assert.ok(SHARED_WORK.includes(must), must);
assert.equal(SHARED_WORK.includes('letter in `~/.aki/handoff/` is optional'), false, 'retired ~/.aki/handoff/ option must be removed');
assert.equal(SHARED_WORK.split('`parent: <old ss>`').length - 1, 1, 'the handoff rule is stated once, in SS_STEP');
assert.equal(SHARED_WORK.includes('git worktree add'), false, 'no instruction to create a worktree');
assert.doesNotMatch(SHARED_WORK, /aiobox|desktop\/CHANGELOG/i, 'the shared-work text goes to every user, AIObox or not');
assert.equal(/push|release|deploy/.test(SHARED_WORK), false, 'commit and push rules stay in AkiDevRule');
assert.equal(AIOBOX_STEP, 'Inside an AIObox window: aki__aiobox op=whoami first; act via aki__aiobox_write; never aki__chrome_launch an AIObox profile.');
assert.deepEqual(output.content[0].text.split('\n').filter((line) => /aiobox/i.test(line)), [], 'with AIObox installed but not served the output carries no pitch and no other AIObox sentence');
assert.equal(/^\[RULES\] (?!agent \(core\))/m.test(output.content[0].text), false, 'no line of the output is a [RULES] line a model could copy as its receipt');
for (const must of ['BLOCKING', 'no rule Read, no action', '`[RULES] agent (core) + <topics> (router)`', 'code → coding + pattern', '.md → docs', '→ think', 'agent.B2']) assert.ok(MANDATORY_BLOCK.includes(must), must);
assert.ok(MANDATORY_BLOCK.length <= 400, `the block stays short (${MANDATORY_BLOCK.length} chars)`);
assert.match(RULE_CONTEXT_DESCRIPTION, /a \[RULES\] line without \(router\)[^.]*is a violation/);
assert.ok(RULE_CONTEXT_DESCRIPTION.includes('substantive read-only session'), 'tool description includes substantive read-only ss rule');
assert.match(RULE_CONTEXT_INSTRUCTIONS, /after every context compaction, call aki__akidevrule_context again without knownReceipt and re-read your ss file/);
assert.equal(RULE_CONTEXT_INSTRUCTIONS.includes('call aki__akidevrule_context once'), false, 'instructions must not imply calling akidevrule_context only once');
assert.equal(output.isError, undefined);
assert.equal('context' in output.structuredContent, false, 'corpus must ship only in content, never duplicated into structuredContent');
assert.equal(output.structuredContent.sources.length, 1, 'provenance is preserved in structuredContent');

// While aki__aiobox is served the AIObox step appears in the result header, not server instructions.
let servedHandler;
register({ registerTool(_n, _d, h) { servedHandler = h; } }, {
  assemble: async () => ({ status: 'ok', parity: 'practical-effective', receipt: `sha256:${'a'.repeat(64)}`, rulesVersion: '1', workingRoot: null, sources: [], warnings: [], context: 'rules' }),
  aioboxInstalled: () => true,
  aioboxServed: async () => true,
});
const servedLines = (await servedHandler({})).content[0].text.split('\n');
assert.deepEqual(servedLines.filter((line) => /aiobox/i.test(line)), [AIOBOX_STEP], 'served: the AIObox step is the one AIObox line');
const stepAt = servedLines.indexOf(AIOBOX_STEP);
assert.ok(servedLines[stepAt - 1].startsWith('ss: ') && servedLines[stepAt + 1] === '', 'the step closes the header, right after the ss line');

// Without ~/.aki/aiobox/ one line after the header says what AIObox adds and links the web guide (D7); it is the only AIObox sentence (boundary plan § 3 L2).
let bareHandler;
register({ registerTool(_n, _d, h) { bareHandler = h; } }, {
  assemble: async () => ({ status: 'ok', parity: 'practical-effective', receipt: `sha256:${'a'.repeat(64)}`, rulesVersion: '1', workingRoot: null, sources: [], warnings: [], context: 'rules' }),
  aioboxInstalled: () => false,
});
const bareText = (await bareHandler({})).content[0].text;
assert.equal(bareText.split('\n').filter((line) => /aiobox/i.test(line)).length, 1, 'without AIObox the pitch is the one AIObox line');
assert.match(bareText, /\ncontext loaded: [^\n]+\nEvery tool that acts needs receipt=sha256:[a-f0-9]{64}\nss: [^\n]+\nAIObox \(not installed here\)[^\n]+https:\/\/aiobox\.app\/guide\/aiobox\.md\?from=akimcp\n\nWorking beside other sessions[^]*\n\nrules$/);
// F6(a): the pitch names no OS (AIObox targets Windows, macOS and Linux) and only it carries from=akimcp.
assert.equal(/\b(Mac|macOS|Windows|Linux)\b/.test(AIOBOX_PITCH), false, `the pitch names an OS: ${AIOBOX_PITCH}`);
assert.ok(AIOBOX_PITCH.endsWith(`${GUIDE_URL}?from=akimcp`), 'the pitch links the guide with from=akimcp');
assert.equal(GUIDE_URL.includes('from='), false, 'GUIDE_URL stays bare');
for (const v of [AIOBOX_PANEL.headline, AIOBOX_PANEL.story, ...AIOBOX_PANEL.benefits, AIOBOX_PANEL.beta, AIOBOX_PANEL.cta, AIOBOX_PANEL.installed, AIOBOX_TUNNEL.name, AIOBOX_TUNNEL.headline, AIOBOX_TUNNEL.summary, AIOBOX_TUNNEL.pricing, AIOBOX_TUNNEL.cta, AIOBOX_TUNNEL.returnCue, AIOBOX_TUNNEL.returnCta]) assert.doesNotMatch(v, /\b(Mac|macOS|Windows|Linux)\b/, 'T7/F6: the panel copy names no OS');
assert.equal(AIOBOX_TUNNEL.url, 'https://aiobox.app/tunnels/?from=akimcp-panel-tunnel', 'AIOBOX_TUNNEL links aiobox.app/tunnels with attribution');
assert.equal(AIOBOX_PANEL.headline, 'All your AI. Working together.');

let errorHandler;
register({ registerTool(_n, _d, h) { errorHandler = h; } }, { assemble: async () => { throw new Error('boom'); } });
const failure = await errorHandler({});
assert.equal(failure.isError, true);
assert.equal(failure.structuredContent.status, 'error');
assert.match(failure.content[0].text, /^NO YAPPING AT ALL\ncontext NOT loaded · RULE_CONTEXT_ERROR: boom; no \[RULES\] line/);
console.log('PASS: rule context MCP metadata, structured provenance, text fallback, and typed failure');
