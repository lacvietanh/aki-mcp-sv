#!/usr/bin/env node
// The suite's network block, in the test process and in a Node child. Without the block the worst case is a failed lookup of a .invalid name and a connection to nowhere (192.0.2.1).
import './setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import dns from 'node:dns';
import net from 'node:net';
import { spawnSync } from 'node:child_process';

// Also serialized into the child, so it may use only its parameters.
async function probe(dns, net) {
  const outcome = (promise) => promise.then(() => 'reached', (err) => err.message);
  const called = (fn) => outcome(new Promise((resolve, reject) => fn('probe.invalid', (err) => (err ? reject(err) : resolve()))));
  const connected = (port, host) => outcome(new Promise((resolve, reject) => {
    const socket = net.connect(port, host);
    socket.setTimeout(2000, () => socket.destroy(new Error('timed out')));
    socket.on('connect', () => { socket.destroy(); resolve(); });
    socket.on('error', reject);
  }));
  const server = net.createServer((socket) => socket.destroy()).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const outcomes = [
    await called(dns.lookup),
    await outcome(dns.promises.lookup('probe.invalid')),
    await called(dns.resolve),
    await outcome(dns.promises.resolve('probe.invalid')),
    await connected(9, '192.0.2.1'),
    await connected(server.address().port, '127.0.0.1'),
  ];
  server.close();
  return outcomes;
}

const name = 'no internet in tests: probe.invalid';
const EXPECTED = [name, name, name, name, 'no internet in tests: 192.0.2.1', 'reached'];

test('refuses name lookups and connections outside loopback in the test process', async () => {
  assert.deepEqual(await probe(dns, net), EXPECTED);
});

test('refuses name lookups and connections outside loopback in a Node child', () => {
  const source = `import dns from 'node:dns';\nimport net from 'node:net';\nconsole.log(JSON.stringify(await (${probe})(dns, net)));`;
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', source], { encoding: 'utf8', timeout: 20_000 });
  assert.equal(child.status, 0, child.stderr);
  assert.deepEqual(JSON.parse(child.stdout), EXPECTED);
});
