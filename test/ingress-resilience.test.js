import './setup.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'akimcp-ingress-resilience-')));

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
assert.ok(html.includes('AIObox Energy'), 'tab-aiobox frames Managed Stable Address honestly as paid in AIObox Energy');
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
  cwd: REPO_ROOT,
  encoding: 'utf8',
  timeout: 15000,
  env: {
    ...process.env,
    AKI_MCP_DATA_DIR: badCredDir,
    HOME: badCredDir,
    PATH: path.dirname(process.execPath), // excludes cloudflared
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
  cwd: REPO_ROOT,
  encoding: 'utf8',
  timeout: 15000,
  env: {
    ...process.env,
    AKI_MCP_DATA_DIR: badCredDir,
    HOME: badCredDir,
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
  cwd: REPO_ROOT,
  env: {
    ...process.env,
    AKI_MCP_DATA_DIR: savedDir,
    HOME: savedDir,
    PATH: path.dirname(process.execPath), // excludes cloudflared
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

console.log('ingress-resilience.test.js: ok');
