import './setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'akimcp-ingress-resilience-')));
// The spawned servers' whole PATH, so no real cloudflared or tailscale can start; their cwd is tmp, so no .env of the repository is loaded.
const emptyBin = path.join(tmp, 'empty-bin');
fs.mkdirSync(emptyBin);

const { writeLock, readLock } = await import('../scripts/instance-lock.js');
const { ROUTES } = await import('../scripts/panel.js');
const { renderPanel } = await import('../scripts/config-page.js');

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
    s.on('error', reject);
  });
}

// 1. R-4 / RA-1: writeLock preserves caller-supplied startedAt across live updates
const fixedStart = '2026-12-21T01:02:03.000Z';
writeLock({ pid: 4242, panelPort: 9998, gatePort: 9999, token: 'tok', version: '4.6.0', origin: 'https://cf.example', ingress: 'cloudflared', startedAt: fixedStart });
writeLock({ pid: 4242, panelPort: 9998, gatePort: 9999, token: 'tok', version: '4.6.0', origin: null, ingress: null, startedAt: fixedStart });
const lockAfter = readLock();
assert.equal(lockAfter.pid, 4242);
assert.equal(lockAfter.startedAt, fixedStart, 'startedAt must stay unchanged on degraded lock update (R-4/RA-1)');
assert.equal(lockAfter.origin, null);
assert.equal(lockAfter.ingress, null);

// 2. POST /api/ingress/cloudflared returns cloudflaredInstalled boolean without blocking save
const savedRes = await ROUTES['POST /api/ingress/cloudflared']({
  credContent: JSON.stringify({ TunnelID: '11111111-2222-3333-4444-555555555555' }),
  origin: 'https://demo.example/',
});
assert.equal(savedRes.ok, true);
assert.equal(typeof savedRes.cloudflaredInstalled, 'boolean');
assert.equal(savedRes.saved.origin, 'https://demo.example');
await assert.rejects(ROUTES['POST /api/ingress/cloudflared']({ credContent: JSON.stringify({ TunnelID: 'other' }), origin: 'other.example' }), /full URL/);
assert.equal(JSON.parse(fs.readFileSync(savedRes.saved.credPath, 'utf8')).TunnelID, '11111111-2222-3333-4444-555555555555', 'a refused save leaves the saved tunnel its credentials');

// 3. renderPanel Q1/F2/F3/F6 assertions (no Messenger/$1-24/EXPIRED, paid AIObox funnel, inline CF guide, amber recovery banner)
const html = renderPanel({
  origin: null,
  ingress: null,
  ingressError: { code: 'ENOENT', message: '`cloudflared` not found', savedOrigin: 'https://demo.example' },
  client: { clientId: 'cid', clientSecret: 'csec' },
  passphrase: 'pass',
  token: 'ptok',
  accessToken: 'atok',
  repoRoot: REPO_ROOT,
  rulesDir: tmp,
  userDir: tmp,
  savedIngress: savedRes.saved,
});
assert.ok(html.includes('id="ingressErrorBanner"'), 'amber recovery banner renders when ingressError is set');
assert.ok(html.includes('https://aiobox.app/tunnels/?from=akimcp-panel-tunnel'), 'tab-aiobox links aiobox.app/tunnels with attribution');
assert.ok(html.includes('AIObox Tunnel') && html.includes('AIObox Energy'), 'tab-aiobox frames AIObox Tunnel honestly as paid in AIObox Energy');
assert.equal(html.includes('Managed Stable Address'), false, 'retired Managed Stable Address wording removed');
assert.equal(html.includes('0 Energy'), false, 'retired 0 Energy manual-review wording removed');
assert.ok(html.includes('cloudflared tunnel create akimcp'), 'tab-owned includes inline 3-command Cloudflare guide');
assert.ok(html.includes('Zero Trust Dashboard token'), 'tab-owned warns against Zero Trust Dashboard token');
assert.ok(html.includes('Verify it works (30s)'), 'section 1 includes 30s verify prompt');
assert.equal(html.includes('tldSelect'), false, 'legacy Messenger domain picker removed');
assert.equal(html.includes('EXPIRED AUG 13 2027'), false, 'stale EXPIRED warning removed');
assert.ok(html.includes('Local-only (no public ingress)'), 'null ingress renders truthful Local-only label');

// 4. Q2: Explicit --tunnel with missing cloudflared MUST fail loud (non-zero exit)
const badCredDir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'akimcp-explicit-cf-')));
const credPath = path.join(badCredDir, 'cred.json');
fs.writeFileSync(credPath, JSON.stringify({ TunnelID: '11111111-2222-3333-4444-555555555555' }));
const explicitGatePort = await freePort();
const explicitPanelPort = await freePort();
const explicitRun = spawnSync(process.execPath, [
  path.join(REPO_ROOT, 'scripts', 'start.js'),
  '--no-browser',
  '--port', String(explicitGatePort),
  '--panel-port', String(explicitPanelPort),
  '--tunnel', credPath,
  '--origin', 'https://explicit.example',
], {
  cwd: tmp,
  encoding: 'utf8',
  timeout: 15000,
  env: {
    ...process.env,
    AKI_MCP_DATA_DIR: badCredDir,
    HOME: badCredDir,
    PATH: emptyBin,
    MCP_SKIP_BROWSER_OPEN: '1',
  },
});
assert.equal(explicitRun.error, undefined, 'explicit --tunnel must exit cleanly without timeout/spawn error');
assert.equal(explicitRun.status, 1, 'explicit --tunnel without cloudflared must exit with code 1');
assert.match(explicitRun.stderr, /cloudflared/, 'explicit --tunnel failure explains cloudflared error on stderr');

// 4b. Q2: Malformed explicit --tunnel JSON MUST exit 1 cleanly (no gateServer TDZ ReferenceError)
const badJsonPath = path.join(badCredDir, 'malformed.json');
fs.writeFileSync(badJsonPath, '{not-json');
const badJsonRun = spawnSync(process.execPath, [
  path.join(REPO_ROOT, 'scripts', 'start.js'),
  '--no-browser',
  '--port', String(await freePort()),
  '--panel-port', String(await freePort()),
  '--tunnel', badJsonPath,
  '--origin', 'https://explicit.example',
], {
  cwd: tmp,
  encoding: 'utf8',
  timeout: 15000,
  env: {
    ...process.env,
    AKI_MCP_DATA_DIR: badCredDir,
    HOME: badCredDir,
    PATH: emptyBin,
    MCP_SKIP_BROWSER_OPEN: '1',
  },
});
assert.equal(badJsonRun.error, undefined, 'malformed explicit --tunnel must exit cleanly without timeout');
assert.equal(badJsonRun.status, 1, 'malformed explicit --tunnel must exit with code 1');
assert.equal(badJsonRun.stderr.includes('ReferenceError'), false, 'malformed explicit --tunnel must not hit gateServer TDZ ReferenceError');
assert.match(badJsonRun.stderr, /cannot read tunnel credentials/, 'malformed explicit --tunnel prints clear credentials error');

// 5. Q2: Saved ingress.json with missing cloudflared MUST stay alive Local-only + show Panel banner + preserve startedAt
const savedDir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'akimcp-saved-cf-')));
const savedCredPath = path.join(savedDir, 'cloudflared-cred.json');
fs.writeFileSync(savedCredPath, JSON.stringify({ TunnelID: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee' }));
fs.writeFileSync(path.join(savedDir, 'ingress.json'), JSON.stringify({
  mode: 'cloudflared',
  credPath: savedCredPath,
  origin: 'https://saved.example',
}));
const gateP = await freePort();
const panelP = await freePort();
const child = spawn(process.execPath, [
  path.join(REPO_ROOT, 'scripts', 'start.js'),
  '--no-browser',
  '--port', String(gateP),
  '--panel-port', String(panelP),
], {
  cwd: tmp,
  env: {
    ...process.env,
    AKI_MCP_DATA_DIR: savedDir,
    HOME: savedDir,
    PATH: emptyBin,
    MCP_SKIP_BROWSER_OPEN: '1',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});

try {
  const lockFile = path.join(savedDir, 'instance.json');
  const deadline = Date.now() + 12000;
  let lock = null;
  while (Date.now() < deadline) {
    if (fs.existsSync(lockFile)) {
      try {
        lock = JSON.parse(fs.readFileSync(lockFile, 'utf8'));
        if (lock.panelPort && lock.token && lock.origin === null) break;
      } catch {}
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  assert.ok(lock, 'degraded saved-ingress boot must still write instance.json');
  assert.equal(lock.origin, null, 'degraded boot reports origin: null in instance.json');
  assert.equal(lock.ingress, null, 'degraded boot reports ingress: null in instance.json');
  assert.equal(lock.pid, child.pid);
  assert.ok(lock.startedAt, 'instance.json carries startedAt');

  const panelHtmlRes = await fetch(`http://127.0.0.1:${lock.panelPort}/?t=${lock.token}`);
  assert.equal(panelHtmlRes.status, 200);
  const panelHtml = await panelHtmlRes.text();
  assert.ok(panelHtml.includes('id="ingressErrorBanner"'), 'live degraded panel renders amber recovery banner');

  // Gatekeeper must NOT advertise dead tunnel origin after async cloudflared degradation
  const metaRes = await fetch(`http://127.0.0.1:${gateP}/.well-known/oauth-protected-resource`);
  assert.equal(metaRes.status, 503, 'degraded gatekeeper returns 503 on OAuth discovery instead of advertising dead origin');
  const mcpProbe = await fetch(`http://127.0.0.1:${gateP}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(mcpProbe.status, 401);
  assert.equal((mcpProbe.headers.get('www-authenticate') || '').includes('saved.example'), false, 'degraded 401 challenge omits dead resource_metadata origin');

  const stateRes = await fetch(`http://127.0.0.1:${lock.panelPort}/api/state`, {
    headers: { 'X-Panel-Token': lock.token },
  });
  assert.equal(stateRes.status, 200);
  const stateJson = await stateRes.json();
  assert.equal(stateJson.ingressError?.savedOrigin, 'https://saved.example');

  const tailscaleCheck = await (await fetch(`http://127.0.0.1:${lock.panelPort}/api/tailscale`, { headers: { 'X-Panel-Token': lock.token } })).json();
  assert.match(tailscaleCheck.message, /another public address/, 'a saved tunnel comes first, so the Tailscale check gives no step to take');

  // Saving a replacement tunnel clears the stale tunnel-A ingressError banner immediately
  const saveNewRes = await fetch(`http://127.0.0.1:${lock.panelPort}/api/ingress/cloudflared`, {
    method: 'POST',
    headers: { 'X-Panel-Token': lock.token, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      credContent: JSON.stringify({ TunnelID: '99999999-8888-7777-6666-555555555555' }),
      origin: 'https://replacement.example',
    }),
  });
  assert.equal(saveNewRes.status, 200);
  const stateAfterSave = await (await fetch(`http://127.0.0.1:${lock.panelPort}/api/state`, {
    headers: { 'X-Panel-Token': lock.token },
  })).json();
  assert.equal(stateAfterSave.ingressError, null, 'saving replacement tunnel dismisses stale ingressError');

  const clearRes = await fetch(`http://127.0.0.1:${lock.panelPort}/api/ingress/clear`, {
    method: 'POST',
    headers: { 'X-Panel-Token': lock.token, 'Content-Type': 'application/json' },
    body: '{}',
  });
  assert.equal(clearRes.status, 200);
  assert.equal(fs.existsSync(path.join(savedDir, 'ingress.json')), false, 'clear removes ingress.json');

  const stateAfterClear = await (await fetch(`http://127.0.0.1:${lock.panelPort}/api/state`, {
    headers: { 'X-Panel-Token': lock.token },
  })).json();
  assert.equal(stateAfterClear.ingressError, null, 'clear keeps live ingressError null');
} finally {
  child.kill('SIGTERM');
  await new Promise((r) => child.once('exit', r));
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.rmSync(badCredDir, { recursive: true, force: true });
  fs.rmSync(savedDir, { recursive: true, force: true });
}

// 6. A start that finds Tailscale: a stand-in `tailscale`, the only program on the server's PATH, answers in the shapes of the real one.
const RUNNING = `echo '{"BackendState":"Running","Self":{"DNSName":"box.tail0.ts.net."}}'`;
const servesPort = (port, publicPort = 443) => `echo '{"Web":{"box.tail0.ts.net:${publicPort}":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:${port}"}}}},"AllowFunnel":{"box.tail0.ts.net:${publicPort}":true}}'`;
const APPROVAL_LINK = 'https://login.tailscale.com/f/funnel?node=nTest';

async function startBeside(t, answers) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'akimcp-tailscale-')));
  const port = await freePort();
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(bin);
  const replies = Object.entries(answers(port, `"${path.join(dir, 'funnel-on')}"`)).map(([args, reply]) => `  "${args}") ${reply} ;;`);
  fs.writeFileSync(path.join(bin, 'tailscale'), ['#!/bin/sh', 'case "$*" in', ...replies, 'esac', ''].join('\n'), { mode: 0o755 });
  const server = spawn(process.execPath, [
    path.join(REPO_ROOT, 'scripts', 'start.js'),
    '--no-browser',
    '--port', String(port),
    '--panel-port', String(await freePort()),
  ], {
    cwd: dir,
    env: { ...process.env, AKI_MCP_DATA_DIR: dir, HOME: dir, PATH: bin },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  t.after(async () => {
    if (server.exitCode === null && server.signalCode === null) {
      server.kill('SIGKILL');
      await new Promise((resolve) => server.once('exit', resolve));
    }
    fs.rmSync(dir, { recursive: true, force: true });
  });
  let output = '';
  for (const stream of [server.stdout, server.stderr]) stream.on('data', (chunk) => { output += chunk; });
  const deadline = Date.now() + 20_000;
  while (!output.includes('[start] Ready')) {
    if (server.exitCode !== null || Date.now() > deadline) throw new Error(`not ready: ${output}`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  const lock = JSON.parse(fs.readFileSync(path.join(dir, 'instance.json'), 'utf8'));
  const panel = async (route, body) => (await fetch(`http://127.0.0.1:${lock.panelPort}${route}`, { method: body ? 'POST' : 'GET', headers: { 'X-Panel-Token': lock.token }, body: body && JSON.stringify(body) })).json();
  return { dir, port, output, lock, panel, recheck: () => panel('/api/tailscale') };
}

const skip = process.platform === 'win32' && 'the stand-in is a shell script';

test('Funnel not allowed for the tailnet yet: no public address is announced and the approval link printed on stdout is shown', { skip }, async (t) => {
  const { port, output, lock, recheck } = await startBeside(t, (gatePort) => ({
    'status --json': RUNNING,
    'funnel status --json': "echo '{}'",
    [`funnel --bg ${gatePort}`]: `echo 'To enable, visit: ${APPROVAL_LINK}'; exit 1`,
  }));
  assert.ok(output.includes(APPROVAL_LINK), output);
  assert.equal(lock.origin, null);
  assert.equal(lock.ingress, null);
  assert.doesNotMatch(output, /https:\/\/box\.tail0\.ts\.net/);
  assert.ok((await recheck()).message.includes(`tailscale funnel --bg ${port}`), 'Recheck names the command that turns it on');
});

test('Funnel saved for a former name of the computer: the start turns it on for the present one, and Recheck says ready until a saved tunnel takes over', { skip }, async (t) => {
  const { dir, output, lock, panel, recheck } = await startBeside(t, (gatePort, mark) => ({
    'status --json': RUNNING,
    'funnel status --json': `if [ -f ${mark} ]; then ${servesPort(gatePort)}; else ${servesPort(gatePort).replaceAll('box.', 'former.')}; fi`,
    [`funnel --bg ${gatePort}`]: `: > ${mark}`,
  }));
  assert.equal(lock.origin, 'https://box.tail0.ts.net', output);
  assert.equal(lock.ingress, 'funnel');
  assert.equal((await recheck()).message, 'ready: box.tail0.ts.net');
  await panel('/api/ingress/cloudflared', { credContent: JSON.stringify({ TunnelID: '99999999-8888-7777-6666-555555555555' }), origin: 'https://saved.example' });
  fs.renameSync(path.join(dir, 'funnel-on'), path.join(dir, 'funnel-off'));
  assert.match((await recheck()).message, /another public address/, 'the next start takes the saved tunnel, so no Funnel step is given');
});

test('Funnel started by hand, without --bg and on public port 8443: its address is served', { skip }, async (t) => {
  const { output, lock } = await startBeside(t, (gatePort) => ({
    'status --json': RUNNING,
    'funnel status --json': servesPort(gatePort, 8443).replace(/'(.*)'/, `'{"Foreground":{"session1":$1}}'`),
    [`funnel --bg ${gatePort}`]: "echo 'foreground listener already exists for port 8443' >&2; exit 1",
  }));
  assert.equal(lock.origin, 'https://box.tail0.ts.net:8443', output);
});

test('Funnel saved, Tailscale stopped and not startable: the address is kept and said not to answer yet', { skip }, async (t) => {
  const { output, lock } = await startBeside(t, (gatePort) => ({
    'status --json': RUNNING.replace('Running', 'Stopped'),
    'funnel status --json': servesPort(gatePort),
    up: "echo 'Access denied' >&2; exit 1",
  }));
  assert.equal(lock.origin, 'https://box.tail0.ts.net', output);
  assert.match(output, /does not answer yet\. Tailscale is not running/);
  const page = await (await fetch(`http://127.0.0.1:${lock.panelPort}/?t=${lock.token}`)).text();
  assert.match(page, /Public address: .*https:\/\/box\.tail0\.ts\.net/);
  assert.doesNotMatch(page, /ingress active|is live at|reachable now/, 'the page names the address and leaves its state to the live check');
});

test('Tailscale installed but not running is not called missing', { skip }, async (t) => {
  const down = "echo 'failed to connect to local tailscaled' >&2; exit 1";
  const { output, lock, recheck } = await startBeside(t, () => ({ 'status --json': down, up: down }));
  assert.equal(lock.origin, null);
  assert.match(output, /failed to connect to local tailscaled/);
  const status = await recheck();
  assert.equal(status.installed, true);
  assert.ok(status.message.includes('tailscale up'), status.message);
});
