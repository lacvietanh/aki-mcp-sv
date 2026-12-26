#!/usr/bin/env node
// What the command guard and the test rules make of a command on Windows, on any computer: `node:path` is the Windows one during each call, the disk is invented, and the commands are only text.
import './setup.js';
import assert from 'node:assert/strict';
import hostPath from 'node:path';
import path from 'node:path/win32';
import test from 'node:test';

Object.defineProperty(process, 'platform', { value: 'win32' });

const { checkCommand, checkSafeEnvAssignments, validateGuardSettings } = await import('../scripts/command-guard.js');
const { placesOf } = await import('../scripts/protected-places.js');
const { commandMatchesRuns } = await import('../scripts/project-rules.js');
const { splitCommand } = await import('../scripts/command-text.js');

const HOST_PATH = { ...hostPath };
function onWindows(act) {
  Object.assign(hostPath, path);
  try { return act(); } finally { Object.assign(hostPath, HOST_PATH); }
}

const HOME = 'C:\\Users\\Me';
const TEMP = `${HOME}\\AppData\\Local\\Temp`;
const APP = `${HOME}\\Projects\\app`;
const OLD = Date.now() - 30 * 24 * 60 * 60 * 1000;
const FOLDERS = ['C:\\Users\\Other', `${HOME}\\Documents\\taxes`, `${TEMP}\\old-build\\out`, `${APP}\\.git`, `${APP}\\node_modules\\x`, 'C:\\Photos\\2020', 'C:\\Windows'];

// Folder path in lower case -> its entries, as Windows finds a folder in any letter case.
const disk = new Map();
for (const folder of FOLDERS) {
  for (let at = folder; path.dirname(at) !== at; at = path.dirname(at)) {
    const up = path.dirname(at).toLowerCase();
    disk.set(up, new Set([...(disk.get(up) ?? []), path.basename(at)]));
    if (!disk.has(at.toLowerCase())) disk.set(at.toLowerCase(), new Set());
  }
}
const keyOf = (p) => { const full = path.resolve(APP, p); return (path.dirname(full) === full ? full : full.replace(/\\+$/, '')).toLowerCase(); };
const keys = [...disk.keys()];
const lstat = (p) => {
  const at = keys.indexOf(keyOf(p));
  return at < 0 ? undefined : { dev: 1n, ino: BigInt(at + 1), isDirectory: () => true, birthtimeMs: OLD, mtimeMs: OLD };
};
const missing = () => Object.assign(new Error('no such file'), { code: 'ENOENT' });
const list = (p) => [...(disk.get(keyOf(p)) ?? [])];
const places = onWindows(() => placesOf({
  home: HOME,
  temp: TEMP,
  disk: {
    lstat,
    realpath: (p) => { if (!lstat(p)) throw missing(); return path.resolve(APP, p); },
    readdir: (p) => { if (!lstat(p)) throw missing(); return list(p).map((name) => ({ name, isDirectory: () => true })); },
  },
}));

function verdictOf(command, { cwd = APP, scripts } = {}) {
  const read = (file) => (scripts && keyOf(file) === keyOf(path.join(cwd, 'package.json')) ? JSON.stringify({ scripts }) : undefined);
  let isLogged = false;
  try {
    onWindows(() => checkCommand(splitCommand(command), { cwd, places, home: HOME, temp: TEMP, guard: { off: [], protect: [] }, log: () => { isLogged = true; }, read, list }));
    return isLogged ? LOGGED : 'runs'; // the log names each file once
  } catch (e) {
    return /\[guard: ([\w-]+)/.exec(e.message)?.[1] ?? e.message;
  }
}
const check = (rows) => assert.deepEqual(rows.map(([command, , opts]) => [command, verdictOf(command, opts)]), rows.map(([command, verdict]) => [command, verdict]));
const REFUSED = 'protected-folder';
const LOGGED = 'runs, named in the log as not checked';

test('a folder is protected in every way Windows and its Git tools write it', () => check([
  ['rm -rf C:/Users/Me', REFUSED],
  ['rm -rf c:\\users\\me\\documents', REFUSED],
  ['rm -rf /c/Users/Me/Documents', REFUSED],
  ['rm -rf /mnt/c/Users/Me/Documents', REFUSED],
  ['rm -rf /tmp', REFUSED],
  ['mv Documents /tmp/', REFUSED, { cwd: HOME }],
  ['rm -rf C:', REFUSED],
  ['bash -c "cd /c/Users/Me && rm -rf Documents"', REFUSED],
  ['rm -rf /tmp/old-build', 'runs'],
  ['rm -rf /c/Users/Me/AppData/Local/Temp/old-build', 'runs'],
  ['rm -rf node_modules', 'runs'],
]));

test('wildcards typed without a shell count, because the Git tools expand them', () => check([
  ['rm -rf C:/Users/Me/*', REFUSED],
  ['rm -rf C:/Users/Me/**', REFUSED],
  ['rm -rf C:/Users/Me/*/', REFUSED],
  ['rm -rf C:/Users/M?', REFUSED],
  ['rm -rf C:/U*/Me', REFUSED],
  ['rm -rf C:/Users/Me/Doc*', REFUSED],
  ['rm -rf /c/Users/Me/Doc*', REFUSED],
  ['rm -rf C:/{Photos,Windows}', REFUSED],
  ['rm -rf ~/Doc*', REFUSED],
  ['rm -rf ~Me/Documents', REFUSED],
  ['rimraf C:\\Users\\Me\\Documents\\*', REFUSED],
  ['rimraf C:\\Users\\Me\\Doc*', REFUSED],
  ['rimraf node_modules\\*', 'runs'],
  ['node -e "require(\'child_process\').execFileSync(\'rm\',[\'-rf\',\'C:/Users/Me/Doc*\'])"', REFUSED],
  ['mv C:/Users/Me/Doc* /tmp/', REFUSED],
  ['find C:/Users/Me/Doc* -delete', REFUSED],
  ['find node_modules/* -name *.log -delete', 'runs'],
  ['rm -rf /tmp/old*', 'runs'],
  ['rm -rf node_modules/*', 'runs'],
  ['git checkout -- *', 'uncommitted-work'],
]));

const script = (text, verdict, cwd) => ['npm run clean', verdict, { cwd, scripts: { clean: text } }];
const inline = (text, verdict) => [`node -e "require('child_process').execSync('${text.replaceAll('\\', '\\\\')}')"`, verdict];

test('a command string that Windows hands to cmd.exe is read with its backslashes, its %NAMES% and its rmdir', () => check([
  inline('rm -rf C:\\Users\\Me\\Documents', REFUSED),
  inline('rmdir /s /q ..\\..\\Documents', REFUSED),
  ['python3 -c "import os; os.system(r\'rm -rf C:\\Users\\Me\\Documents\')"', REFUSED],
  script('rimraf ..\\..\\Documents', REFUSED),
  script('rimraf "..\\..\\Doc*"', REFUSED),
  script('rimraf %UserProfile%\\Documents', REFUSED),
  script('rmdir /s /q ..\\..\\Documents', REFUSED),
  script('rd/s/q C:\\Users\\Me\\Documents 2>nul', REFUSED),
  script('rd /s /q \\Users\\Me\\Documents', REFUSED),
  script('cd /d C:\\Users\\Me && rimraf Documents', REFUSED),
  script('cd C:\\Users\\Me & rd /s /q Documents', REFUSED),
  script('cross-env CI=1 rimraf ..\\..\\Documents', REFUSED),
  inline('rmdir /s /q dist', 'runs'),
  inline('del /q dist\\old.js & xcopy /s /y assets dist', 'runs'),
  script('rd /s /q node_modules\\x 2>nul & mkdir dist', 'runs'),
  script('cd node_modules & rimraf *', 'runs'),
  script('rimraf node_modules\\x && rimraf %TEMP%\\old-build', 'runs'),
  script('rmdir C:\\Users\\Me\\Documents', 'runs'),
  script('npm run clean:del && del /q node_modules\\x', 'runs'),
]));

test('a cmd.exe string with quotes, brackets, if or for keeps its text, and its own deletes count as not readable', () => check([
  script('esbuild a.js --define:X=\\"prod\\" && rm -rf ../../Documents', REFUSED),
  script('node -e "s.replace(/\\s/g,\'\'); fs.rmSync(os.homedir(),{recursive:true})"', REFUSED),
  script('node -e "s.replace(/\\//g,\\"\\"); fs.rmSync(os.homedir(),{recursive:true})"', REFUSED),
  script('cd /d "C:\\Users\\Me" && rimraf Documents', REFUSED),
  ...['if exist dist rd /s /q dist', 'rd "C:\\Users\\Me\\Documents\\" /q /s', 'rd dist /s', '(rd /s /q dist)', 'cmd /c rd /s /q dist', 'echo it\'s done && rd /s /q dist', 'del /s /q *.log', 'del /q dist\\*'].flatMap((text, i) => [script(text, LOGGED, `${APP}\\part${i}`), ...(/['"]/.test(text) ? [] : [inline(text, REFUSED)])]),
]));

test('code that clears its own folder in temp runs, whichever way it writes the path', () => check([
  ['node -e "fs.rmSync(os.tmpdir()+\'\\\\build-\'+Date.now(),{recursive:true})"', 'runs'],
  ['node -e "fs.rmSync(process.env.TEMP+\'\\\\old-build\',{recursive:true})"', 'runs'],
  ['python3 -c "import os,shutil; shutil.rmtree(os.environ[\'TMP\']+\'/old-build\')"', 'runs'],
  ['node -e "fs.rmSync(os.homedir()+\'\\\\\'+name,{recursive:true})"', REFUSED],
]));

test('an environment name counts in any letter case', () => {
  assert.throws(() => checkSafeEnvAssignments(['git_external_diff=x.exe'], 'safe'), /git_external_diff can make/);
  assert.throws(() => checkSafeEnvAssignments(['node_options=--require=./x.js'], 'balanced'), /node_options can load/);
  assert.doesNotThrow(() => checkSafeEnvAssignments(['node_options=--max-old-space-size=4096'], 'safe'));
});

test('a protected folder typed the way the Git tools write it is kept as Windows names it', () => {
  assert.deepEqual(onWindows(() => validateGuardSettings({ protect: ['/c/Photos', 'D:\\Data'] })).protect, ['C:\\Photos', 'D:\\Data']);
});

test('a test named with backslashes loads the test rules', () => {
  const runs = { files: [{ kind: 'test', re: '(?:^|/)(?:test|tests)/' }] };
  assert.deepEqual(['node test\\run.js', 'node src\\run.js'].map((command) => onWindows(() => commandMatchesRuns(command, runs, APP, HOME))), [true, false]);
});
