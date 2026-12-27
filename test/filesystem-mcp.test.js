#!/usr/bin/env node
// write_file / edit_file keep an existing file's permission bits through the atomic temp-then-rename write, and name an ss write in their result.
import './setup.js';
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'aki-fs-')));
const home = path.join(tmp, 'home');
fs.mkdirSync(path.join(home, 'work'), { recursive: true });
process.env.HOME = home;
process.env.USERPROFILE = home;
process.env.AKI_MCP_DATA_DIR = path.join(home, '.aki', 'mcpsv');
const { register } = await import('../scripts/filesystem-mcp.js');
const { SS_DIR, shapeOf } = await import('../scripts/session-file.js');
assert.equal(SS_DIR, path.join(home, '.aki', 'mcpsv', 'ss'), 'the ss file written below belongs to this test');

const server = new McpServer({ name: 'fs-test', version: '0' });
register(server);
const [a, b] = InMemoryTransport.createLinkedPair();
await server.connect(a);
const client = new Client({ name: 't', version: '0' });
await client.connect(b);
const call = async (name, args) => {
  const r = await client.callTool({ name, arguments: args });
  assert.ok(!r.isError, r.content?.[0]?.text);
  return r.content.map((c) => c.text).join('\n');
};

// D9 of docs/plan/done/ss-session-file.md: a write of a chat's ss ends with a fact line naming it, never an order; any other write does not, an old task working.md included (v2 P9).
const ssFile = path.join(SS_DIR, 'demo', '2026.10.24-1812-ab.md');
const legacy = path.join(home, '.aki', 'mcpsv', 'task', 'old-thread', 'working.md');
for (const f of [ssFile, legacy]) fs.mkdirSync(path.dirname(f), { recursive: true });
// The write-time line also reports whether the ss has the required frontmatter keys and headings.
assert.equal(await call('write_file', { path: ssFile, content: '# goal\n' }), `wrote ${ssFile}\nss file written: ${ssFile} · shape: missing ${shapeOf('# goal\n').join(', ')}`);
assert.match(await call('edit_file', { path: ssFile, edits: [{ oldText: 'goal', newText: 'state' }] }), new RegExp(`\\nss file written: ${ssFile.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} · shape: missing status, repo, .*## Log$`));
const shaped = ['---', ...['status', 'repo', 'chat', 'started', 'parent', 'successor', 'room', 'plan', 'transcript'].map((k) => `${k}: none`), '---', '# t', ...['Now', 'Asked', 'Next', 'Decisions', 'Open', 'Files', 'Log'].map((h) => (h === 'Asked' ? '## Asked\n1. 12:00 task' : `## ${h}`)), ''].join('\n');
assert.equal(await call('write_file', { path: ssFile, content: shaped }), `wrote ${ssFile}\nss file written: ${ssFile} · shape ok`);
assert.match(await call('edit_file', { path: ssFile, edits: [{ oldText: '## Log', newText: '## Log\n- 12:00 x' }] }), new RegExp(`\\nss file written: ${ssFile.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} · shape ok$`), 'an edit is checked on the content it leaves');
assert.equal(await call('write_file', { path: legacy, content: 'x\n' }), `wrote ${legacy}`);
assert.equal(await call('write_file', { path: path.join(home, 'work', 'plain.md'), content: 'x\n' }), `wrote ${path.join(home, 'work', 'plain.md')}`);

after(async () => {
  await client.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('edit_file and write_file preserve POSIX file modes', { skip: process.platform === 'win32' ? 'POSIX mode bits are not enforced on Windows' : false }, async () => {
  const script = path.join(home, 'work', 'run.sh');
  fs.writeFileSync(script, '#!/bin/sh\necho one\n');
  fs.chmodSync(script, 0o755);
  await call('edit_file', { path: script, edits: [{ oldText: 'one', newText: 'two' }] });
  assert.equal(fs.readFileSync(script, 'utf8'), '#!/bin/sh\necho two\n');
  assert.equal(fs.statSync(script).mode & 0o777, 0o755, 'edit_file keeps the exec bit');

  const secret = path.join(home, 'work', 'secret.txt');
  fs.writeFileSync(secret, 'a\n');
  fs.chmodSync(secret, 0o600);
  await call('write_file', { path: secret, content: 'b\n' });
  assert.equal(fs.readFileSync(secret, 'utf8'), 'b\n', 'write_file replaces the content');
  assert.equal(fs.statSync(secret).mode & 0o777, 0o600, 'write_file over a file keeps its mode');
});

test('move_file never replaces what is already at the destination', async () => {
  const [from, to] = ['from.txt', 'to.txt'].map((name) => path.join(home, 'work', name));
  fs.writeFileSync(from, 'new');
  fs.writeFileSync(to, 'kept');
  const refused = await client.callTool({ name: 'move_file', arguments: { source: from, destination: to } });
  assert.deepEqual([refused.isError ?? false, fs.existsSync(from), fs.readFileSync(to, 'utf8')], [true, true, 'kept'], 'refused, and both files are as they were');
  const free = path.join(home, 'work', 'free.txt');
  await call('move_file', { source: from, destination: free });
  assert.deepEqual([fs.existsSync(from), fs.readFileSync(free, 'utf8')], [false, 'new'], 'a free destination takes the file');
});

fs.writeFileSync(path.join(home, 'work', 'Spelling.txt'), 'kept');
const ignoresCase = fs.existsSync(path.join(home, 'work', 'spelling.txt'));
test('move_file changes only the case of a name', { skip: ignoresCase ? false : 'the disk holding the temp folder tells letter case apart' }, async () => {
  await call('move_file', { source: path.join(home, 'work', 'Spelling.txt'), destination: path.join(home, 'work', 'spelling.txt') });
  const names = fs.readdirSync(path.join(home, 'work')).filter((name) => /^spelling/i.test(name));
  assert.deepEqual([names, fs.readFileSync(path.join(home, 'work', 'spelling.txt'), 'utf8')], [['spelling.txt'], 'kept']);
});

test('read_text_file startLine/endLine slices accurately with honest headers and input validation', async () => {
  const sample = path.join(home, 'work', 'lines.txt');
  fs.writeFileSync(sample, ['L1', 'L2', 'L3', 'L4', 'L5', 'L6', 'L7'].join('\n') + '\n');
  assert.equal(await call('read_text_file', { path: sample, startLine: 3, endLine: 5 }), '[lines 3–5 of 7]\nL3\nL4\nL5');
  assert.equal(await call('read_text_file', { path: sample, startLine: 5 }), '[lines 5–7 of 7]\nL5\nL6\nL7');
  assert.equal(await call('read_text_file', { path: sample, endLine: 3 }), '[lines 1–3 of 7]\nL1\nL2\nL3');
  assert.equal(await call('read_text_file', { path: sample, startLine: 4, endLine: 4 }), '[lines 4–4 of 7]\nL4');
  assert.equal(await call('read_text_file', { path: sample, startLine: 20 }), '[lines 20–EOF: beyond EOF (file has 7 lines)]');
  assert.equal(await call('read_text_file', { path: sample, startLine: 20, endLine: 25 }), '[lines 20–25: beyond EOF (file has 7 lines)]');

  // Legacy full, head, and tail stay raw with no slice header.
  assert.equal(await call('read_text_file', { path: sample }), 'L1\nL2\nL3\nL4\nL5\nL6\nL7\n');
  assert.equal(await call('read_text_file', { path: sample, head: 2 }), 'L1\nL2');
  assert.equal(await call('read_text_file', { path: sample, tail: 2 }), 'L7\n');

  const empty = path.join(home, 'work', 'empty.txt');
  fs.writeFileSync(empty, '');
  assert.equal(await call('read_text_file', { path: empty, startLine: 1, endLine: 5 }), '[lines 1–5: beyond EOF (file has 0 lines)]');

  // File > 2 MB reports size when more lines follow and (EOF) at end.
  const big = path.join(home, 'work', 'big-lines.txt');
  const bigLine = 'x'.repeat(100);
  const totalBigLines = 22_000;
  fs.writeFileSync(big, Array.from({ length: totalBigLines }, (_, i) => `${i + 1}:${bigLine}`).join('\n') + '\n');
  const midBig = await call('read_text_file', { path: big, startLine: 10, endLine: 11 });
  assert.match(midBig, /^\[lines 10–11; more lines follow — 2\.\d MB\]\n10:x+\n11:x+$/);
  const eofBig = await call('read_text_file', { path: big, startLine: totalBigLines - 1, endLine: totalBigLines + 5 });
  assert.match(eofBig, new RegExp(`^\\[lines ${totalBigLines - 1}–${totalBigLines} of ${totalBigLines} \\(EOF\\)\\]\\n${totalBigLines - 1}:x+\\n${totalBigLines}:x+$`));

  // Invalid combinations and bounds are refused.
  for (const args of [
    { path: sample, startLine: 1, head: 2 },
    { path: sample, endLine: 3, tail: 2 },
    { path: sample, startLine: 5, endLine: 2 },
    { path: sample, startLine: 0 },
    { path: sample, startLine: 1.5 },
  ]) {
    const res = await client.callTool({ name: 'read_text_file', arguments: args });
    assert.equal(res.isError, true, `expected error for ${JSON.stringify(args)}`);
  }
});

test('read_text_file preserves multi-byte UTF-8 and CRLF across 1024-byte chunk boundaries in head, tail, and startLine/endLine', async () => {
  const utf8File = path.join(home, 'work', 'vietnamese.txt');
  // Pad to place 3-byte Vietnamese characters directly across the 1024-byte chunk boundary.
  const pad = 'a'.repeat(1022);
  const lines = [
    `${pad}tiếng Việt đầu tiên`,
    'dòng thứ hai có dấu chuẩn ệ ộ ữ',
    `${'b'.repeat(1023)}biên thứ hai tiếng Việt`,
    'dòng cuối cùng trọn vẹn ư ơ đ',
  ];
  fs.writeFileSync(utf8File, lines.join('\r\n') + '\r\n', 'utf8');
  const headOut = await call('read_text_file', { path: utf8File, head: 2 });
  assert.equal(headOut.includes('\uFFFD'), false, 'head has no U+FFFD replacement char');
  assert.equal(headOut, `${lines[0]}\n${lines[1]}`);

  const tailOut = await call('read_text_file', { path: utf8File, tail: 3 });
  assert.equal(tailOut.includes('\uFFFD'), false, 'tail has no U+FFFD replacement char');
  assert.equal(tailOut, `${lines[2]}\n${lines[3]}\n`);

  const rangeOut = await call('read_text_file', { path: utf8File, startLine: 1, endLine: 4 });
  assert.equal(rangeOut.includes('\uFFFD'), false, 'startLine/endLine has no U+FFFD replacement char');
  assert.equal(rangeOut, `[lines 1–4 of 4]\n${lines.join('\n')}`);
});

test('read_text_file with startLine/endLine still refuses credential files and redacts secrets through the tools server', async () => {
  const credFile = path.join(process.env.AKI_MCP_DATA_DIR, 'tokens.json');
  fs.mkdirSync(path.dirname(credFile), { recursive: true });
  fs.writeFileSync(credFile, '{"secret":"top"}\n');
  const refused = await client.callTool({ name: 'read_text_file', arguments: { path: credFile, startLine: 1, endLine: 1 } });
  assert.equal(refused.isError, true, 'credential file stays refused with startLine/endLine');

  const { createToolsServer } = await import('../scripts/tools-server.js');
  const ts = createToolsServer();
  const [cSide, sSide] = InMemoryTransport.createLinkedPair();
  await ts.connect(sSide);
  const c = new Client({ name: 'redact-range', version: '0' });
  await c.connect(cSide);
  try {
    const secretFile = path.join(home, 'work', 'env-sample.txt');
    const fakeTok = ['ghp_', 'A'.repeat(36)].join('');
    fs.writeFileSync(secretFile, `line1\nTOKEN=${fakeTok}\nline3\n`);
    const res = await c.callTool({ name: 'aki__read_text_file', arguments: { path: secretFile, startLine: 2, endLine: 2 } });
    assert.ok(!res.isError);
    const out = res.content[0].text;
    assert.ok(out.startsWith('[lines 2–2 of 3]\n'));
    assert.equal(out.includes(fakeTok), false, 'secret token is redacted in line-range output');
    assert.ok(out.includes('[redacted]'));
  } finally {
    await c.close();
    await ts.close();
  }
});

test('edit_file refuses empty oldText and ambiguous multi-matches on exact and whitespace-tolerant paths without writing', async () => {
  const target = path.join(home, 'work', 'dup.txt');
  const initial = '  alpha\nkeep\n  alpha\n  alpha\n  alpha\n  alpha\n  alpha\n';
  fs.writeFileSync(target, initial);

  const emptyErr = await client.callTool({ name: 'edit_file', arguments: { path: target, edits: [{ oldText: '', newText: 'x' }] } });
  assert.equal(emptyErr.isError, true);
  assert.match(emptyErr.content[0].text, /oldText must not be empty/);

  const exactDup = await client.callTool({ name: 'edit_file', arguments: { path: target, edits: [{ oldText: '  alpha', newText: '  beta' }] } });
  assert.equal(exactDup.isError, true);
  assert.match(exactDup.content[0].text, /oldText matched 6 times \(lines 1, 3, 4, 5, 6…\); add surrounding context so the match is unique/);

  // Whitespace-tolerant fallback (no exact match for 'alpha' with different indent) also catches all duplicates.
  const wsDup = await client.callTool({ name: 'edit_file', arguments: { path: target, edits: [{ oldText: '    alpha', newText: '    beta' }] } });
  assert.equal(wsDup.isError, true);
  assert.match(wsDup.content[0].text, /oldText matched 6 times \(lines 1, 3, 4, 5, 6…\); add surrounding context so the match is unique/);
  assert.equal(fs.readFileSync(target, 'utf8'), initial, 'ambiguous edit must not write to disk');

  // Unique match still succeeds (dryRun and real write).
  const dry = await call('edit_file', { path: target, edits: [{ oldText: 'keep\n  alpha', newText: 'keep\n  beta' }], dryRun: true });
  assert.match(dry, /^-  alpha$/m);
  assert.match(dry, /^\+  beta$/m);
  assert.equal(fs.readFileSync(target, 'utf8'), initial, 'dryRun leaves file untouched');
  await call('edit_file', { path: target, edits: [{ oldText: 'keep\n  alpha', newText: 'keep\n  beta' }] });
  assert.ok(fs.readFileSync(target, 'utf8').includes('keep\n  beta\n'));
});
