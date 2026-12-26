// How a launch tells a running AkiMCP from the record another one left behind.
import { dataDir as suiteData } from './setup.js';
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';

const START = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'start.js');
const children = [];
const dirs = [];
after(() => {
  for (const child of children) child.kill('SIGKILL');
  for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true });
});

const run = (args, options) => {
  const child = spawn(process.execPath, args, options);
  children.push(child);
  return child;
};

async function freePort() {
  const server = net.createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

async function launch(dataDir, gatePort) {
  const child = run([START, '--no-browser', '--port', String(gatePort ?? await freePort()), '--panel-port', String(await freePort())], {
    cwd: dataDir,
    env: { ...process.env, AKI_MCP_DATA_DIR: dataDir, PUBLIC_ORIGIN: 'https://mcp.example.com' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.output = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk) => { child.output += chunk; });
  return child;
}

async function settled(child) {
  const deadline = Date.now() + 20_000;
  while (child.exitCode === null && !child.output.includes('[start] Ready')) {
    if (Date.now() > deadline) throw new Error(`neither ready nor exited: ${child.output}`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

const dataDir = () => dirs[dirs.push(fs.mkdtempSync(path.join(os.tmpdir(), 'instance-lock-'))) - 1];
const recordIn = (dir) => JSON.parse(fs.readFileSync(path.join(dir, 'instance.json'), 'utf8'));

for (const [version, wrong] of [['0.0.1', 'stopped as an older akimcp'], ['999.0.0', 'taken for a newer akimcp']]) {
  test(`a program that got the pid of a crashed akimcp is not ${wrong}`, async () => {
    const dir = dataDir();
    const stranger = run(['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
    fs.writeFileSync(path.join(dir, 'instance.json'), JSON.stringify({ pid: stranger.pid, panelPort: await freePort(), gatePort: 1, token: 'left-by-a-crash', version }));
    const child = await launch(dir);
    await settled(child);
    assert.equal(stranger.signalCode, null, 'the stranger was signalled');
    assert.equal(child.exitCode, null, child.output);
    assert.equal(recordIn(dir).pid, child.pid);
  });
}

test('a program on the recorded panel port that answers every address is not stopped as an older akimcp', async () => {
  const dir = dataDir();
  const stranger = run(['-e', "require('http').createServer((req, res) => res.end('hello')).listen(0, '127.0.0.1', function () { console.log(this.address().port); })"], { stdio: ['ignore', 'pipe', 'inherit'] });
  const [port] = await once(stranger.stdout, 'data');
  fs.writeFileSync(path.join(dir, 'instance.json'), JSON.stringify({ pid: stranger.pid, panelPort: Number(port), gatePort: 1, token: 'left-by-a-crash', version: '0.0.1' }));
  const child = await launch(dir);
  await settled(child);
  assert.equal(stranger.signalCode, null, 'the stranger was signalled');
  assert.equal(recordIn(dir).pid, child.pid);
});

test('a second launch finds the running akimcp and leaves it and its record alone', async () => {
  const dir = dataDir();
  const first = await launch(dir);
  await settled(first);
  const record = recordIn(dir);
  const second = await launch(dir);
  await settled(second);
  assert.equal(second.exitCode, 0, second.output);
  assert.match(second.output, /is already running/);
  assert.equal(first.exitCode, null);
  assert.deepEqual(recordIn(dir), record);
});

test('a newer launch stops the running older akimcp and serves on its port', async () => {
  const dir = dataDir();
  const port = await freePort();
  const first = await launch(dir, port);
  await settled(first);
  fs.writeFileSync(path.join(dir, 'instance.json'), JSON.stringify({ ...recordIn(dir), version: '0.0.1' }));
  const second = await launch(dir, port);
  await settled(second);
  assert.equal(second.exitCode, null, second.output);
  if (first.exitCode === null && first.signalCode === null) await once(first, 'exit', { signal: AbortSignal.timeout(5000) });
  assert.equal(recordIn(dir).pid, second.pid);
});

test('a launch that finds its port taken says so and leaves the Postman daemon of the running akimcp alone', async () => {
  const dir = dataDir();
  const daemon = run(['-e', "process.on('message', () => process.send('alive'))"], { stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
  const gone = once(daemon, 'exit').then(() => ['gone']);
  fs.writeFileSync(path.join(dir, 'daemon.pid'), String(daemon.pid));
  const holder = net.createServer().listen(0, '127.0.0.1');
  await once(holder, 'listening');
  try {
    const child = await launch(dir, holder.address().port);
    await settled(child);
    assert.equal(child.exitCode, 1, child.output);
    assert.match(child.output, /the port is already used/);
    assert.doesNotMatch(child.output, /^Node\.js v/m, 'it ends by itself, not by an uncaught error');
    if (daemon.connected) daemon.send('still there?');
    assert.deepEqual((await Promise.race([once(daemon, 'message'), gone]))[0], 'alive');
  } finally {
    holder.close();
  }
});

test('a launch that ends does not erase the record of another akimcp', async () => {
  const { writeLock, clearLock, readLock } = await import('../scripts/instance-lock.js');
  writeLock({ pid: process.pid + 1, panelPort: 1, gatePort: 1, token: 't', version: '1.0.0' });
  clearLock();
  assert.equal(readLock()?.pid, process.pid + 1);
  assert.equal(recordIn(suiteData).pid, process.pid + 1, 'the record sits in the data dir the suite set');
});
