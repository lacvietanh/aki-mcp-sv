#!/usr/bin/env node
// Release check, `node test/pack.live.js <tag>`: the tag matches package.json and CHANGELOG.md, and the packed tarball, installed from the registry, starts over stdio and reports the tag. Live (it needs the registry), so it is outside the test glob and never loads test/setup.js.
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { launchOf } from '../scripts/find-on-path.js';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readRepo = (name) => fs.readFileSync(path.join(repoRoot, name), 'utf8');
const START_TIMEOUT_MS = 30_000;
const NPM_TIMEOUT_MS = 300_000;
const INITIALIZE = { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'ci', version: '0' } } };

function checkTag(tag) {
  if (!tag) throw new Error('usage: node test/pack.live.js <tag>');
  const { version } = JSON.parse(readRepo('package.json'));
  if (version !== tag) throw new Error(`package.json has version ${version}, the tag is ${tag}`);
  if (!readRepo('CHANGELOG.md').split('\n').some((line) => line.startsWith(`## [${tag}]`))) throw new Error(`CHANGELOG.md has no "## [${tag}]" heading`);
}

// The first stdout line of the installed server; the child is this run's own and is gone when this returns.
async function firstReply(bin, options) {
  const child = spawn(process.execPath, [bin, '--stdio'], { ...options, stdio: ['pipe', 'pipe', 'pipe'] });
  let stderr = '';
  child.stderr.on('data', (chunk) => { stderr += chunk; });
  child.stdin.on('error', () => {});
  const closed = new Promise((resolve) => child.once('close', resolve));
  const timer = setTimeout(() => child.kill('SIGKILL'), START_TIMEOUT_MS);
  try {
    child.stdin.write(`${JSON.stringify(INITIALIZE)}\n`);
    for await (const line of createInterface({ input: child.stdout })) return line;
    await closed;
    throw new Error(`the installed server printed no reply (exit ${child.exitCode ?? child.signalCode}): ${stderr}`);
  } finally {
    clearTimeout(timer);
    child.kill('SIGKILL');
    await closed;
  }
}

async function checkTarball(tag, root) {
  const dirs = Object.fromEntries(['pack', 'consumer', 'home', 'tmp', 'data'].map((name) => [name, path.join(root, name)]));
  for (const dir of Object.values(dirs)) fs.mkdirSync(dir);
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(AKI_|MCP_)/.test(key)));
  Object.assign(env, { HOME: dirs.home, USERPROFILE: dirs.home, TMPDIR: dirs.tmp, TMP: dirs.tmp, TEMP: dirs.tmp, AKI_MCP_DATA_DIR: dirs.data });
  const npm = (cwd, ...args) => {
    const [file, argv] = launchOf('npm', args);
    execFileSync(file, argv, { cwd, env, timeout: NPM_TIMEOUT_MS, stdio: ['ignore', 'ignore', 'inherit'] });
  };
  npm(repoRoot, 'pack', '--silent', '--pack-destination', dirs.pack);
  const tarballs = fs.readdirSync(dirs.pack).filter((name) => name.endsWith('.tgz'));
  if (tarballs.length !== 1) throw new Error(`npm pack left ${tarballs.length} tarballs, expected 1`);
  npm(dirs.consumer, 'init', '-y');
  npm(dirs.consumer, 'install', '--no-audit', '--no-fund', path.join(dirs.pack, tarballs[0]));
  const reply = await firstReply(path.join(dirs.consumer, 'node_modules', '@akinet', 'akimcp', 'bin', 'akimcp.js'), { cwd: dirs.consumer, env });
  const expected = `"serverInfo":{"name":"akimcp","version":"${tag}"`;
  if (!reply.includes(expected)) throw new Error(`the installed server did not report ${tag}: ${reply}`);
}

let root;
try {
  const tag = process.argv[2];
  checkTag(tag);
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'akimcp-pack-'));
  await checkTarball(tag, root);
  console.log(`pack.live: ${tag} packs, installs, starts and reports its version`);
} catch (error) {
  console.error(`pack.live failed: ${error.message}`);
  process.exitCode = 1;
} finally {
  if (root) fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 });
}
