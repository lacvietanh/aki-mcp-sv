#!/usr/bin/env node
// The `bin/akimcp.js` wrapper (what `npx @akinet/akimcp` runs) forwards to the CLI; the flags themselves are covered by cli-flags.test.js.
import './setup.js';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BIN_PATH = path.join(REPO_ROOT, 'bin', 'akimcp.js');
const { version } = JSON.parse(readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8'));

function runCli(args, nodeArgs = []) {
  return new Promise((resolve) => {
    execFile(process.execPath, [...nodeArgs, BIN_PATH, ...args], { cwd: REPO_ROOT, timeout: 10_000 }, (err, stdout, stderr) => {
      resolve({ code: err ? err.code || 1 : 0, stdout, stderr });
    });
  });
}

const versionRun = await runCli(['--version']);
assert.equal(versionRun.code, 0);
assert.equal(versionRun.stdout.trim(), version);

const helpRun = await runCli(['-h']);
assert.equal(helpRun.code, 0);
assert.match(helpRun.stdout, /Usage:\s+akimcp/);

// A Node.js without node:sqlite gets the sentence, for which it must be able to read the file: a plain script has no static import and no top-level await. `?.` is not caught here.
for (const lacksSqlite of ['delete process.getBuiltinModule', 'process.getBuiltinModule=()=>({isBuiltin:()=>false})']) {
  const oldNodeRun = await runCli(['--version'], ['--import', `data:text/javascript,${lacksSqlite}`]);
  assert.equal(oldNodeRun.code, 1, `${lacksSqlite}: ${oldNodeRun.stdout}`);
  assert.match(oldNodeRun.stderr, /is too old for akimcp\. Install the LTS version/);
}
assert.doesNotThrow(() => new vm.Script(readFileSync(BIN_PATH, 'utf8')));

console.log('bin-wrapper.test.js: ok');
