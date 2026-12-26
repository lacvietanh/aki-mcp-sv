// session-file.js: the ss path's project key, label, mint, acceptance, age and the header a context call returns (docs/plan/done/ss-session-file.md P1).
import { dataDir } from './setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SS_DIR, projectKey, sanitizeLabel, mintSessionPath, acceptSessionPath, acceptSeatPath, acceptChatFile, shapeOf, shapeNote, shapeFromResult, ssAgeMinutes, staleLine, sessionFor } from '../scripts/session-file.js';

assert.equal(SS_DIR, path.join(dataDir, 'ss'), 'the ss files written below belong to the suite');
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ss-')));
const at = new Date(2026, 9, 24, 18, 12);
const cwdKey = (p) => p.replace(/[^A-Za-z0-9._-]/g, '-');
const minutesAgo = (file, n) => { const t = new Date(Date.now() - n * 60_000); fs.utimesSync(file, t, t); };

test('projectKey is the basename of the project folder: the nearest git working tree or Aki Dev Sync project at or under the root, a linked worktree naming its main tree, else the working folder as Claude Code keys it, and _ only without a path', () => {
  const root = path.join(tmp, 'roots');
  const repo = path.join(root, 'my repo');
  fs.mkdirSync(path.join(repo, '.git', 'worktrees', 'wt'), { recursive: true });
  fs.mkdirSync(path.join(repo, 'src', 'deep'), { recursive: true });
  assert.equal(projectKey(path.join(repo, 'src', 'deep'), root), 'my-repo', 'a character outside [A-Za-z0-9._-] becomes -');
  assert.equal(projectKey(path.join(repo, 'src', 'not-yet', 'a.md'), root), 'my-repo', 'a path not created yet walks up the same way');
  fs.writeFileSync(path.join(repo, '.git', 'worktrees', 'wt', 'commondir'), '../..\n');
  const worktree = path.join(root, 'wt');
  fs.mkdirSync(path.join(worktree, 'src'), { recursive: true });
  fs.writeFileSync(path.join(worktree, '.git'), `gitdir: ${path.join(repo, '.git', 'worktrees', 'wt')}\n`);
  assert.equal(projectKey(path.join(worktree, 'src'), root), 'my-repo', 'a linked worktree names its main working tree');
  const sub = path.join(root, 'sub');
  fs.mkdirSync(sub);
  fs.writeFileSync(path.join(sub, '.git'), 'gitdir: ../my repo/.git/modules/sub\n');
  assert.equal(projectKey(sub, root), 'sub', 'a .git file with no commondir behind it (a submodule) names its own folder');
  const synced = path.join(root, 'labs', 'motion');
  fs.mkdirSync(path.join(synced, '.akidevsync'), { recursive: true });
  fs.mkdirSync(path.join(synced, 'pj', 'kinhdich'), { recursive: true });
  fs.writeFileSync(path.join(synced, '.akidevsync', 'project.json'), '{"name":"Motion studio"}');
  assert.equal(projectKey(path.join(synced, 'pj', 'kinhdich'), root), 'motion', 'a folder without git that Aki Dev Sync holds is the project, named by its folder');
  fs.mkdirSync(path.join(root, 'plain'));
  assert.equal(projectKey(path.join(root, 'plain'), root), cwdKey(path.join(root, 'plain')), 'no project folder on the walk: the working folder path, every other character -');
  const outer = path.join(tmp, 'outer');
  fs.mkdirSync(path.join(outer, '.git'), { recursive: true });
  fs.mkdirSync(path.join(outer, 'inner'));
  assert.equal(projectKey(path.join(outer, 'inner'), path.join(outer, 'inner')), cwdKey(path.join(outer, 'inner')), 'a .git above the root is not this project');
  assert.equal(projectKey(undefined, root), '_');
});

test('sanitizeLabel folds to lowercase ASCII, joins words with -, cuts at 24 on a whole word', () => {
  assert.equal(sanitizeLabel('P37·W8'), 'p37w8');
  assert.equal(sanitizeLabel('Sửa lỗi đăng nhập'), 'sua-loi-dang-nhap');
  assert.equal(sanitizeLabel('council secretary tachnhac'), 'council-secretary', 'a word that would be cut mid-way is dropped');
  assert.equal(sanitizeLabel(`${'a'.repeat(24)} bbb`), 'a'.repeat(24), 'a word ending exactly at 24 stays');
  assert.equal(sanitizeLabel('a'.repeat(30)), 'a'.repeat(24), 'one long word is cut at 24');
  assert.equal(sanitizeLabel('  --  '), '');
  assert.equal(sanitizeLabel(undefined), '');
});

test('mintSessionPath names the file by local time and label, and never reuses a taken name', () => {
  const dir = path.join(tmp, 'mint');
  const named = mintSessionPath({ project: 'aki-mcp-sv', label: 'P37·W8', now: at, dir });
  assert.equal(named, path.join(dir, 'aki-mcp-sv', '2026.10.24-1812-p37w8.md'));
  assert.match(path.basename(mintSessionPath({ project: '_', now: at, dir })), /^2026\.10\.24-1812-[a-z0-9]{2}\.md$/, 'no label: 2 random characters');
  fs.mkdirSync(path.dirname(named), { recursive: true });
  fs.writeFileSync(named, '');
  const second = mintSessionPath({ project: 'aki-mcp-sv', label: 'P37·W8', now: at, dir });
  assert.match(path.basename(second), /^2026\.10\.24-1812-p37w8-[a-z0-9]{2}\.md$/);
  assert.equal(acceptSessionPath(second, { dir }), second, 'the collision name is still an ss name');
  const twinA = mintSessionPath({ project: 'aki-mcp-sv', label: 'twin', now: at, dir });
  const twinB = mintSessionPath({ project: 'aki-mcp-sv', label: 'twin', now: at, dir });
  assert.notEqual(twinA, twinB, 'two chats minting in the same minute never share a path, though neither file exists yet');
  const longest = mintSessionPath({ project: 'aki-mcp-sv', label: 'a'.repeat(30), now: at, dir });
  assert.equal(path.basename(longest), `2026.10.24-1812-${'a'.repeat(24)}.md`);
  assert.equal(acceptSessionPath(longest, { dir }), longest, 'a 24-character label is accepted back, so a kept ss stays kept');
});

test('acceptSessionPath takes only an ss name directly under <ss dir>/<project>/', () => {
  const good = path.join(SS_DIR, 'aki-mcp-sv', '2026.10.24-1812-ab.md');
  assert.equal(acceptSessionPath(good), good);
  for (const bad of [
    path.join(tmp, 'aki-mcp-sv', '2026.10.24-1812-ab.md'),
    `${SS_DIR}/aki-mcp-sv/../x/2026.10.24-1812-ab.md`,
    path.join(SS_DIR, 'aki-mcp-sv', 'notes.md'),
    path.join(SS_DIR, 'aki-mcp-sv', 'sub', '2026.10.24-1812-ab.md'),
    path.join(SS_DIR, '2026.10.24-1812-ab.md'),
    'ss/aki-mcp-sv/2026.10.24-1812-ab.md',
    42,
  ]) assert.equal(acceptSessionPath(bad), null, String(bad));
  const win = { dir: 'C:\\Users\\a\\.aki\\mcpsv\\ss', pathApi: path.win32 };
  assert.equal(acceptSessionPath('C:/Users/a/.aki/mcpsv/ss/proj/2026.10.24-1812-ab.md', win), 'C:\\Users\\a\\.aki\\mcpsv\\ss\\proj\\2026.10.24-1812-ab.md', 'forward slashes on Windows');
  assert.ok(acceptSessionPath('c:\\users\\A\\.aki\\mcpsv\\ss\\proj\\2026.10.24-1812-ab.md', win), 'Windows paths compare case-insensitively');
});

const room = path.join(os.homedir(), '.aki', 'agent-council', 'p', '2026.11.03-0100-ship');
const seat = path.join(room, 'maker.md');

test('a chat file is an ss or a seat file directly in a council room, not a task working.md', () => {
  const ss = path.join(SS_DIR, 'p', '2026.10.24-1812-ab.md');
  assert.equal(acceptChatFile(ss), ss);
  assert.equal(acceptChatFile(seat), seat);
  assert.equal(acceptSessionPath(seat), null, 'a seat file is no ss, so its writes carry no ss line');
  assert.equal(acceptSeatPath(path.join(room, 'notes', 'maker.md')), null, 'one room level only');
  assert.equal(acceptSeatPath(`${room}/../2026.11.03-0100-other/maker.md`), null);
  assert.equal(acceptSeatPath(path.join(path.dirname(room), 'loose-room', 'maker.md')), null, 'a room name starts with its date');
  assert.equal(acceptChatFile(path.join(os.homedir(), '.aki', 'mcpsv', 'task', 'old-thread', 'working.md')), null);
  assert.equal(acceptSeatPath('C:\\Users\\a\\.aki\\agent-council\\p\\2026.11.03-0100-ship\\maker.md', { dir: 'C:\\Users\\a\\.aki\\agent-council', pathApi: path.win32 }), 'C:\\Users\\a\\.aki\\agent-council\\p\\2026.11.03-0100-ship\\maker.md');
});

test('staleLine says nothing for a fresh file and names a missing or stale one', () => {
  const file = path.join(SS_DIR, 'stale', '2026.10.24-1812-ab.md');
  assert.equal(ssAgeMinutes(file), -1);
  assert.equal(staleLine(file), `ss: ${file} · not created yet`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '# t\n');
  assert.equal(staleLine(file), null);
  minutesAgo(file, 14);
  assert.equal(staleLine(file), null, 'under 15 minutes is current');
  minutesAgo(file, 20);
  assert.equal(ssAgeMinutes(file), 20);
  assert.equal(staleLine(file), `ss: ${file} · last written 20 min ago`);
  assert.equal(staleLine('/etc/hosts'), 'ss: not an ss path, ignored');
  const unreadable = path.join(SS_DIR, 'p'.repeat(300), '2026.10.24-1812-ab.md');
  assert.equal(ssAgeMinutes(unreadable), null, 'a stat error other than a missing file is not a throw');
  assert.equal(staleLine(unreadable), null);
});

test('sessionFor mints, keeps, ignores, and reports an unreachable data dir', () => {
  const repo = path.join(tmp, 'demo-repo');
  fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
  const fresh = sessionFor({ label: 'Fix bug', workingPath: repo, workingRoot: tmp, now: at });
  assert.equal(fresh.state, 'new');
  assert.equal(fresh.path, path.join(SS_DIR, 'demo-repo', '2026.10.24-1812-fix-bug.md'));
  assert.equal(fresh.line, `ss: ${fresh.path} · new · folder missing`);
  fs.mkdirSync(path.dirname(fresh.path), { recursive: true });
  assert.match(sessionFor({ workingPath: repo, workingRoot: tmp, now: at }).line, / · new · folder ready$/);
  assert.deepEqual(sessionFor({ ss: fresh.path }), { path: fresh.path, state: 'kept', line: `ss: ${fresh.path} · kept · not created yet` });
  fs.writeFileSync(fresh.path, '# t\n');
  assert.equal(sessionFor({ ss: fresh.path, label: 'other' }).line, `ss: ${fresh.path} · kept`, 'a later label never renames a kept ss');
  const ignored = sessionFor({ ss: '/etc/hosts', workingPath: repo, workingRoot: tmp, now: at });
  assert.equal(ignored.state, 'ignored');
  assert.match(ignored.line, /^ss: .+ · new \(the ss given was ignored: not an ss path\)$/);
  assert.deepEqual(sessionFor({ ss: seat, workingPath: room }), { path: seat, state: 'kept', line: `ss: ${seat} · kept · not created yet` });
  assert.deepEqual(sessionFor({ workingPath: room, workingRoot: tmp, now: at }), { path: null, state: 'council', line: `ss: none minted · ${room} is a council room; its seat file is this chat's ss` });
  const settingsFile = path.join(dataDir, 'setting.json');
  fs.writeFileSync(settingsFile, JSON.stringify({ folders: [tmp] }));
  try {
    assert.deepEqual(sessionFor({ ss: fresh.path }), { path: null, state: 'unavailable', line: `ss: unavailable · ${dataDir} is outside the allowed folders; add it under Folders in the panel` });
  } finally {
    fs.rmSync(settingsFile, { force: true });
  }
});

test('projectKey keys a no-git file by its folder, like a folder', () => {
  const dir = fs.mkdtempSync(path.join(tmp, 'nogit-'));
  const file = path.join(dir, 'notes.md');
  fs.writeFileSync(file, 'x');
  assert.equal(projectKey(file), cwdKey(dir));
  assert.equal(projectKey(dir), cwdKey(dir));
});

test('sessionFor moves an ss not created yet under the project of a later working path', () => {
  const repo = path.join(tmp, 'move-repo');
  fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
  const first = sessionFor({ label: 'Move me', now: at });
  assert.equal(first.path, path.join(SS_DIR, '_', '2026.10.24-1812-move-me.md'));
  const target = path.join(SS_DIR, 'move-repo', '2026.10.24-1812-move-me.md');
  const moved = sessionFor({ ss: first.path, workingPath: path.join(repo, 'src'), workingRoot: tmp });
  assert.deepEqual(moved, { path: target, state: 'moved', line: `ss: ${target} · moved from _, not created yet · folder missing` }, 'same minute and label, under the project');
  assert.equal(sessionFor({ ss: moved.path, workingPath: repo, workingRoot: tmp }).state, 'kept', 'in its own project it stays');
  assert.equal(sessionFor({ ss: moved.path }).state, 'kept', 'a call without a path never sends it back to _');
  const written = sessionFor({ label: 'Written', now: at }).path;
  fs.mkdirSync(path.dirname(written), { recursive: true });
  fs.writeFileSync(written, '# t\n');
  assert.equal(sessionFor({ ss: written, workingPath: repo, workingRoot: tmp }).line, `ss: ${written} · kept`, 'a file the chat has written never moves: AkiMCP writes no file');
});

test('shapeOf names what an ss lacks of the v2 frontmatter and headings, and reports a v1 file instead of refusing it', () => {
  const shaped = ['---', ...['status', 'repo', 'chat', 'started', 'parent', 'successor', 'room', 'plan', 'transcript'].map((k) => `${k}: none`), '---', '# t', ...['Now', 'Asked', 'Next', 'Decisions', 'Open', 'Files', 'Log'].map((h) => `## ${h}`), ''].join('\n');
  assert.deepEqual(shapeOf(shaped), []);
  assert.deepEqual(shapeOf(shaped.replace(/\n/g, '\r\n')), [], 'CRLF files count');
  assert.deepEqual(shapeOf(shaped.replace('status: none\n', '').replace('## Now\n', '')), ['status', '## Now']);
  assert.deepEqual(shapeOf(shaped.replace('transcript: none\n---\n', '---\ntranscript: none\n')), ['transcript'], 'a key after the closing --- is body, not frontmatter');
  assert.deepEqual(shapeOf(`status: active\n${shaped.slice(shaped.indexOf('# t'))}`), ['status', 'repo', 'chat', 'started', 'parent', 'successor', 'room', 'plan', 'transcript'], 'frontmatter has to open the file');
  const v1 = shapeOf('# goal\n## State\n## Next\n');
  assert.equal(v1.length, 9 + 6, 'a v1 file is told everything it lacks');
  assert.deepEqual([v1[0], v1.at(-1), v1.includes('## Next')], ['status', '## Log', false]);
});

test('the write-time note and the call log field are one format, written and read back', () => {
  assert.equal(shapeNote('---\nstatus: active\n---\n'), `shape: missing ${shapeOf('---\nstatus: active\n---\n').join(', ')}`);
  assert.equal(shapeFromResult('wrote /p\nss file written: /p · shape ok'), 'ok');
  assert.equal(shapeFromResult('```diff\n+x\n```\nss file written: /p · shape: missing status, ## Now'), 2, 'the count of what is missing');
  assert.equal(shapeFromResult('wrote /p\nss file written: /p'), undefined, 'a line without a shape has none');
  assert.equal(shapeFromResult('wrote /p'), undefined);
  assert.equal(shapeFromResult(undefined), undefined);
});

test('the write-time note adds the size past 35 KB and the parent open items a successor does not carry, and the log still reads the shape', () => {
  const head = (parent) => `---\nstatus: active\nparent: ${parent}\n---\n# t\n## Open\n`;
  assert.equal(shapeNote(head('null')), shapeNote(head('null')).split(' · ')[0], 'no parent and a small file: the shape alone');
  const big = shapeNote(`${head('~')}${'x'.repeat(36 * 1024)}`);
  assert.match(big, / · size: 36\.\d KB \(> 35 KB — move old log to the side folder\)$/);
  assert.equal(shapeFromResult(`ss file written: /p · ${big}`), shapeOf(head('~')).length, 'the call log still counts what is missing');
  assert.equal(shapeFromResult('ss file written: /p · shape ok · parent missing'), 'ok');

  const parent = path.join(SS_DIR, 'handoff', '2026.10.24-1812-old.md');
  assert.match(shapeNote(head(parent)), / · parent missing$/);
  assert.match(shapeNote(head('/etc/hosts')), / · parent is not an ss path$/, 'any other file is never read');
  fs.mkdirSync(path.dirname(parent), { recursive: true });
  fs.writeFileSync(parent, '---\nstatus: handed-off\n---\n## Open\n- [ ] ship the guide\n- DONE(1) closed\n- [x] done item\n- (none)\n* check the canary\n## Log\n- not an open item\n');
  assert.match(shapeNote(head(parent)), / · parent open: 2 item\(s\) not in this ss$/);
  assert.match(shapeNote(`${head(`"${parent}"`)}- ship the guide\n`), / · parent open: 1 item\(s\) not in this ss$/, 'a carried item counts as carried; a quoted path is read');
  assert.equal(shapeNote(`${head(parent)}- ship the guide\n- check the canary\n`).includes(' · parent'), false, 'every item carried: nothing said');
  assert.equal(fs.readFileSync(parent, 'utf8').includes('ship the guide'), true, 'the parent is never written');

  fs.writeFileSync(parent, '---\nstatus: handed-off\n---\n## Open\n- Done criteria: the canary passes\n- DONE — shipped\n- ship\n');
  assert.match(shapeNote(head(parent)), / · parent open: 2 item\(s\) not in this ss$/, 'a DONE marker closes an item; a word starting with done does not');
  assert.match(shapeNote(`${head(parent)}shipping notes, no bullet\n- shipped the guide\n- Done criteria: the canary passes\n`), / · parent open: 1 item\(s\) not in this ss$/, 'only a bullet naming the item as whole words carries it');
});

test('shapeNote appends asked empty only when ## Asked exists with zero non-placeholder lines, without breaking shapeFromResult', () => {
  const fullWithAsked = (askedBody) => [
    '---',
    ...['status', 'repo', 'chat', 'started', 'parent', 'successor', 'room', 'plan', 'transcript'].map((k) => `${k}: none`),
    '---',
    '# task',
    '## Now',
    'step 1',
    '## Asked',
    ...askedBody,
    '## Next',
    '- [ ] step 2',
    '## Decisions',
    '- none',
    '## Open',
    '- (none)',
    '## Files',
    '- none',
    '## Log',
    '- 01:00 started',
  ].join('\n');

  assert.equal(shapeNote(fullWithAsked(['1. 01:22 "fix bug X"'])), 'shape ok');
  for (const emptyLines of [[], [''], ['   ', 'none', '(none)', '-', '—', '- (none)', '1. —', '1. ']]) {
    const note = shapeNote(fullWithAsked(emptyLines));
    assert.equal(note, 'shape ok · asked empty', `empty ## Asked (${JSON.stringify(emptyLines)}) reports asked empty`);
    assert.equal(shapeFromResult(`ss file written: /p · ${note}`), 'ok');
  }
  const missingAsked = fullWithAsked([]).replace('## Asked\n', '');
  assert.equal(shapeNote(missingAsked), 'shape: missing ## Asked', 'missing ## Asked reports missing heading without duplicate asked empty');
  assert.equal(shapeFromResult('ss file written: /p · shape: missing status · asked empty'), 1);
});

test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
