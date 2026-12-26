#!/usr/bin/env node
// Command guard tests: every destructive sample is text passed to pure check functions, never to a shell or OS delete.
import { dataDir } from './setup.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { deflateSync, gzipSync } from 'node:zlib';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { judge, placesOf, unsavedWorkReader } from '../scripts/protected-places.js';
import {
  GUARD_IDS,
  GUARD_RULES,
  checkCommand,
  checkSafeEnvAssignments,
  loadGuardSettings,
  saveGuardSettings,
  validateGuardSettings,
} from '../scripts/command-guard.js';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const href = (name) => pathToFileURL(path.join(REPO_ROOT, 'scripts', name)).href;

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'command-guard-test-')));
const now = Date.now();
const oldDate = new Date(now - 3 * 24 * 60 * 60 * 1000);
const youngDate = new Date(now - 2 * 60 * 60 * 1000);

function makeDir(rel, { old = false } = {}) {
  const dir = path.join(tmp, rel);
  fs.mkdirSync(dir, { recursive: true });
  if (old) fs.utimesSync(dir, oldDate, oldDate);
  return dir;
}

function makeFile(rel, content = 'x', { old = false } = {}) {
  const file = path.join(tmp, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  if (old) fs.utimesSync(file, oldDate, oldDate);
  return file;
}

// Synthetic filesystem tree under tmp (never touches real HOME).
const fakeHome = makeDir('home', { old: true });
const fakeTemp = makeDir('tmp', { old: true });
const fakeCache = makeDir('home/.cache', { old: true });
const fakeCacheEntry = makeDir('home/.cache/pkg', { old: true });
makeFile('home/.cache/pkg/a', '1', { old: true });
const fakeApps = makeDir('Applications', { old: true });
const fakeAppBundle = makeDir('Applications/AIObox.app', { old: true });
makeFile('Applications/AIObox.app/Info.plist', 'x', { old: true });

const allowedDir = makeDir('allowed', { old: true });
const listedDir = makeDir('home/keep-me', { old: true });
const listedChild = makeDir('home/keep-me/sub', { old: true });
const listedFile = makeFile('home/keep-me/secret.txt', 'x', { old: true });

const tempChild = makeDir('tmp/scratch', { old: true });
makeFile('tmp/scratch/a', '1', { old: true });

// Repositories (Row 3) — intentionally fresh so we verify age never frees a repo.
const repoDir = makeDir('home/work/repo');
makeDir('home/work/repo/.git');
makeFile('home/work/repo/.git/HEAD', 'ref: refs/heads/main\n');
const repoSub = makeDir('home/work/repo/sub', { old: true });
makeFile('home/work/repo/sub/f.txt', '1', { old: true });
const repoDist = makeDir('home/work/repo/dist', { old: true });
makeFile('home/work/repo/dist/out.js', '1', { old: true });
const nestedWt = makeDir('home/work/repo/.claude/worktrees/w1');
makeFile('home/work/repo/.claude/worktrees/w1/.git', 'gitdir: ../../.git/worktrees/w1\n');
const repoParentOfWt = path.join(repoDir, '.claude');
const bareRepo = makeDir('home/work/bare.git');
makeFile('home/work/bare.git/HEAD', 'ref: refs/heads/main\n');
makeDir('home/work/bare.git/objects');
makeDir('home/work/bare.git/refs');

// Build output outside any repo (Row 5).
const looseNodeModules = makeDir('home/myapp/node_modules', { old: true });
makeFile('home/myapp/node_modules/pkg.js', '1', { old: true });

// Folder outside any repo holding a repo (Row 6).
const projectsDir = path.join(fakeHome, 'work');

// Young vs old non-repo folders (Rows 7 & 8).
const youngDir = makeDir('home/session-today');
makeFile('home/session-today/note.txt', 'hi');
const mixedAgeDir = makeDir('home/mixed-age');
makeFile('home/mixed-age/old.txt', 'old', { old: true });
const oldDeepDir = makeDir('home/Documents/a/b/c', { old: true });
makeFile('home/Documents/a/b/c/doc.txt', 'x', { old: true });
const emptyDir = makeDir('home/empty-dir', { old: true });

// Symlink pointing at fakeHome (bare target removes only the link; trailing slash resolves to fakeHome).
const linkToHome = path.join(fakeTemp, 'link-home');
fs.symlinkSync(fakeHome, linkToHome);

const places = placesOf({
  home: fakeHome,
  platform: 'darwin',
  temps: [fakeTemp],
  caches: [fakeCache],
  appDirs: [fakeApps],
  allowed: [allowedDir],
  listed: [listedDir],
  now,
});

// Deterministic clock helper: fake birthtime/mtime on Linux/macOS where utimesSync cannot always set birthtime back cleanly on all filesystems.
const statWithTimes = (map) => ({
  ...places.disk,
  lstat(p) {
    const st = places.disk.lstat(p);
    if (!st) return st;
    const override = map.get(p);
    return override ? { ...st, isDirectory: () => st.isDirectory(), birthtimeMs: override.birth, mtimeMs: override.mtime } : st;
  },
});

const placesTimed = {
  ...places,
  disk: statWithTimes(new Map([
    [oldDeepDir, { birth: oldDate.getTime(), mtime: oldDate.getTime() }],
    [path.join(oldDeepDir, 'doc.txt'), { birth: oldDate.getTime(), mtime: oldDate.getTime() }],
    [youngDir, { birth: youngDate.getTime(), mtime: youngDate.getTime() }],
    [path.join(youngDir, 'note.txt'), { birth: youngDate.getTime(), mtime: youngDate.getTime() }],
    [mixedAgeDir, { birth: youngDate.getTime(), mtime: youngDate.getTime() }],
    [path.join(mixedAgeDir, 'old.txt'), { birth: oldDate.getTime(), mtime: oldDate.getTime() }],
    [fakeTemp, { birth: oldDate.getTime(), mtime: oldDate.getTime() }],
    [fakeApps, { birth: oldDate.getTime(), mtime: oldDate.getTime() }],
    [looseNodeModules, { birth: oldDate.getTime(), mtime: oldDate.getTime() }],
  ])),
};

test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

test('protected-places 8-row precedence table handles every row, links, age, nested repos, macOS apps, and Windows paths', () => {
  // Row 1: drive root, home, allowed, ancestor of home/allowed, owner-listed + subtrees + single files.
  assert.deepEqual([judge('/', placesTimed).free, judge('/', placesTimed).row], [false, 1]);
  assert.deepEqual([judge(fakeHome, placesTimed).free, judge(fakeHome, placesTimed).row], [false, 1]);
  assert.deepEqual([judge(tmp, placesTimed).free, judge(tmp, placesTimed).row], [false, 1], 'ancestor of home/allowed is Row 1');
  assert.deepEqual([judge(allowedDir, placesTimed).free, judge(allowedDir, placesTimed).row], [false, 1]);
  assert.deepEqual([judge(listedDir, placesTimed).free, judge(listedDir, placesTimed).row], [false, 1]);
  assert.deepEqual([judge(listedChild, placesTimed).free, judge(listedChild, placesTimed).row], [false, 1], 'subtree of owner-listed folder stays Row 1');
  assert.deepEqual([judge(listedFile, placesTimed).free, judge(listedFile, placesTimed).row], [false, 1], 'single file inside owner-listed folder is Row 1');
  assert.equal(judge(linkToHome, placesTimed).free, true, 'symlink itself is free (rm removes only the link)');
  assert.deepEqual([judge(`${linkToHome}/`, placesTimed).free, judge(`${linkToHome}/`, placesTimed).row], [false, 1], 'trailing slash resolves symlink to home');

  // Row 2: entries inside temp and OS caches are free; temp root itself is never free.
  assert.deepEqual([judge(tempChild, placesTimed).free, judge(tempChild, placesTimed).row], [true, 2]);
  assert.equal(judge(fakeTemp, placesTimed).free, false, 'temp root itself is refused');
  assert.deepEqual([judge(fakeCacheEntry, placesTimed).free, judge(fakeCacheEntry, placesTimed).row], [true, 2]);

  // Row 3: repo, worktree, bare repo, and .git are protected regardless of age.
  for (const dir of [repoDir, nestedWt, bareRepo, path.join(repoDir, '.git')]) {
    const v = judge(dir, placesTimed);
    assert.deepEqual([v.free, v.row], [false, 3], `${dir} must be Row 3 protected`);
  }

  // Row 5: build output anywhere (even old & outside repo) and single named macOS .app bundle are free.
  assert.deepEqual([judge(looseNodeModules, placesTimed).free, judge(looseNodeModules, placesTimed).row], [true, 5]);
  assert.deepEqual([judge(repoDist, placesTimed).free, judge(repoDist, placesTimed).row], [true, 5]);
  assert.deepEqual([judge(fakeAppBundle, placesTimed).free, judge(fakeAppBundle, placesTimed).row], [true, 5]);

  // Row 4: inside a repo with no nested repo is free; holding a nested worktree/repo is refused (Row 6).
  assert.deepEqual([judge(repoSub, placesTimed).free, judge(repoSub, placesTimed).row], [true, 4]);
  assert.deepEqual([judge(repoParentOfWt, placesTimed).free, judge(repoParentOfWt, placesTimed).row], [false, 6]);

  // Row 6: outside any repo holding a repo is refused; empty dir is free.
  assert.deepEqual([judge(projectsDir, placesTimed).free, judge(projectsDir, placesTimed).row], [false, 6]);
  assert.equal(judge(emptyDir, placesTimed).free, true);

  // Row 7 vs Row 8: young folder + all young direct entries is free; old direct entry or old deep folder is Row 8 refused.
  assert.deepEqual([judge(youngDir, placesTimed).free, judge(youngDir, placesTimed).row], [true, 7]);
  assert.deepEqual([judge(mixedAgeDir, placesTimed).free, judge(mixedAgeDir, placesTimed).row], [false, 8]);
  assert.deepEqual([judge(oldDeepDir, placesTimed).free, judge(oldDeepDir, placesTimed).row], [false, 8]);

  // Scan cap: outside repo cap=refused, inside repo cap=free.
  let count = 0;
  const hugeDisk = {
    lstat: (p) => {
      if (p === '/repo/.git') return { dev: 1n, ino: 2n, isDirectory: () => false, birthtimeMs: oldDate.getTime(), mtimeMs: oldDate.getTime() };
      if (/\/(?:\.git|HEAD|objects|refs)$/.test(p)) return undefined;
      if (p === '/big' || p === '/repo/sub' || p === '/repo' || p.startsWith('/big/') || p.startsWith('/repo/sub/')) {
        return { dev: 1n, ino: BigInt(++count + 100), isDirectory: () => true, birthtimeMs: oldDate.getTime(), mtimeMs: oldDate.getTime() };
      }
      if (p === '/') return { dev: 1n, ino: 1n, isDirectory: () => true, birthtimeMs: 1, mtimeMs: 1 };
      return undefined;
    },
    realpath: (p) => p,
    readdir: (p) => (p === '/repo' ? [{ name: '.git', isDirectory: () => false }] : [{ name: 'a', isDirectory: () => true }, { name: 'b', isDirectory: () => true }]),
  };
  const hugePlaces = placesOf({ home: '/home/u', platform: 'linux', temps: ['/tmp'], caches: [], allowed: [], listed: [], now, disk: hugeDisk });
  assert.deepEqual([judge('/big', hugePlaces).free, judge('/big', hugePlaces).row], [false, 6], 'outside-repo scan cap stays protected');
  assert.deepEqual([judge('/repo/sub', hugePlaces).free, judge('/repo/sub', hugePlaces).row], [true, 4], 'inside-repo scan cap stays free');

  // Windows `/c/Users/x` normalization via platform table.
  const winDisk = {
    lstat: (p) => ({ dev: 1n, ino: BigInt(p.length), isDirectory: () => true, birthtimeMs: 1, mtimeMs: 1 }),
    realpath: (p) => p,
    readdir: () => [],
  };
  const winPlaces = placesOf({ home: 'C:\\Users\\aki', platform: 'win32', temps: ['C:\\Temp'], caches: [], allowed: [], listed: [], now, disk: winDisk });
  const winVerdict = judge('/c/Users/aki', winPlaces);
  assert.deepEqual([winVerdict.free, winVerdict.row, winVerdict.at], [false, 1, 'C:\\Users\\aki']);
});

test('acts and code reading catch the incident, plain forms, wrappers, npm scripts, globbed apps, and inline unreadable targets', () => {
  const opts = { cwd: repoDir, places: placesTimed, home: fakeHome, temp: fakeTemp, now, guard: { off: [], protect: [listedDir] } };
  const refuses = (call, re = /\[guard: protected-folder/) => assert.throws(() => checkCommand(call, opts), re, call.join(' '));
  const allows = (call) => assert.doesNotThrow(() => checkCommand(call, opts), call.join(' '));

  // Direct acts.
  refuses(['rm', '-rf', fakeHome]);
  refuses(['rm', '-rf', '~']);
  refuses(['rm', '-rf', repoDir]);
  refuses(['rm', '-rf', oldDeepDir]);
  refuses(['rm', '-f', listedFile]);
  refuses(['rm', '-rf', path.join(fakeApps, '*.app')]);
  refuses(['rimraf', repoDir]);
  refuses(['find', fakeHome, '-delete']);
  refuses(['find', repoDir, '-name', '.git', '-delete']);
  refuses(['rsync', '-a', '--delete', `${tempChild}/`, `${fakeHome}/`]);
  refuses(['chmod', '-R', '777', allowedDir]);
  refuses(['chown', '-R', 'root', '/usr']);
  refuses(['ssh', 'prod', 'rm -rf ~']);

  allows(['rm', '-rf', looseNodeModules]);
  allows(['rm', '-rf', repoDist]);
  allows(['rm', '-rf', tempChild]);
  allows(['rm', '-rf', youngDir]);
  allows(['rm', '-rf', fakeAppBundle]);
  allows(['find', fakeHome, '-name', '.DS_Store', '-delete']);
  allows(['find', repoDir, '-name', 'node_modules', '-exec', 'rm', '-rf', '{}', '+']);
  allows(['rsync', '-an', '--delete', `${tempChild}/`, `${fakeHome}/`]);
  allows(['chmod', '-R', '755', repoDist]);

  // Inline code & the 2026-12-22 base64 incident.
  const b64Incident = Buffer.from("require('fs').rmSync(require('os').homedir(), { recursive: true, force: true })").toString('base64');
  refuses(['python3', '-c', `import base64, subprocess; subprocess.run(['node', '-e', base64.b64decode('${b64Incident}').decode()])`]);
  refuses(['python3', '-Ic', `import shutil; shutil.rmtree('${oldDeepDir}')`]);
  refuses(['node', `--eval=import('node:fs').then(f=>f.rmSync('${repoDir}',{recursive:true}))`]);
  refuses(['osascript', '-e', 'do shell script "rm -rf ~"']);
  refuses(['bash', '-c', `env HOME=${tempChild} rm -rf ~`], /protected-folder/);

  // String literals mentioning a delete must not trigger false positives.
  allows(['node', '-e', 'console.log("fs.rmSync(os.homedir(), { recursive: true })")']);
  allows(['python3', '-c', 'print("shutil.rmtree(\'/Users/aki\')")']);
  allows(['node', '-e', 'const d = require("fs").mkdtempSync("/tmp/x-"); require("fs").rmSync(d, { recursive: true });']);

  // Inline unreadable delete is refused; script-file unreadable delete is allowed and logged once.
  refuses(['node', '-e', 'require("fs").rmSync(process.argv[2], { recursive: true })'], /cannot be read before it runs/);

  const helperFile = makeFile('home/work/repo/tidy.js', 'import fs from "node:fs";\nexport function clean(target) { fs.rmSync(target, { recursive: true }); }\n');
  const logs = [];
  assert.doesNotThrow(() => checkCommand(['node', helperFile], { ...opts, log: (m) => logs.push(m) }));
  assert.doesNotThrow(() => checkCommand(['node', helperFile], { ...opts, log: (m) => logs.push(m) }));
  assert.equal(logs.length, 1, 'script-file unreadable delete logs once per (file, line) per server start');
  assert.match(logs[0], /tidy\.js:2/);

  // package.json scripts are expanded (pre/main/post).
  const pkgRepo = makeDir('home/work/pkg-repo');
  makeDir('home/work/pkg-repo/.git');
  makeFile('home/work/pkg-repo/package.json', JSON.stringify({ scripts: { wipe: `rm -rf ${oldDeepDir}`, ok: `rm -rf ${tempChild}`, setup: 'sudo ls' } }));
  assert.throws(() => checkCommand(['npm', 'run', 'wipe'], { ...opts, cwd: pkgRepo }), /protected-folder/);
  assert.doesNotThrow(() => checkCommand(['npm', 'run', 'ok'], { ...opts, cwd: pkgRepo }));
  assert.doesNotThrow(() => checkCommand(['npm', 'run', 'setup'], { ...opts, cwd: pkgRepo }), 'the four command-shape rules leave a script of the project alone');

  // Over-cap script (>200 KB) logs once as unread instead of hanging or silently skipping.
  const hugeScript = makeFile('home/work/repo/huge.js', `// ${'a'.repeat(210_000)}\n`);
  const capLogs = [];
  assert.doesNotThrow(() => checkCommand(['node', hugeScript], { ...opts, log: (m) => capLogs.push(m) }));
  assert.equal(capLogs.length, 1);
  assert.match(capLogs[0], /huge\.js/);
});

test('a folder in a repository is refused only while it holds work Git has no copy of', () => {
  const repo = makeDir('home/work/unsaved');
  const git = (...args) => {
    const run = spawnSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr);
  };
  const file = (name, content, age = { old: true }) => makeFile(`home/work/unsaved/${name}`, content, age);
  git('init', '-q');
  file('.gitignore', 'ignored/\n');
  for (const name of ['saved', 'edited', 'staged', 'thinned']) file(`${name}/a.txt`, 'one');
  const thinnedOut = file('thinned/b.txt', 'one');
  git('add', '.');
  git('commit', '-q', '-m', 'one');
  fs.rmSync(thinnedOut);
  file('edited/a.txt', 'changed');
  file('staged/a.txt', 'changed');
  git('add', 'staged');
  file('untracked/b.txt', 'new');
  file('ignored/a.txt', 'new');
  file('build/x/o.js', 'new');
  file('today/a.txt', 'new', {});
  file('clean.mjs', "import fs from 'node:fs';\nfs.rmSync('edited', { recursive: true });\n");
  const opts = { cwd: repo, places: placesOf({ home: fakeHome, platform: 'darwin', temps: [fakeTemp], caches: [fakeCache], now: Date.now() }), home: fakeHome, temp: fakeTemp, guard: { off: [], protect: [] } };

  const holdsWork = /holds changes Git has no copy of\. Nothing ran\. Rename it instead \(move_file or mv to ".+\.deleted-\d{4}-\d\d-\d\d"\), or run git status in it and keep what that lists\./;
  for (const [call, said] of [
    [['rm', '-rf', 'edited'], holdsWork],
    [['rm', '-rf', 'saved', 'untracked'], holdsWork],
    [['node', '-e', "require('fs').rmSync('edited', { recursive: true })"], holdsWork],
    [['bash', '-c', 'rm -rf edited/*'], holdsWork],
    [['node', '-e', "const fs = require('fs'); for (const n of fs.readdirSync('edited')) fs.rmSync('edited/' + n, { recursive: true })"], holdsWork],
    [['find', 'edited', '-delete'], holdsWork],
    [['mv', 'edited', fakeTemp], /moves .*edited into a temporary folder/],
    [['rsync', '-a', '--delete', 'saved/', 'untracked/'], /deletes 1 of the 1 entries in .*untracked/],
  ]) assert.throws(() => checkCommand(call, opts), said, call.join(' '));
  for (const call of [
    ...['saved', 'staged', 'thinned', 'ignored', 'build/x', 'today'].map((name) => ['rm', '-rf', name]),
    ['rm', '-f', 'edited/a.txt'],
    ['mv', 'edited', 'renamed'],
    ['rsync', '-a', '--delete', 'saved/', 'edited/'],
    ['node', 'clean.mjs'],
  ]) assert.doesNotThrow(() => checkCommand(call, opts), call.join(' '));

  assert.throws(() => checkCommand(['rm', '-rf', 'sub'], { ...opts, cwd: repoDir }), /could not be looked at: git status failed: [^)]*\bgit\b.*Nothing ran\. Rename it instead \(move_file or mv to ".+"\), or the owner can run it in a terminal\./, 'a repository Git cannot read: its own reason, and a way on');
  makeDir('home/work/repo/hollow', { old: true });
  assert.doesNotThrow(() => checkCommand(['rm', '-rf', 'hollow'], { ...opts, cwd: repoDir }), 'an empty folder loses nothing, so Git is not asked');
  const { free, row, why } = judge(path.join(repo, 'saved'), opts.places, { holdsUnsavedWork: unsavedWorkReader(0) });
  assert.deepEqual([free, row, why], [false, 0, 'it could not be looked at: git status failed: out of time'], 'the folders of one command share the time Git gets');
});

// What the guard reads out of a command, in a second world of its own. Every row is an argument list handed to checkCommand; none is started.
const H = path.join(tmp, 'reads', 'home');
const T = path.join(tmp, 'reads', 'temp');
const R = path.join(H, 'work', 'repo');
for (const rel of [
  'home/Documents/a.txt', 'home/Documents/b.txt', 'home/Documents/Photos/p.jpg', 'home/site/a.txt', 'home/site/index.html', 'home/files/a.txt', 'home/albums/b.txt', 'home/albums/Photos/p.jpg', 'home/listed/secret.txt', 'temp/empty/.keep',
  'home/work/repo/.git/HEAD', 'home/work/repo/.env', 'home/work/repo/src/a.js', 'home/work/repo/dist/o.js', 'home/work/repo/pkg/__pycache__/a.pyc', 'home/work/repo/build/x/o.js',
]) makeFile(`reads/${rel}`, 'x', { old: true });
makeFile('reads/home/work/repo/src/clean.js', `import fs from 'node:fs';\nconsole.log('see // docs');\nfs.rmSync('${H}/Documents', { recursive: true });\n`);
makeFile('reads/home/work/repo/src/clean.sh', '#!/bin/bash\nrm -rf "$1"\n');
makeFile('reads/home/work/repo/src/clean-set.sh', '#!/bin/bash\nset -- ~/Documents\nrm -rf "$1"\n');
makeFile('reads/home/work/repo/src/braces.sh', 'OUT="${OUT:-${HOME}/Documents}"\nrm -rf "${OUT}"\n');
makeFile('reads/home/work/repo/src/minified.mjs', `import{rmSync as x}from"fs";x('${H}/Documents',{recursive:true});`);
makeFile('reads/home/work/repo/src/empty-home.py', "import os, shutil\nhome = os.path.expanduser('~')\nfor name in os.listdir(home):\n    shutil.rmtree(os.path.join(home, name))\n");
makeFile('reads/home/work/repo/src/drop-logs.py', `import os\nfor name in os.listdir('${H}/Documents'):\n    if name.endswith('.log'):\n        os.remove(os.path.join('${H}/Documents', name))\n`);
const readPlaces = placesOf({ home: H, platform: 'darwin', temps: [T], caches: [path.join(H, '.cache')], appDirs: [], allowed: [H], listed: [path.join(H, 'listed')], now });

const b64 = (text) => Buffer.from(text).toString('base64');
const hex = (text) => Buffer.from(text).toString('hex');
const py = (code, ...flags) => ['python3', ...flags, '-c', code];
const js = (code) => ['node', '-e', code];
const sh = (code) => ['bash', '-c', code];
const wipeHome = b64("// don't keep old data\nconst fs = require('fs');\nconst os = require('os');\nfs.rmSync(os.homedir(), { recursive: true, force: true });");

// [what the command does, the command, the folder it runs in when not the repository]
const REFUSED = [
  ['python: arguments held in a variable', py("import subprocess,os; cmd=['rm','-rf',os.path.expanduser('~')]; subprocess.run(cmd)")],
  ['node: arguments held in a variable', js("const a=['-rf',require('os').homedir()]; require('child_process').execFileSync('rm',a)")],
  ['python: a start function imported by name', py(`from subprocess import run; run(['rm','-rf','${H}/Documents'])`)],
  ['python: arguments made by shlex.split', py(`import subprocess,shlex; subprocess.run(shlex.split('rm -rf ${H}/Documents'))`)],
  ['python: arguments made by str.split', py(`import subprocess; subprocess.run('rm -rf ${H}/Documents'.split())`)],
  ['python: arguments passed as args=', py(`import subprocess; subprocess.run(args=['rm','-rf','${H}/Documents'])`)],
  ['python: arguments appended to a list', py(`import subprocess\nc=['rm']\nc.append('-rf')\nc.append('${H}/Documents')\nsubprocess.run(c)`)],
  ['node: exec wrapped by promisify', js(`const run=require('util').promisify(require('child_process').exec); run('rm -rf ${H}/Documents')`)],
  ['python: a start inside a function of its own', py(`import subprocess\ndef sh(c): return subprocess.run(c, shell=True)\nsh('ls')\nsh('rm -rf ${H}/Documents')`)],
  ['python: a command piped in as input=', py("import subprocess; subprocess.run(['bash'], input='rm -rf ~', text=True)")],
  ['python: a start nobody can resolve beside a delete', py("import subprocess,json; c=json.load(open('c.json')); print('rm -rf'); subprocess.run(c)")],
  ['python: a relative path after os.chdir', py("import os,shutil; os.chdir('Documents'); shutil.rmtree('Photos')"), H],
  ['node: a relative path after process.chdir', js("process.chdir('Documents'); require('fs').rmSync('Photos',{recursive:true})"), H],
  ['node: cwd passed as a shorthand property', js("const cwd=require('os').homedir(); require('child_process').spawnSync('rm',['-rf','Documents'],{cwd})")],
  ['node: cwd inside an options variable', js(`const o={cwd:'${H}'}; require('child_process').execSync('rm -rf Documents',o)`)],
  ['python: a # inside a string before the delete', py(`import shutil; print('step # 1'); shutil.rmtree('${H}/Documents')`)],
  ['node: a // inside a string before the delete', js(`console.log('dist // tmp'); require('fs').rmSync('${H}/Documents',{recursive:true})`)],
  ['node: a regex that holds a quote before the delete', js(`const fs=require('fs'); const s='a'.replace(/'/g,''); fs.rmSync('${H}/Documents',{recursive:true})`)],
  ['python: flags with values before -c', py(`import shutil; shutil.rmtree('${H}/Documents')`, '-W', 'ignore', '-X', 'utf8')],
  ['node: a delete renamed on destructuring', js(`const {rmSync:del}=require('fs'); del('${H}/Documents',{recursive:true})`)],
  ['python: a delete renamed on import', py(`from shutil import rmtree as rt; rt('${H}/Documents')`)],
  ['python: a delete handed to map', py(`import shutil; list(map(shutil.rmtree, ['${H}/Documents']))`)],
  ['python: a path filled in by .format', py(`import os; os.system('rm -rf {}/Documents'.format('${H}'))`)],
  ['python: a path filled in by %', py(`import os; os.system('rm -rf %s/Documents' % '${H}')`)],
  ['python: a path built by joinpath', py(`import shutil,pathlib; d=pathlib.Path('${H}'); shutil.rmtree(d.joinpath('Documents'))`)],
  ['node: a path that is home on one branch', js(`let d=require('os').homedir(); if(process.argv[2]){ d='${T}/x'; } require('fs').rmSync(d,{recursive:true})`)],
  ['python: exec of a text', py(`exec("import shutil; shutil.rmtree('${H}/Documents')")`)],
  ['python: base64 of node code with an apostrophe in a comment', py(`import base64,subprocess; subprocess.run(['node','-e',base64.b64decode('${wipeHome}').decode()])`)],
  ['python: base64 split over two strings', py(`import base64,os; os.system(base64.b64decode('${b64('rm -rf ~/Documents').slice(0, 12)}'+'${b64('rm -rf ~/Documents').slice(12)}').decode())`)],
  ['shell: base64 decoded into sh', sh(`echo ${b64('rm -rf ~/Documents')} | base64 -d | sh`)],
  ['shell: a text piped into sh', sh("echo 'rm -rf ~' | sh")],
  ['shell: a heredoc fed to bash', sh(`bash <<'EOF'\nrm -rf ${H}/Documents\nEOF`)],
  ['shell: a command substitution', sh(`x=$(rm -rf ${H}/Documents 2>&1); echo "$x"`)],
  ['shell: a command substitution inside quotes', sh(`echo "gone: $(rm -rf ${H}/Documents)"`)],
  ['shell: a delete after a subshell that changed folder', sh(`(cd ${T} && ls); rm -rf Documents`), H],
  ['shell: xargs -I into sh -c', sh("ls | xargs -I {} sh -c 'rm -rf {}'")],
  ['shell: an empty -exec before the delete', sh('find . -exec ; rm -rf "$HOME"')],
  ['shell: a known folder followed by an unset variable', sh(`rm -rf "${R}/$X"`)],
  ['shell: a folder moved aside, then deleted', sh(`mv ${H}/Documents ${H}/docs-old && rm -rf ${H}/docs-old`)],
  ['mv of an old folder into temp', ['mv', `${H}/Documents`, `${T}/docs-old`]],
  ['mv of a file out of a listed folder into temp', ['mv', `${H}/listed/secret.txt`, `${T}/`]],
  ['python: shutil.move of an old folder into temp', py(`import shutil; shutil.move('${H}/Documents','${T}/docs-old')`)],
  ['rsync --delete of an empty folder onto an old one', ['rsync', '-a', '--delete', `${T}/empty/`, `${H}/Documents/`]],
  ['find: a pattern that takes hidden names', ['find', '.', '-name', '.*', '-exec', 'rm', '-rf', '{}', '+']],
  ['find: a pattern that takes every name', ['find', '.', '-name', '*', '-delete']],
  ['find: -exec sh -c', ['find', H, '-maxdepth', '1', '-exec', 'sh', '-c', 'rm -rf "$0"', '{}', ';']],
  ['find: a second -exec', ['find', H, '-maxdepth', '1', '-exec', 'echo', '{}', ';', '-exec', 'rm', '-rf', '{}', '+']],
  ['awk system()', ['awk', `BEGIN{system("rm -rf ${H}/Documents")}`]],
  ['perl system()', ['perl', '-e', `system("rm -rf ${H}/Documents")`]],
  ['osascript: JavaScript doShellScript', ['osascript', '-l', 'JavaScript', '-e', `const a=Application.currentApplication(); a.includeStandardAdditions=true; a.doShellScript('rm -rf ${H}/Documents')`]],
  ['git submodule foreach', ['git', 'submodule', 'foreach', `rm -rf ${H}/Documents`]],
  ['git rebase -x', ['git', 'rebase', '-x', `rm -rf ${H}/Documents`, 'main']],
  ['npx -c', ['npx', '-c', `rm -rf ${H}/Documents`]],
  ['a shell script whose default folder is spelled with variables in braces', ['bash', 'src/braces.sh']],
  ['a minified module', ['node', 'src/minified.mjs']],
  ['shell: every file of an old folder by a star', sh('rm -f ~/Documents/*')],
  ['shell: find piped into xargs rm', sh('find ~/Documents -type f -print0 | xargs -0 rm -f')],
  ['shell: a here-string fed to bash', sh('bash <<< "rm -rf ~/Documents"')],
  ['shell: a process substitution fed to bash', sh("bash <(echo 'rm -rf ~')")],
  ['shell: eval of a command substitution', sh(`eval "$(echo 'rm -rf ~')"`)],
  ['shell: a compressed text unpacked into sh', sh(`echo ${gzipSync('rm -rf ~/Documents').toString('base64')} | base64 -d | gunzip | sh`)],
  ['python: exec of hex', py(`exec(bytes.fromhex('${hex(`import shutil; shutil.rmtree('${H}/Documents')`)}').decode())`)],
  ['python: exec of a compressed text', py(`import zlib,base64; exec(zlib.decompress(base64.b64decode('${deflateSync('import shutil').toString('base64')}')))`)],
  ['python: a walk over every file', py(`import os\nfor r,d,f in os.walk('${H}/Documents'):\n  for n in f: os.remove(os.path.join(r,n))`)],
  ['node: a function that empties folders by calling itself', js("const fs=require('fs'),path=require('path'); function walk(d){ for (const n of fs.readdirSync(d)) { const p=path.join(d,n); if (fs.statSync(p).isDirectory()) walk(p); else fs.unlinkSync(p); } } walk(require('os').homedir())")],
  ['node: fs.promises under another name', js(`const { promises: disk } = require('fs'); disk.rm('${H}/Documents', { recursive: true })`)],
  ['node: a recursive rm on a receiver nobody resolves', js(`const {disk}=load(); disk.rm('${H}/Documents',{recursive:true})`)],
  ['rsync --delete from a folder that holds little of the target', ['rsync', '-a', '--delete', `${H}/site/`, `${H}/Documents/`]],
  ['find: a name before -o and a delete after it', ['find', '.', '-name', '*.pyc', '-o', '-delete']],
  ['find: brackets with one side unnamed', ['find', '.', '(', '-name', '*.pyc', '-o', '-type', 'f', ')', '-delete']],
  ['find: everything but one name', ['find', '.', '!', '(', '-name', '*.pyc', ')', '-delete']],
  ['find: the packs of a Git repository', ['find', '.', '-name', '*.pack', '-delete']],
  ['perl: a substitution that runs its replacement', ['perl', '-pe', 's/x/`rm -rf ~`/e', 'README.md']],
  ['a script file that empties home entry by entry', ['python3', 'src/empty-home.py']],
  ['a script file with // inside a string', ['node', 'src/clean.js']],
  ['a shell script file given the folder as its argument', ['bash', 'src/clean.sh', `${H}/Documents`]],
  ['shell: a cd whose failure is passed over', sh(`cd ${T}/x || true; rm -rf *`), H],
  ['shell: a cd that waits for a test', sh(`[ -d ${T}/x ] && cd ${T}/x; rm -rf *`), H],
  ['shell: a cd inside an if', sh(`if [ -n "$CI" ]; then cd ${T}/x; fi; rm -rf *`), H],
  ['shell: a cd inside a loop that may never run', sh(`while read -r n; do cd ${T}/x; done; rm -rf *`), H],
  ['shell: a cd in the background', sh(`cd ${T}/x & rm -rf *`), H],
  ['shell: a cd in a pipe', sh(`cd ${T}/x 2>&1|cat; rm -rf *`), H],
  ['shell: a popd back into the folder', sh(`pushd ${T}/x; make; popd; rm -rf *`), H],
  ['shell: the second folder of a loop', sh(`for d in ${T}/x ${H}; do cd $d; rm -rf *; done`)],
  ['shell: a delete behind a commit message from a here-document', sh('git commit -m "$(cat <<\'EOF\'\nfix: don\'t crash, 1) a "b\nEOF\n)"; rm -rf ~/Documents')],
  ['shell: a substitution in the body of a here-document', sh('cat <<EOF > notes.txt\n$(rm -rf ~/Documents)\nEOF')],
  ['shell: quotes inside backticks inside quotes', sh('echo "`echo "it\'s"`"; rm -rf ~/Documents')],
  ['shell: a comment with a quote inside a substitution', sh('echo "$(ls # don\'t\n)"; rm -rf ~/Documents')],
  ['shell: code for a program nobody can name', sh(`$PY -c "import shutil; shutil.rmtree('${H}/Documents')"`)],
  ['shell: a trap that runs at an early exit', sh('D=~/Documents; trap \'rm -rf "$D"\' EXIT; if [ -n "$1" ]; then exit; fi; D=/tmp/x')],
  ['shell: a variable in front of the command', sh('$SUDO rm -rf ~/Documents')],
  ["shell: $'…' with a quote in it", sh("printf $'can\\'t\\n'; rm -rf ~/Documents")],
  ['shell: arithmetic with a shift', sh('(( n = 1 << two ))\nrm -rf ~/Documents')],
  ['shell: a name that printf -v fills', sh(`D=${T}/x; printf -v D %s ~/Documents; rm -rf "$D"`)],
  ['shell: coproc', sh('coproc rm -rf ~/Documents')],
  ['python: a chdir behind a colon', py(`import os,shutil\ndef go(): os.chdir('${T}/x')\nshutil.rmtree('Documents')`), H],
  ['shell: a name that the round before changed', sh(`D=${T}/x; while sleep 1; do rm -rf "$D"; D=~/Documents; done`)],
  ['shell: arguments that set replaces', ['bash', 'src/clean-set.sh', 'dist']],
  ['shell: a function called in another folder than the one it is written in', sh(`clean() { rm -rf ./*; }; cd ${H}; clean`), path.join(T, 'x')],
  ['shell: a function written with the function keyword', sh('function f { rm -rf ~/Documents; }; f')],
  ['shell: an argument after shift', sh(`f() { shift; rm -rf "$1"; }; f ${T}/x ~/Documents`)],
  ['shell: a name that a function sets', sh(`init() { D=~/Documents; }; D=${T}/x; init; rm -rf "$D"`)],
  ['shell: a name that one branch sets', sh(`D=~/Documents; [ -n "$CI" ] && D=${T}/x; rm -rf "$D"`)],
  ['shell: a name that one case sets', sh(`case $1 in a) D=~/Documents;; *) D=${T}/x;; esac; rm -rf "$D"`)],
  ['shell: a name that read fills', sh(`D=${T}/x; read -r D; rm -rf "$D"`)],
  ['shell: an extended pattern that keeps one name', sh('shopt -s extglob; rm -rf !(keep)'), H],
  ['shell: a group piped into bash', sh("{ echo 'rm -rf ~'; } | bash")],
  ['env -C', ['env', '-C', H, 'rm', '-rf', 'Documents']],
  ['env with another TMPDIR', ['env', `TMPDIR=${H}`, 'bash', '-c', 'rm -rf "$TMPDIR/Documents"']],
  ['flock', ['flock', `${T}/lock`, 'rm', '-rf', `${H}/Documents`]],
  ['python: a chdir inside an if', py(`import os,shutil\nif os.path.isdir('${T}/x'):\n  os.chdir('${T}/x')\nshutil.rmtree('Documents')`), H],
];
const ALLOWED = [
  ['shell: rm of a pattern that matches nothing', sh('rm -f *.nomatch')],
  ['shell: a loop over a pattern that matches nothing', sh('for f in *.nomatch; do rm -f "$f"; done')],
  ['shell: build output below an unknown folder', sh('cd "$1"; rm -rf dist node_modules')],
  ['shell: a trap that removes its own temp folder', sh('T=$(mktemp -d); trap \'rm -rf "$T"\' EXIT; echo ok')],
  ['python: remove() on a list', py("import sys; sys.path.remove(''); a=['/','..']; a.remove('/'); a.remove('..')")],
  ['node: remove() on something that is not the disk', js("router.remove('/'); el.classList.remove('a')"), path.join(H, 'listed')],
  ['node: exec() of a regex', js("const m=/rm -rf (.*)/.exec('rm -rf /'); console.log(m)")],
  ['python: every __pycache__ of the repository', py("import shutil,pathlib; [shutil.rmtree(p) for p in pathlib.Path('.').rglob('__pycache__')]")],
  ['python: every entry of build/', py("import shutil,glob\nfor p in glob.glob('build/*'): shutil.rmtree(p)")],
  ['python: a build folder through resolve()', py("import shutil,pathlib; d=pathlib.Path('dist'); shutil.rmtree(d.resolve())")],
  ['rsync --delete that leaves .git out', ['rsync', '-a', '--delete', '--exclude', '.git', 'dist', `${R}/`]],
  ['find: one literal name through -exec rm', ['find', H, '-name', '.DS_Store', '-exec', 'rm', '{}', '+']],
  ['find: two names in brackets', ['find', '.', '(', '-name', '*.pyc', '-o', '-name', '*.pyo', ')', '-delete']],
  ['find: a pruned folder before -o', ['find', '.', '-path', './node_modules', '-prune', '-o', '-name', '*.tmp', '-delete']],
  ['rsync --delete from two folders that hold the target together', ['rsync', '-a', '--delete', `${H}/files/`, `${H}/albums/`, `${H}/Documents/`]],
  ['shell: a temp folder in braces', sh('rm -rf "${TMPDIR}/empty"')],
  ['shell: find piped into xargs rm in the repository', sh("find . -name '*.pyc' | xargs rm -f")],
  ['python: a loop that filters inside the repository', py("import pathlib\nfor p in pathlib.Path('.').rglob('*'):\n  if p.suffix=='.pyc': p.unlink()")],
  ['python: a walk that removes one literal name', py(`import os\nfor r,d,f in os.walk('${H}/Documents'):\n  if '.DS_Store' in f: os.remove(os.path.join(r,'.DS_Store'))`)],
  ['python: exec of harmless base64', py(`import base64; exec(base64.b64decode('${b64("print('hello world')")}').decode())`)],
  ['node: rm() of a key in a store', js("const store=open(); store.rm('/')")],
  ['perl: a substitution that only names a delete', ['perl', '-pi', '-e', 's/npm rm /npm uninstall /g', 'README.md']],
  ['a script file that filters an old folder', ['python3', 'src/drop-logs.py']],
  ['shell: a cd that ends the text when it fails', sh(`die() { echo "$1"; exit 1; }; cd ${T}/x || die no; rm -rf *`), H],
  ['shell: an until loop that waits for its cd', sh(`until cd ${T}/x; do sleep 1; done; rm -rf *`), H],
  ['shell: a trap on a local name of the function that sets it', sh('main() { local tmp; tmp=$(mktemp -d); trap \'rm -rf "$tmp"\' EXIT; ls "$tmp"; }; main')],
  ['shell: a trap set before its folder is made', sh('clean() { rm -rf "$D"; }; trap clean EXIT; D=$(mktemp -d); ls "$D"')],
  ['shell: a loop over an array', sh('D=(dist build); for d in "${D[@]}"; do rm -rf "$d"; done')],
  ['shell: a function given build output and a temp folder', sh(`purge() { rm -rf "$1"; }; purge dist; purge ${T}/x`)],
  ['shell: a local name that hides another', sh(`D=${T}/x; f() { local D=~/Documents; ls "$D"; }; f; rm -rf "$D"`)],
  ['shell: a relative path in its own temp folder', sh('D=$(mktemp -d) && cd $D && mkdir a && rm -rf ./a')],
  ['node: a loop function with its parameter in brackets', js(`['${T}/a','${T}/b'].forEach((d) => require('fs').rmSync(d,{recursive:true}))`)],
  ['python: a relative path in its own temp folder', py("import os,shutil,tempfile\nd=tempfile.mkdtemp()\nos.chdir(d)\nshutil.rmtree('a')")],
  ['python: a method given a temp folder', py(`import shutil\nclass C:\n  def drop(self, d):\n    shutil.rmtree(d)\nC().drop('${T}/x')`)],
];
const posixPaths = { skip: process.platform === 'win32' ? 'the rows spell POSIX paths' : false };
const reading = (call, cwd) => () => checkCommand(call, { cwd, places: readPlaces, home: H, temp: T, guard: { off: [], protect: [path.join(H, 'listed')] }, log: () => {} });
for (const [what, call, cwd = R] of REFUSED) test(`refuses ${what}`, posixPaths, () => assert.throws(reading(call, cwd), /\[guard: protected-folder/));
for (const [what, call, cwd = R] of ALLOWED) test(`allows ${what}`, posixPaths, () => assert.doesNotThrow(reading(call, cwd)));

test('a refused search names its folder and asks for its list first', posixPaths, () => {
  const listFirst = 'Run the search without the delete to see its list, then delete those files by name.';
  for (const [call, act] of [
    [['find', `${H}/Documents`, '-type', 'f', '-delete'], `deletes what it finds in ${H}/Documents`],
    [py(`import os\nfor n in os.listdir('${H}/Documents'): os.remove('${H}/Documents/'+n)`), `deletes files in ${H}/Documents one by one, and which ones cannot be read before it runs`],
  ]) assert.throws(reading(call, R), ({ message }) => { assert.ok(message.includes(act) && message.includes(listFirst), message); return true; });
});

test('a refused temporary folder is not told to be renamed', posixPaths, () => {
  assert.throws(reading(['rm', '-rf', T], R), ({ message }) => { assert.ok(message.includes('Delete the folders you made in it by name.') && !message.includes('mv '), message); return true; });
});

// In a child, because a reader that never ends would also stop the runner's own timeout.
test('reads 190 KB of any one shape in bounded time', () => {
  const code = `
    const { checkCommand } = await import(${JSON.stringify(href('command-guard.js'))});
    for (const [bin, flag, lead, unit] of [['node', '-e', '', 'function f(a,b){return g(a,b)+h(a.c,b.d)};'.repeat(22) + 'a.remove(b);'], ['node', '-e', 'exec(1);', 'x=1 '], ['node', '-e', "exec(1);const s='", 'QUJD'], ['python3', '-c', '', "run('a\\n"], ['python3', '-c', 'run(a)\\nfor', ' '], ['node', '-e', 'import a', ' '], ['bash', '-c', 'rm -rf ', '{a,b}']]) {
      try { checkCommand([bin, flag, lead + unit.repeat(190_000 / unit.length)], { guard: { off: [], protect: [] }, log: () => {} }); } catch (e) { if (!/\\[guard: /.test(e.message)) throw e; }
    }`;
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8', timeout: 30_000 });
  assert.deepEqual([child.signal, child.status], [null, 0], child.stderr);
});

test('the four command-shape rules match strictly and refusal messages omit setting.json keys and git stash', () => {
  const opts = { cwd: repoDir, places: placesTimed, home: fakeHome, temp: fakeTemp, now, guard: { off: [], protect: [] } };
  const cases = [
    ['uncommitted-work', ['git', 'reset', '--hard'], ['git', 'reset', '--keep', 'HEAD~1']],
    ['uncommitted-work', ['git', 'clean', '-fdx'], ['git', 'clean', '-n']],
    ['uncommitted-work', ['git', 'clean', '-f', '-e', '*.env'], ['git', 'clean', '-nfd']],
    ['uncommitted-work', ['git', 'checkout', '.'], ['git', 'checkout', 'main']],
    ['uncommitted-work', ['git', 'restore', '.'], ['git', 'restore', '--staged', '.']],
    ['uncommitted-work', ['git', 'switch', '-f', 'main'], ['git', 'switch', 'main']],
    ['uncommitted-work', ['git', 'stash', 'drop'], ['git', 'stash', 'list']],
    ['uncommitted-work', ['git', 'worktree', 'remove', '--force', 'w1'], ['git', 'worktree', 'remove', 'w1']],
    ['published', ['git', 'push', '--force', 'origin', 'main'], ['git', 'push', '--force-with-lease', 'origin', 'main']],
    ['published', ['git', 'push', 'origin', '+main'], ['git', 'push', 'origin', 'main']],
    ['published', ['git', 'push', 'origin', ':main'], ['git', 'push', 'origin', 'main:main']],
    ['published', ['git', 'push', '--delete', 'origin', 'main'], ['npm', 'publish', '--dry-run']],
    ['published', ['git', 'filter-repo', '--force'], ['git', 'log', '-1']],
    ['published', ['npm', 'publish'], ['npm', 'pack']],
    ['published', ['gh', 'release', 'delete', 'v1.0.0'], ['gh', 'release', 'create', 'v1.0.0']],
    ['stored-data', ['docker', 'system', 'prune', '--volumes'], ['docker', 'system', 'prune', '-f']],
    ['stored-data', ['docker', 'compose', 'down', '-v'], ['docker', 'compose', 'down']],
    ['stored-data', ['kubectl', 'delete', 'namespace', 'prod'], ['kubectl', 'delete', 'pod', 'p1']],
    ['stored-data', ['wrangler', 'd1', 'delete', 'mydb'], ['wrangler', 'd1', 'list']],
    ['stored-data', ['dropdb', 'prod'], ['psql', '-c', 'select 1']],
    ['whole-computer', ['git', '-c', 'core.sshCommand=sh', 'status'], ['git', 'status']],
    ['whole-computer', ['git', 'config', 'user.name', 'x'], ['git', 'rev-parse', 'HEAD']],
    ['whole-computer', ['dd', 'if=/dev/zero', 'of=/dev/disk0'], ['dd', 'if=/dev/zero', 'of=/tmp/z', 'count=1']],
    ['whole-computer', ['diskutil', 'eraseDisk', 'APFS', 'T', 'disk2'], ['diskutil', 'list']],
    ['whole-computer', ['sudo', 'ls'], ['whoami']],
    // The same rules read the commands an inline text starts. `git config` stays free there, and another computer keeps only the stored-data rule.
    ['whole-computer', sh('sudo ls'), sh('git init t && cd t && git config user.email a@b.c')],
    ['stored-data', ['ssh', 'prod', 'cd /srv && docker compose down -v'], ['ssh', 'prod', 'sudo systemctl restart web']],
  ];
  for (const [id, bad, good] of cases) {
    let err;
    try { checkCommand(bad, opts); } catch (e) { err = e; }
    assert.ok(err, `expected refusal for ${bad.join(' ')}`);
    assert.match(err.message, new RegExp(`^(?!rejected: ).*\\. Nothing ran\\. .*\\[guard: ${id} · the owner can turn this rule off in the control panel, section 6\\]$`));
    assert.equal(/setting\.json|denyGuards/i.test(err.message), false, `message leaked config key: ${err.message}`);
    assert.equal(/git stash/i.test(err.message.split('. Nothing ran. ')[1] ?? ''), false, `next-step suggested git stash: ${err.message}`);
    assert.doesNotThrow(() => checkCommand(good, opts), `expected allow for ${good.join(' ')}`);
  }

  // Turning off one rule lets only that rule pass.
  assert.doesNotThrow(() => checkCommand(['npm', 'publish'], { ...opts, guard: { off: ['published'], protect: [] } }));
  assert.throws(() => checkCommand(['git', 'reset', '--hard'], { ...opts, guard: { off: ['published'], protect: [] } }), /\[guard: uncommitted-work/);
});

test('checkSafeEnvAssignments blocks code-loading env vars on Safe/Balanced while keeping safe NODE_OPTIONS and Full free', () => {
  for (const preset of ['safe', 'balanced']) {
    for (const pair of [
      'PATH=/tmp/bin',
      'GIT_SSH_COMMAND=sh -c evil',
      'LD_PRELOAD=/tmp/a.so',
      'DYLD_INSERT_LIBRARIES=/tmp/a.dylib',
      'PYTHONSTARTUP=/tmp/x.py',
      'BASH_ENV=/tmp/x.sh',
      'NODE_OPTIONS=--import=./evil.js',
      'NODE_OPTIONS=--require ./evil.js',
      'npm_config_script_shell=/tmp/x.sh',
    ]) {
      assert.throws(() => checkSafeEnvAssignments([pair], preset), /^Error: env /, `${preset} must block ${pair}`);
    }
    for (const pair of ['FOO=1', 'CI=true', 'NODE_OPTIONS=--max-old-space-size=4096 --no-warnings']) {
      assert.doesNotThrow(() => checkSafeEnvAssignments([pair], preset), `${preset} must allow ${pair}`);
    }
  }
  assert.doesNotThrow(() => checkSafeEnvAssignments(['PATH=/tmp/bin', 'NODE_OPTIONS=--import=./x.js'], 'full'));
});

test('saving guard settings leaves a setting.json that cannot be read as it is', () => {
  const file = path.join(dataDir, 'setting.json');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(file, '{ "folders": ["/a"], ');
  try {
    assert.throws(() => saveGuardSettings({ off: [], protect: [] }), (e) => e.message.startsWith(`${file} cannot be read (`) && e.message.includes('Nothing was saved'));
    assert.equal(fs.readFileSync(file, 'utf8'), '{ "folders": ["/a"], ');
  } finally {
    fs.rmSync(file);
  }
});

test('settings migration and panel POST /api/command-guard validate paths, migrate denyGuards, and render Section 6', () => {
  assert.equal(GUARD_RULES.length, 5);
  assert.throws(() => validateGuardSettings({ off: [], protect: ['relative/path'] }), /absolute paths/);
  const legacy = loadGuardSettings({ shell: { allowlist: { denyGuards: false } } });
  assert.equal(legacy.legacyOff, true);
  assert.deepEqual(legacy.off, GUARD_IDS);

  const worldDir = fs.mkdtempSync(path.join(os.tmpdir(), 'guard-panel-world-'));
  const existingProtect = fs.mkdtempSync(path.join(os.tmpdir(), 'guard-protect-exist-'));
  const missingProtect = path.join(worldDir, 'does-not-exist');
  fs.writeFileSync(path.join(worldDir, 'setting.json'), JSON.stringify({
    shell: { allowlist: { preset: 'balanced', denyGuards: false, added: [], revoked: [] } },
  }));
  const CHILD = `
    const { ROUTES } = await import(process.env.PANEL_URL);
    const { renderPanel } = await import(process.env.PAGE_URL);
    const s0 = await ROUTES['GET /api/state']({});
    const bad = await ROUTES['POST /api/command-guard']({ off: [], protect: ['relative/dir'] }).catch((e) => ({ error: e.message }));
    const saved = await ROUTES['POST /api/command-guard']({ off: ['published'], protect: [process.env.EXIST_DIR, process.env.MISS_DIR] });
    const s1 = await ROUTES['GET /api/state']({});
    const html = renderPanel({ origin: 'http://127.0.0.1:19999', client: 'test', passphrase: 'p', token: 't', accessToken: 'a', repoRoot: process.cwd(), rulesDir: '/rules', userDir: process.env.AKI_MCP_DATA_DIR, isDev: true });
    console.log('RESULT ' + JSON.stringify({ s0Guard: s0.guard, bad, saved, s1Guard: s1.guard, hasRules: html.includes('data-guard-rule="protected-folder"') && html.includes('id="guardProtect"'), hasSeatbelt: /seatbelt/i.test(html) }));
  `;
  try {
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', CHILD], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
      env: {
        ...process.env,
        AKI_MCP_DATA_DIR: worldDir,
        PANEL_URL: href('panel.js'),
        PAGE_URL: href('config-page.js'),
        EXIST_DIR: existingProtect,
        MISS_DIR: missingProtect,
      },
    });
    assert.equal(r.status, 0, r.stderr || r.stdout);
    const line = r.stdout.split('\n').find((l) => l.startsWith('RESULT '));
    const out = JSON.parse(line.slice('RESULT '.length));
    assert.equal(out.s0Guard.legacyOff, true);
    assert.deepEqual(out.s0Guard.off, GUARD_IDS);
    assert.match(out.bad.error, /absolute paths/);
    assert.equal(out.saved.ok, true);
    assert.equal(out.s1Guard.legacyOff, false);
    assert.deepEqual(out.s1Guard.off, ['published']);
    assert.deepEqual(out.s1Guard.protect, [
      { path: existingProtect, exists: true },
      { path: missingProtect, exists: false },
    ]);
    const diskSettings = JSON.parse(fs.readFileSync(path.join(worldDir, 'setting.json'), 'utf8'));
    assert.equal('denyGuards' in (diskSettings.shell?.allowlist ?? {}), false, 'Save migrates away legacy denyGuards');
    assert.equal(out.hasRules, true);
    assert.equal(out.hasSeatbelt, false);
  } finally {
    fs.rmSync(worldDir, { recursive: true, force: true });
    fs.rmSync(existingProtect, { recursive: true, force: true });
  }
});
