#!/usr/bin/env node
import './setup.js';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { once } from 'node:events';
import os from 'node:os';
import path from 'node:path';
import test, { after, afterEach, before, beforeEach, describe } from 'node:test';
import { fileURLToPath } from 'node:url';

// userdata.js reads AKI_MCP_DATA_DIR at import, so the env is set before oauth.js loads; the real ~/.aki/mcpsv is never touched.
const dir = mkdtempSync(path.join(os.tmpdir(), 'aki-temp-token-test-'));
process.env.AKI_MCP_DATA_DIR = dir;
process.env.GATEKEEPER_PORT = '0';

const {
  getOrIssueAccessToken,
  rotateAccessToken,
  bearerStatus,
  bearerPrincipal,
  normalizeTempTokenName,
  mintTempToken,
  revokeTempToken,
  listTempTokens,
  renameTempToken,
  getTempTokenSecret,
  resolveTempTokenId,
  extendTempToken,
  extendTempTokenById,
  revokeTempTokenTarget,
} = await import('../scripts/oauth.js');
const { startGatekeeper } = await import('../scripts/gatekeeper.js');
const { handleStreamableMcp, setBridgeOrigin } = await import('../scripts/streamable-bridge.js');
const { ROUTES, startPanel } = await import('../scripts/panel.js');
const { GUIDE_URL, tempTokenKickoff, renderPanel } = await import('../scripts/config-page.js');
const { writeLock, clearLock } = await import('../scripts/instance-lock.js');

const bearer = (token) => `Bearer ${token}`;
const server = startGatekeeper(null);
await once(server, 'listening');
const origin = `http://127.0.0.1:${server.address().port}`;
const base = `${origin}/mcp`;
const call = (method, token) => fetch(base, { method, headers: { Authorization: bearer(token) } });
const realNow = Date.now;
const panelOrigin = { origin: 'https://akimcp.example' };
const securityLog = () => readFileSync(path.join(dir, 'security.log'), 'utf8');
const guideText = async () => (await fetch(`${origin}/guide/mcp-http.md`)).text();
const mintViaPanel = (body = {}) => ROUTES['POST /api/temp-token'](body, panelOrigin);
const kickoffLabels = (kickoff) => Object.fromEntries(kickoff.split('\n').filter((line) => /^[A-Z_]+: /.test(line)).map((line) => line.split(': ')));
const mintNamedA = () => mintViaPanel({ name: '  AIStudio-P60\nWorker  ' });

const PANEL_TOKEN = 'panel-guide-and-nostore-token';
async function startLivePanel(t) {
  const panel = startPanel({ port: 0, token: PANEL_TOKEN, origin: 'https://akimcp.example', ingress: 'funnel', client: { clientId: 'c', clientSecret: 's' }, passphrase: 'p', updateInfo: { mcp: {}, rule: {} } });
  if (!panel.listening) await once(panel, 'listening');
  t.after(async () => {
    panel.closeAllConnections();
    panel.close();
    await once(panel, 'close');
  });
  return `http://127.0.0.1:${panel.address().port}`;
}

const oauthUrl = new URL('../scripts/oauth.js', import.meta.url).href;
const rootsUrl = new URL('../scripts/roots.js', import.meta.url).href;
const runSub = (persistDir, code) => new Promise((resolve, reject) => {
  execFile(process.execPath, ['--input-type=module', '-e', code], {
    env: { ...process.env, AKI_MCP_DATA_DIR: persistDir, GATEKEEPER_PORT: '0' },
  }, (err, stdout, stderr) => {
    if (err) reject(new Error(stderr || stdout || err.message));
    else resolve(stdout.trim().split('\n').pop());
  });
});

beforeEach(() => {
  Date.now = realNow;
  revokeTempTokenTarget({ all: true });
});
afterEach(() => {
  Date.now = realNow;
});
after(() => {
  server.closeAllConnections();
  server.close();
  rmSync(dir, { recursive: true, force: true });
});

test('temp tokens are many at once, live 4 h and never land in tokens.json', () => {
  const shared = getOrIssueAccessToken();
  const first = mintTempToken();
  const second = mintTempToken();
  assert.equal(bearerStatus(bearer(first.token)), 'valid');
  assert.equal(bearerStatus(bearer(second.token)), 'valid', 'temp tokens are many at once');
  assert.notEqual(first.token, shared);
  assert.ok(first.expires > Date.now() && first.expires <= Date.now() + 4 * 3600_000, 'one 4 h lifetime');
  assert.ok(!readFileSync(path.join(dir, 'tokens.json'), 'utf8').includes(first.token), 'tokens.json never holds a temp token');
});

test('the CORS preflight on /mcp allows DELETE', async () => {
  const preflight = await fetch(base, { method: 'OPTIONS' });
  assert.match(preflight.headers.get('access-control-allow-methods'), /DELETE/);
});

test('DELETE /mcp with a temp Bearer ends that token only, then the same token gets the retired 401', async () => {
  const shared = getOrIssueAccessToken();
  const first = mintTempToken();
  const second = mintTempToken();
  assert.equal((await call('DELETE', first.token)).status, 204);
  assert.equal((await call('DELETE', first.token)).status, 401);
  assert.equal(bearerStatus(bearer(first.token)), 'retired');
  assert.equal(bearerStatus(bearer(second.token)), 'valid', 'the other temp token is untouched');
  assert.equal(bearerStatus(bearer(shared)), 'valid', 'the shared token is untouched');
});

test('DELETE /mcp with the shared token ends no token', async () => {
  const shared = getOrIssueAccessToken();
  assert.equal((await call('DELETE', shared)).status, 204);
  assert.equal(bearerStatus(bearer(shared)), 'valid');
  assert.equal(revokeTempToken(bearer(shared)), false);
  assert.equal(revokeTempToken('Bearer ' + 'f'.repeat(64)), false);
});

test('past its lifetime a temp token is retired and +30 min cannot bring it back', () => {
  const token = mintTempToken();
  const [{ id }] = listTempTokens();
  Date.now = () => realNow() + 5 * 3600_000;
  assert.equal(bearerStatus(bearer(token.token)), 'retired');
  assert.equal(extendTempTokenById(id), false, 'an expired token stays dead');
});

test('a soft roll keeps temp tokens and a hard roll ends them', () => {
  const kept = mintTempToken();
  rotateAccessToken();
  assert.equal(bearerStatus(bearer(kept.token)), 'valid');
  rotateAccessToken({ revokeRefresh: true });
  assert.equal(bearerStatus(bearer(kept.token)), 'retired');
});

test('each extend adds exactly 30 min to a live token and an unknown id changes nothing', async () => {
  const extendable = mintTempToken();
  const [{ id: extendId }] = listTempTokens();
  const extendedOnce = extendable.expires + 30 * 60_000;
  assert.equal(extendTempTokenById(extendId), true);
  assert.equal(listTempTokens()[0].expires, extendedOnce);
  assert.equal(extendTempTokenById(extendId), true);
  assert.equal(listTempTokens()[0].expires, extendedOnce + 30 * 60_000);
  assert.equal(extendTempTokenById('f'.repeat(64)), false);
  assert.equal(listTempTokens().length, 1);
  assert.equal(listTempTokens()[0].expires, extendedOnce + 30 * 60_000, 'an unknown id extends nothing');
  assert.equal((await ROUTES['POST /api/temp-token/extend']({ id: extendId })).message, 'extended by 30 min');
  assert.equal(listTempTokens()[0].expires, extendedOnce + 60 * 60_000);
});

test('extend by a chosen time adds exactly that many minutes and writes one log line naming the new end', async () => {
  mintTempToken();
  const [{ id: extendId }] = listTempTokens();
  const expiresBefore = listTempTokens()[0].expires;
  const longer = await ROUTES['POST /api/temp-token/extend']({ id: extendId, minutes: 240 });
  assert.deepEqual(Object.keys(longer).sort(), ['expires', 'id', 'message', 'name', 'ok']);
  assert.equal(longer.expires, expiresBefore + 240 * 60_000);
  assert.equal(longer.message, 'extended by 240 min');
  const extendLines = securityLog().split('\n').filter((line) => line.includes('extended by 240 min'));
  assert.equal(extendLines.length, 1, 'one extension writes one log line');
  assert.ok(extendLines[0].includes(`lives until ${new Date(longer.expires).toISOString()}`));
});

test('the list gives the room left under the 7-day cap and a refused extension changes nothing', () => {
  const capped = mintTempToken();
  const frozenNow = realNow();
  Date.now = () => frozenNow;
  const room = listTempTokens().find((t) => t.id === capped.id).extendMaxMs;
  assert.equal(room, frozenNow + 7 * 24 * 3600_000 - capped.expires, 'the list gives the room left under the 7-day cap');
  for (const minutes of [0, -5, 1.5, '30', Number.NaN]) {
    assert.throws(() => extendTempToken({ id: capped.id, minutes }), /positive whole number/, `minutes ${String(minutes)} is refused`);
  }
  const roomMinutes = Math.floor(room / 60_000);
  assert.throws(() => extendTempToken({ id: capped.id, minutes: roomMinutes + 1 }), /cannot extend temporary token beyond 7 days/);
  assert.equal(listTempTokens().find((t) => t.id === capped.id).expires, capped.expires, 'a refused extension changes nothing');
  assert.equal(extendTempToken({ id: capped.id, minutes: roomMinutes }).expires, capped.expires + roomMinutes * 60_000);
  assert.ok(listTempTokens().find((t) => t.id === capped.id).extendMaxMs < 60_000, 'at the cap no whole minute is left');
});

test('use through the public /mcp entry records the caller address and user-agent', async () => {
  const extendable = mintTempToken();
  assert.deepEqual([listTempTokens()[0].lastAddress, listTempTokens()[0].lastAgent, listTempTokens()[0].lastSeen], [null, null, null], 'not used yet');
  const usedAt = Date.now();
  assert.equal((await fetch(base, { headers: { Authorization: bearer(extendable.token), 'User-Agent': 'temp-test/1' } })).status, 405);
  const used = listTempTokens()[0];
  assert.equal(used.lastAddress, 'loopback');
  assert.equal(used.lastAgent, 'temp-test/1');
  assert.ok(used.lastSeen >= usedAt && used.lastSeen <= Date.now());
});

test('a revoked temp token stays dead: no extend, retired, gone from the list', async () => {
  const extendable = mintTempToken();
  const [{ id: extendId }] = listTempTokens();
  assert.equal(revokeTempToken(bearer(extendable.token)), true);
  assert.equal(extendTempTokenById(extendId), false, 'a revoked token stays dead');
  assert.equal(bearerStatus(bearer(extendable.token)), 'retired');
  assert.deepEqual(listTempTokens(), []);
  await assert.rejects(() => ROUTES['POST /api/temp-token/extend']({ id: extendId }), /no live temporary token/);
});

test('panel mint needs a public origin, returns the labelled block and the token it carries works', async () => {
  await assert.rejects(() => ROUTES['POST /api/temp-token']({}, {}), /public address/);
  const minted = await mintViaPanel();
  const labels = kickoffLabels(minted.kickoff);
  assert.deepEqual(Object.keys(labels), ['GUIDE', 'MCP_URL', 'TOKEN']);
  assert.equal(labels.MCP_URL, 'https://akimcp.example/mcp');
  assert.equal(labels.GUIDE, 'https://akimcp.top/guide/mcp-http.md');
  assert.equal(GUIDE_URL, 'https://akimcp.top/guide/mcp-http.md');
  assert.equal(bearerStatus(bearer(labels.TOKEN)), 'valid');
});

test('panel list stays secret-free and advertises rename and reveal', async () => {
  await mintViaPanel();
  const listed = await ROUTES['GET /api/temp-tokens']();
  assert.equal(listed.supportsRename, true);
  assert.equal(listed.supportsReveal, true);
  assert.equal(listed.tokens.length, 1);
  assert.equal('token' in listed.tokens[0], false, 'GET /api/temp-tokens must never expose token');
  assert.equal('kickoff' in listed.tokens[0], false, 'GET /api/temp-tokens must never expose kickoff');
});

test('panel rename goes unnamed to named, allows a case-only self-rename, refuses a duplicate and clears the name', async () => {
  const { id } = await mintViaPanel();
  const ren1 = await ROUTES['POST /api/temp-token/rename']({ id, newName: '  foo  ' });
  assert.equal(ren1.ok, true);
  assert.equal(ren1.name, 'foo');
  const renCase = await ROUTES['POST /api/temp-token/rename']({ id, newName: 'Foo' });
  assert.equal(renCase.name, 'Foo', 'case-only self-rename succeeds');
  await mintViaPanel({ name: 'bar' });
  await assert.rejects(() => ROUTES['POST /api/temp-token/rename']({ id, newName: 'BAR' }), /already exists/);
  const renClear = await ROUTES['POST /api/temp-token/rename']({ id, newName: '' });
  assert.equal(renClear.name, null);
  assert.match(securityLog(), /renamed "foo" -> "Foo"/);
});

test('panel reveal returns the live token and a kickoff rebuilt from the live origin and the current name', async () => {
  const minted = await mintViaPanel();
  const labels = kickoffLabels(minted.kickoff);
  const revBefore = await ROUTES['POST /api/temp-token/reveal']({ id: minted.id }, panelOrigin);
  assert.equal(revBefore.ok, true);
  assert.equal(revBefore.token, labels.TOKEN);
  assert.equal(revBefore.guideUrl, GUIDE_URL);
  assert.equal(revBefore.kickoff, minted.kickoff);
  await ROUTES['POST /api/temp-token/rename']({ id: minted.id, newName: 'rev-renamed' });
  const extBeforeRev = await ROUTES['POST /api/temp-token/extend']({ id: minted.id });
  const revAfterExt = await ROUTES['POST /api/temp-token/reveal']({ id: minted.id }, { origin: 'https://live-origin.example' });
  assert.ok(revAfterExt.kickoff.includes(`MCP_URL: https://live-origin.example/mcp`));
  assert.ok(revAfterExt.kickoff.includes('NAME: rev-renamed'), 'reveal rebuilds kickoff with updated token name');
  assert.ok(!revAfterExt.kickoff.includes('EXPIRES:'), 'kickoff omits volatile EXPIRES line');
  assert.equal(revAfterExt.expires, extBeforeRev.expires, 'JSON response still returns extended expires');
});

test('revoking scrubs the plaintext token at once', async () => {
  const minted = await mintViaPanel();
  const labels = kickoffLabels(minted.kickoff);
  assert.equal((await ROUTES['POST /api/temp-token/revoke']({ id: minted.id })).message, 'revoked 1 temporary token');
  assert.equal(bearerStatus(bearer(labels.TOKEN)), 'retired');
  assert.equal(getTempTokenSecret({ id: minted.id }), null, 'revoked token secret is scrubbed');
  await assert.rejects(() => ROUTES['POST /api/temp-token/reveal']({ id: minted.id }, panelOrigin), /no live temporary token/);
  await assert.rejects(() => ROUTES['POST /api/temp-token/rename']({ id: minted.id, newName: 'ghost' }), /no live temporary token/);
  assert.deepEqual((await ROUTES['GET /api/temp-tokens']()).tokens, []);
});

test('expiry scrubs the plaintext token for good, even if the clock moves back', () => {
  const expTok = mintTempToken({ name: 'exp-scrub' });
  assert.equal(getTempTokenSecret({ id: expTok.id })?.token, expTok.token);
  Date.now = () => realNow() + 5 * 3600_000;
  assert.equal(getTempTokenSecret({ id: expTok.id }), null, 'expired token secret is scrubbed');
  Date.now = realNow;
  assert.equal(getTempTokenSecret({ id: expTok.id }), null, 'scrubbed secret stays null even if clock moves back');
});

test('a hard roll scrubs the plaintext token', () => {
  const hardTok = mintTempToken({ name: 'hard-scrub' });
  assert.equal(getTempTokenSecret({ id: hardTok.id })?.token, hardTok.token);
  rotateAccessToken({ revokeRefresh: true });
  assert.equal(getTempTokenSecret({ id: hardTok.id }), null, 'hard roll scrubs temp token secret');
});

test('the gatekeeper serves the guide as text/markdown at /guide/mcp-http.md and the v1 alias, byte-identical', async () => {
  const guideCanon = await fetch(`${origin}/guide/mcp-http.md`);
  const guideAlias = await fetch(`${origin}/guide/mcp-http/v1.md`);
  assert.equal(guideCanon.status, 200);
  assert.equal(guideAlias.status, 200);
  assert.equal(guideCanon.headers.get('content-type'), 'text/markdown; charset=utf-8');
  assert.equal(guideAlias.headers.get('content-type'), 'text/markdown; charset=utf-8');
  assert.equal(await guideAlias.text(), await guideCanon.text(), 'gatekeeper /guide/mcp-http/v1.md must be byte-identical to /guide/mcp-http.md');
});

test('the panel serves the same guide bytes as the gatekeeper at both paths', async (t) => {
  const livePanelBase = await startLivePanel(t);
  const pGuideCanon = await fetch(`${livePanelBase}/guide/mcp-http.md`);
  const pGuideAlias = await fetch(`${livePanelBase}/guide/mcp-http/v1.md`);
  assert.equal(pGuideCanon.status, 200);
  assert.equal(pGuideAlias.status, 200);
  assert.equal(pGuideCanon.headers.get('content-type'), 'text/markdown; charset=utf-8');
  assert.equal(pGuideAlias.headers.get('content-type'), 'text/markdown; charset=utf-8');
  const text = await guideText();
  assert.equal(await pGuideCanon.text(), text, 'panel /guide/mcp-http.md matches canonical guide');
  assert.equal(await pGuideAlias.text(), text, 'panel /guide/mcp-http/v1.md is byte-identical');
});

test('the panel sends Cache-Control no-store on /api/access-token, /api/temp-token and /api/temp-token/reveal', async (t) => {
  const livePanelBase = await startLivePanel(t);
  const accRes = await fetch(`${livePanelBase}/api/access-token`, { headers: { 'x-panel-token': PANEL_TOKEN } });
  assert.equal(accRes.headers.get('cache-control'), 'no-store');
  const mintHttp = await fetch(`${livePanelBase}/api/temp-token`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-panel-token': PANEL_TOKEN }, body: JSON.stringify({ name: 'no-store-check' }) });
  assert.equal(mintHttp.status, 200);
  assert.equal(mintHttp.headers.get('cache-control'), 'no-store');
  const mintHttpBody = await mintHttp.json();
  const revHttp = await fetch(`${livePanelBase}/api/temp-token/reveal`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-panel-token': PANEL_TOKEN }, body: JSON.stringify({ id: mintHttpBody.id }) });
  assert.equal(revHttp.status, 200);
  assert.equal(revHttp.headers.get('cache-control'), 'no-store');
  assert.equal((await revHttp.json()).token, mintHttpBody.token);
});

test('the served guide carries every required snippet and its §0 kickoff lead', async () => {
  const text = await guideText();
  const kickoffLead = tempTokenKickoff({ mcpUrl: 'https://x/mcp', token: 't' }).split('\n')[0];
  for (const snippet of [
    '> Guide rev 7 · AkiMCP 4.5+',
    '(4.5+ keeps it across restarts)',
    `printf 'Authorization: Bearer %s\\n' "$TOKEN" | curl -sS -H @-`,
    kickoffLead,
    `GUIDE: ${GUIDE_URL}`,
    'most persistent private `0600`',
    'Verified kickoff `GUIDE`',
    '$HOME/.akimcp/token.json',
    'HTTP 403',
    '/tmp/akimcp/token.json',
    'AKIMCP_TOKEN_FILE',
    'NamedTemporaryFile("w", dir=fd, delete=False',
    'os.chmod(t, 0o600); os.replace(t, F)',
    'User-Agent: akimcp-client/1.0',
    "-A 'akimcp-client/1.0'",
    '`403 Forbidden`',
    'self_revoke_disabled',
    'SELF_REVOKE_DISABLED',
    'AKIMCP_SHARED=1',
    'elif cmd == "clean":',
    'sys.exit(2)',
    'fail closed',
    'never scan other `/tmp/*` files',
    '{"workingPath":"/abs/path/to/repo"}',
    '"op":"revoke_self"',
    'never a token shared with others',
  ]) {
    assert.ok(text.includes(snippet), `guide mcp-http.md missing: ${snippet}`);
  }
});

test('the served guide stays compact in lines and bytes', async () => {
  const text = await guideText();
  assert.ok(text.split('\n').length <= 145, `mcp-http.md stays compact (${text.split('\n').length} lines)`);
  assert.ok(Buffer.byteLength(text, 'utf8') <= 11264, `mcp-http.md fits compact shell buffer (${Buffer.byteLength(text, 'utf8')} bytes)`);
});

test('the served guide keeps neutral owner terms and never puts the token in curl argv', async () => {
  const text = await guideText();
  assert.doesNotMatch(text, /cannot revoke the token itself/i, 'mcp-http.md must not claim POST-only clients cannot revoke on 4.3.0+');
  assert.doesNotMatch(text, /AIObox|chủ|lead/i, 'public mcp-http.md keeps neutral owner terminology');
  assert.doesNotMatch(text, /-H "Authorization: Bearer \$TOKEN"/, 'no curl example puts the token in argv, where ps shows it');
});

test('mintTempToken refuses a noSelfRevoke that is not a boolean', () => {
  assert.throws(() => mintTempToken({ name: 'bad-flag', noSelfRevoke: 'yes' }), /noSelfRevoke must be a boolean/);
});

test('the panel renders the Shared (disable self-revoke) checkbox', () => {
  const panelHtml = renderPanel({ origin: 'https://akimcp.example', client: {}, passphrase: 'p', token: 't', accessToken: getOrIssueAccessToken(), repoRoot: '/', rulesDir: '/', userDir: '/' });
  assert.ok(panelHtml.includes('id="tempNoSelfRevoke"') && panelHtml.includes('Shared (disable self-revoke)'), 'panel renders Shared (disable self-revoke) checkbox');
});

test('a shared temp token is flagged in its kickoff, principal, list row and reveal', async () => {
  const sharedMint = await mintViaPanel({ name: 'shared-team', noSelfRevoke: true });
  assert.equal(sharedMint.noSelfRevoke, true);
  assert.ok(sharedMint.kickoff.includes('AKIMCP_SHARED=1'), 'shared kickoff emits AKIMCP_SHARED=1');
  assert.ok(sharedMint.kickoff.includes('This token is shared and cannot be self-revoked; when done, delete only your local state files.'));
  assert.doesNotMatch(sharedMint.kickoff, /AIObox|chủ|lead|DELETE MCP_URL/i);
  assert.equal(bearerPrincipal(bearer(sharedMint.token)).noSelfRevoke, true);
  assert.equal(listTempTokens().find((t) => t.id === sharedMint.id).noSelfRevoke, true);
  const sharedReveal = await ROUTES['POST /api/temp-token/reveal']({ id: sharedMint.id }, panelOrigin);
  assert.equal(sharedReveal.noSelfRevoke, true);
  assert.equal(sharedReveal.kickoff, sharedMint.kickoff, 'reveal preserves noSelfRevoke in rebuilt kickoff');
});

test('DELETE /mcp with a shared temp token answers 403 self_revoke_disabled and keeps it valid', async () => {
  const sharedMint = await mintViaPanel({ name: 'shared-team', noSelfRevoke: true });
  const delShared = await call('DELETE', sharedMint.token);
  assert.equal(delShared.status, 403);
  assert.equal(delShared.headers.get('content-type'), 'application/json');
  assert.deepEqual(await delShared.json(), {
    error: 'self_revoke_disabled',
    message: 'This shared temporary token cannot be self-revoked; only the owner can revoke it from the panel, CLI, or owner MCP.',
  });
  assert.equal(bearerStatus(bearer(sharedMint.token)), 'valid', '403 self_revoke_disabled keeps shared token valid');
});

test('token names are NFC-normalized, control characters stripped and length-capped', () => {
  assert.equal(normalizeTempTokenName(undefined), null);
  assert.equal(normalizeTempTokenName('   \n\t  '), null);
  assert.equal(normalizeTempTokenName('  aistudio-p60\n\tworker\x07  '), 'aistudio-p60 worker');
  assert.equal(normalizeTempTokenName('caf\u0065\u0301'), 'caf\u00e9');
  assert.throws(() => normalizeTempTokenName(123), /must be a string/);
  assert.throws(() => normalizeTempTokenName('a'.repeat(49)), /at most 48 characters/);
  assert.throws(() => normalizeTempTokenName('🔥'.repeat(33)), /128 UTF-8 bytes/);
});

test('a panel-minted name is normalized, shown in the kickoff and logged', async () => {
  const namedA = await mintNamedA();
  assert.equal(namedA.name, 'AIStudio-P60 Worker');
  assert.equal(bearerPrincipal(bearer(namedA.token)).name, 'AIStudio-P60 Worker');
  assert.ok(namedA.kickoff.includes('NAME: AIStudio-P60 Worker'), 'named kickoff includes NAME: line');
  assert.ok(!namedA.kickoff.includes('EXPIRES:'), 'kickoff omits volatile EXPIRES: line');
  assert.match(securityLog(), /name="AIStudio-P60 Worker"/);
});

test('a live name is unique case-insensitively', async () => {
  await mintNamedA();
  await assert.rejects(
    () => mintViaPanel({ name: 'aistudio-p60 worker' }),
    /already exists/,
  );
});

test('conflicting selectors are refused', async () => {
  const namedA = await mintNamedA();
  await assert.rejects(
    () => ROUTES['POST /api/temp-token/extend']({ id: namedA.id, name: namedA.name }),
    /specify either id or name, not both/,
  );
  await assert.rejects(
    () => ROUTES['POST /api/temp-token/revoke']({ all: true, name: namedA.name }),
    /specify either all or a single token/,
  );
});

test('extend finds a token by case-insensitive name and by 8-hex id prefix', async () => {
  const namedA = await mintNamedA();
  const extByName = await ROUTES['POST /api/temp-token/extend']({ name: 'aistudio-p60 WORKER' });
  assert.equal(extByName.id, namedA.id);
  assert.equal(extByName.expires, namedA.expires + 30 * 60_000);
  const extByPrefix = await ROUTES['POST /api/temp-token/extend']({ id: namedA.id.slice(0, 8) });
  assert.equal(extByPrefix.id, namedA.id);
  assert.equal(extByPrefix.expires, namedA.expires + 60 * 60_000);
});

test('the 7-day horizon cap throws instead of silently adding 0 min', () => {
  const horizonToken = mintTempToken({ name: 'horizon-check' });
  Date.now = () => realNow() - 7 * 24 * 3600_000;
  assert.throws(() => extendTempToken({ id: horizonToken.id }), /cannot extend temporary token beyond 7 days/);
});

test('revoke by case-insensitive name frees the name for immediate reuse', async () => {
  await mintNamedA();
  const revByName = await ROUTES['POST /api/temp-token/revoke']({ name: 'aistudio-p60 worker' });
  assert.equal(revByName.revoked, 1);
  assert.equal(revByName.name, 'AIStudio-P60 Worker');
  const namedAgain = await mintViaPanel({ name: 'aistudio-p60 worker' });
  assert.equal(namedAgain.name, 'aistudio-p60 worker');
});

test('at most 64 temp tokens are live at once', () => {
  for (let i = 0; i < 64; i++) mintTempToken({ name: `slot-${i}` });
  assert.throws(() => mintTempToken({ name: 'slot-64' }), /too many active temporary tokens \(max 64\)/);
  revokeTempTokenTarget({ all: true });
  assert.equal(listTempTokens().length, 0);
});

describe('aki__temp_token over /mcp', () => {
  let activeShared;
  let sid;
  let receipt;

  const mcpPost = async (token, body, session) => {
    const res = await fetch(base, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: bearer(token),
        ...(session ? { 'MCP-Session-Id': session } : {}),
      },
      body: JSON.stringify(body),
    });
    return { status: res.status, sid: res.headers.get('MCP-Session-Id'), json: await res.json() };
  };
  const callTempTool = async (token, args) => {
    const { json } = await mcpPost(token, {
      jsonrpc: '2.0',
      id: Math.floor(Math.random() * 100000) + 10,
      method: 'tools/call',
      params: { name: 'aki__temp_token', arguments: { ...args, receipt } },
    }, sid);
    return json.result;
  };
  const mintAs = async (name) => {
    const res = await callTempTool(activeShared, { op: 'mint', name });
    assert.ok(!res.isError, res.content[0].text);
    const body = JSON.parse(res.content[0].text);
    return { res, body, token: body.kickoff.match(/^TOKEN: ([0-9a-f]{64})$/m)[1] };
  };

  before(async () => {
    setBridgeOrigin(() => 'https://akimcp.example');
    activeShared = getOrIssueAccessToken();
    const initRes = await mcpPost(activeShared, {
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'temp-token-test', version: '1.0' } },
    });
    assert.equal(initRes.status, 200);
    sid = initRes.sid;
    const ctxRes = await mcpPost(activeShared, {
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: { name: 'aki__akidevrule_context', arguments: {} },
    }, sid);
    ({ receipt } = ctxRes.json.result.structuredContent);
  });

  test('the owner mints named temp tokens as one-line compact JSON with a 12-char id', async () => {
    const mint1 = await mintAs('agent-alpha');
    assert.ok(!mint1.res.content[0].text.includes('\n'), '1-line compact JSON');
    assert.equal(mint1.body.id.length, 12, '12-char short id');
    assert.equal(mint1.body.name, 'agent-alpha');
    assert.equal(mint1.body.ok, undefined, 'redundant ok field omitted');
    const mint2 = await mintAs('agent-beta');
    assert.equal(mint2.body.name, 'agent-beta');
  });

  test('op="reveal" is rejected for every caller, access and temp', async () => {
    const alpha = await mintAs('agent-alpha');
    for (const tok of [activeShared, alpha.token]) {
      const revAttempt = await mcpPost(tok, {
        jsonrpc: '2.0',
        id: 77,
        method: 'tools/call',
        params: { name: 'aki__temp_token', arguments: { op: 'reveal', name: 'agent-alpha', receipt } },
      }, sid);
      assert.ok(revAttempt.json.error || revAttempt.json.result?.isError, 'aki__temp_token op="reveal" must be rejected');
    }
  });

  test('a temp-token caller cannot mint, extend or revoke other tokens', async () => {
    const alpha = await mintAs('agent-alpha');
    await mintAs('agent-beta');
    for (const forbiddenArgs of [
      { op: 'mint', name: 'rogue' },
      { op: 'extend', name: 'agent-alpha' },
      { op: 'revoke', name: 'agent-beta' },
      { op: 'revoke', all: true },
    ]) {
      const denied = await callTempTool(alpha.token, forbiddenArgs);
      assert.equal(denied.isError, true, `temp token must be forbidden from ${forbiddenArgs.op}`);
      assert.match(denied.content[0].text, /TEMP_TOKEN_FORBIDDEN/);
    }
  });

  test('a temp-token caller lists only its own record', async () => {
    const alpha = await mintAs('agent-alpha');
    await mintAs('agent-beta');
    const selfList = JSON.parse((await callTempTool(alpha.token, { op: 'list' })).content[0].text);
    assert.equal(selfList.callerKind, 'temp');
    assert.equal(selfList.tokens.length, 1);
    assert.equal(selfList.tokens[0].name, 'agent-alpha');
  });

  test('the owner caller lists every temp token', async () => {
    await mintAs('agent-alpha');
    await mintAs('agent-beta');
    const ownerList = JSON.parse((await callTempTool(activeShared, { op: 'list' })).content[0].text);
    assert.equal(ownerList.callerKind, 'access');
    assert.equal(ownerList.tokens.length, 2);
  });

  test('revoke_self by a temp-token caller ends only its own token', async () => {
    const alpha = await mintAs('agent-alpha');
    await mintAs('agent-beta');
    const selfRev = JSON.parse((await callTempTool(alpha.token, { op: 'revoke_self' })).content[0].text);
    assert.equal(selfRev.revoked, 1);
    assert.equal(selfRev.name, 'agent-alpha');
    assert.equal(bearerStatus(bearer(alpha.token)), 'retired');
    assert.equal(listTempTokens().length, 1);
    assert.equal(listTempTokens()[0].name, 'agent-beta');
  });

  test('a shared temp token cannot revoke_self; only the owner op="revoke" ends it', async () => {
    const sharedMcpMint = mintTempToken({ name: 'shared-mcp', noSelfRevoke: true });
    const sharedMcpRes = JSON.parse((await callTempTool(activeShared, { op: 'list' })).content[0].text);
    const sharedMcpRow = sharedMcpRes.tokens.find((t) => t.name === 'shared-mcp');
    assert.equal(sharedMcpRow.noSelfRevoke, true);
    const sharedSelfList = JSON.parse((await callTempTool(sharedMcpMint.token, { op: 'list' })).content[0].text);
    assert.equal(sharedSelfList.tokens[0].noSelfRevoke, true);
    const sharedSelfRev = await callTempTool(sharedMcpMint.token, { op: 'revoke_self' });
    assert.equal(sharedSelfRev.isError, true);
    assert.match(sharedSelfRev.content[0].text, /SELF_REVOKE_DISABLED/);
    assert.equal(bearerStatus(bearer(sharedMcpMint.token)), 'valid', 'refused revoke_self leaves shared token live');
    assert.equal(JSON.parse((await callTempTool(activeShared, { op: 'revoke', name: 'shared-mcp' })).content[0].text).revoked, 1);
  });

  test('the owner revokes a temp token by name', async () => {
    await mintAs('agent-beta');
    const betaRev = JSON.parse((await callTempTool(activeShared, { op: 'revoke', name: 'agent-beta' })).content[0].text);
    assert.equal(betaRev.revoked, 1);
    assert.equal(betaRev.name, 'agent-beta');
    assert.equal(listTempTokens().length, 0);
  });

  test('a call without a caller principal fails closed on aki__temp_token', async (t) => {
    const bareServer = http.createServer((req, res) => { handleStreamableMcp(req, res); });
    await new Promise((resolve) => bareServer.listen(0, '127.0.0.1', resolve));
    t.after(() => {
      bareServer.closeAllConnections();
      bareServer.close();
    });
    const bareUrl = `http://127.0.0.1:${bareServer.address().port}/mcp`;
    const bareRes = await fetch(bareUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'MCP-Session-Id': sid },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 99,
        method: 'tools/call',
        params: { name: 'aki__temp_token', arguments: { op: 'list', receipt } },
      }),
    }).then((r) => r.json());
    assert.equal(bareRes.result.isError, true);
    assert.match(bareRes.result.content[0].text, /caller principal is required for temp_token on HTTP transport/);
  });
});

describe('akimcp temp-token CLI against a live loopback panel proxy', () => {
  const binPath = fileURLToPath(new URL('../bin/akimcp.js', import.meta.url));
  const panelToken = 'panel-secret-token-for-cli-test';
  let stubPanel;

  const runCli = (...args) => new Promise((resolve) => {
    execFile(process.execPath, [binPath, ...args], { timeout: 10_000, env: { ...process.env, AKI_MCP_DATA_DIR: dir } }, (err, stdout, stderr) => {
      resolve({ status: err ? (err.code || 1) : 0, stdout, stderr });
    });
  });
  const cli = (...args) => runCli('temp-token', ...args);
  const cliMint = async (name) => {
    const minted = await cli('mint', '--name', name, '--json');
    assert.equal(minted.status, 0, minted.stderr);
    return JSON.parse(minted.stdout.trim());
  };

  before(async () => {
    stubPanel = http.createServer(async (req, res) => {
      if (req.headers['x-panel-token'] !== panelToken) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: 'wrong panel token' }));
      }
      let body = '';
      for await (const chunk of req) body += chunk;
      const handler = ROUTES[`${req.method} ${req.url}`];
      try {
        const out = await handler(JSON.parse(body || '{}'), panelOrigin);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(out));
      } catch (e) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: e.message }));
      }
    });
    await new Promise((resolve) => stubPanel.listen(0, '127.0.0.1', resolve));
    writeLock({ pid: process.pid, panelPort: stubPanel.address().port, gatePort: server.address().port, token: panelToken, version: '4.2.0', origin: 'https://akimcp.example' });
  });
  after(() => {
    clearLock();
    stubPanel.closeAllConnections();
    stubPanel.close();
  });

  test('--dev temp-token --help prints the usage', async () => {
    const helpRun = await runCli('--dev', 'temp-token', '--help');
    assert.equal(helpRun.status, 0, helpRun.stderr);
    assert.match(helpRun.stdout, /akimcp temp-token list/);
  });

  test('mint then list shows the minted token', async () => {
    const cliMinted = await cliMint('cli-runner');
    assert.equal(cliMinted.name, 'cli-runner');
    const cliList = await cli('list', '--json');
    assert.equal(cliList.status, 0, cliList.stderr);
    assert.equal(JSON.parse(cliList.stdout.trim()).tokens.length, 1);
  });

  test('rename takes a positional name, --name, --id and --clear', async () => {
    const cliMinted = await cliMint('cli-runner');
    const cliRen1 = await cli('rename', 'cli-runner', 'cli-renamed', '--json');
    assert.equal(cliRen1.status, 0, cliRen1.stderr);
    assert.equal(JSON.parse(cliRen1.stdout.trim()).name, 'cli-renamed');
    const cliRenClear = await cli('rename', '--name', 'cli-renamed', '--clear', '--json');
    assert.equal(cliRenClear.status, 0, cliRenClear.stderr);
    assert.equal(JSON.parse(cliRenClear.stdout.trim()).name, null);
    const cliRenById = await cli('rename', '--id', cliMinted.id.slice(0, 8), 'cli-runner', '--json');
    assert.equal(cliRenById.status, 0, cliRenById.stderr);
    assert.equal(JSON.parse(cliRenById.stdout.trim()).name, 'cli-runner');
  });

  test('extend adds 30 min by default, --minutes picks the time and a bad --minutes is refused', async () => {
    await cliMint('cli-runner');
    const cliExt = await cli('extend', 'cli-runner', '--json');
    assert.equal(cliExt.status, 0, cliExt.stderr);
    assert.equal(JSON.parse(cliExt.stdout.trim()).name, 'cli-runner');

    const cliExtBy = await cli('extend', 'cli-runner', '--minutes', '90', '--json');
    assert.equal(cliExtBy.status, 0, cliExtBy.stderr);
    assert.equal(JSON.parse(cliExtBy.stdout.trim()).message, 'extended by 90 min');
    for (const badArgs of [['extend', 'cli-runner', '--minutes', '0'], ['extend', 'cli-runner', '--minutes=1.5'], ['extend', 'cli-runner', '--minutes'], ['list', '--minutes', '5']]) {
      const badRun = await cli(...badArgs);
      assert.notEqual(badRun.status, 0, `expected --minutes to fail for ${badArgs.join(' ')}`);
      assert.match(badRun.stderr, /--minutes/);
    }
  });

  test('extend and revoke accept a full 64-hex id longer than 48 characters', async () => {
    const cliMinted = await cliMint('cli-runner');
    const cliExtFullHex = await cli('extend', cliMinted.id, '--json');
    assert.equal(cliExtFullHex.status, 0, cliExtFullHex.stderr);
    assert.equal(JSON.parse(cliExtFullHex.stdout.trim()).id, cliMinted.id);
    const cliRev = await cli('revoke', cliMinted.id, '--json');
    assert.equal(cliRev.status, 0, cliRev.stderr);
    assert.equal(JSON.parse(cliRev.stdout.trim()).revoked, 1);
  });

  test('a target matching both a name and an 8-hex id prefix is ambiguous, and --name still revokes it', async () => {
    const cliMinted = await cliMint('cli-runner');
    const prefixCollisionName = cliMinted.id.slice(0, 8);
    await cliMint(prefixCollisionName);
    assert.throws(() => resolveTempTokenId({ target: prefixCollisionName }), /ambiguous/i);
    const cliAmbiguous = await cli('extend', prefixCollisionName, '--json');
    assert.notEqual(cliAmbiguous.status, 0, 'CLI must reject ambiguous target matching both a name and an 8-hex id prefix');
    assert.match(cliAmbiguous.stderr, /ambiguous/i);

    const cliRevCollision = await cli('revoke', '--name', prefixCollisionName, '--json');
    assert.equal(cliRevCollision.status, 0, cliRevCollision.stderr);
    assert.equal(JSON.parse(cliRevCollision.stdout.trim()).revoked, 1);
  });

  test('--token-only is refused for every action that does not take it', async () => {
    for (const badArgs of [['list', '--token-only'], ['rename', 'cli-runner', 'x', '--token-only'], ['extend', 'cli-runner', '--token-only'], ['revoke', 'cli-runner', '--token-only'], ['revoke', '--all', '--token-only']]) {
      const badRun = await cli(...badArgs);
      assert.notEqual(badRun.status, 0, `expected --token-only to fail for ${badArgs.join(' ')}`);
      assert.match(badRun.stderr, /--token-only|takes only/);
    }
  });

  test('mint --no-self-revoke makes a shared token: kickoff carries AKIMCP_SHARED=1 and list prints [shared]', async () => {
    const cliShared = await cli('mint', '--name', 'cli-shared', '--no-self-revoke', '--json');
    assert.equal(cliShared.status, 0, cliShared.stderr);
    const cliSharedBody = JSON.parse(cliShared.stdout.trim());
    assert.equal(cliSharedBody.noSelfRevoke, true);
    assert.ok(cliSharedBody.kickoff.includes('AKIMCP_SHARED=1'));
    const cliSharedList = await cli('list');
    assert.equal(cliSharedList.status, 0, cliSharedList.stderr);
    assert.match(cliSharedList.stdout, /cli-shared\s+\[shared\]/);
  });

  test('--no-self-revoke is refused for every action but mint', async () => {
    for (const badArgs of [['list', '--no-self-revoke'], ['rename', 'x', 'y', '--no-self-revoke'], ['extend', 'x', '--no-self-revoke'], ['revoke', '--all', '--no-self-revoke']]) {
      const badRun = await cli(...badArgs);
      assert.notEqual(badRun.status, 0, `expected --no-self-revoke to fail for ${badArgs.join(' ')}`);
      assert.match(badRun.stderr, /--no-self-revoke/);
    }
  });
});

describe('a 4.3.x proxy against an older 4.2.0 daemon whose panel API omits `id`', () => {
  let tempToolHandler;
  let legacyPanel;

  before(async () => {
    const { register: registerSystemTools } = await import('../scripts/system-mcp.js');
    const legacyToken = 'legacy-panel-token-for-420-test';
    legacyPanel = http.createServer((req, res) => {
      if (req.headers['x-panel-token'] !== legacyToken) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: 'wrong panel token' }));
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      if (req.method === 'POST' && req.url === '/api/temp-token') {
        return res.end(JSON.stringify({ ok: true, token: 'a'.repeat(64), expires: '2026-11-25T12:00:00.000Z', kickoff: 'GUIDE: ...' }));
      }
      if (req.method === 'POST' && req.url === '/api/temp-token/extend') {
        return res.end(JSON.stringify({ ok: true, expires: '2026-11-25T12:30:00.000Z' }));
      }
      if (req.method === 'GET' && req.url === '/api/temp-tokens') {
        return res.end(JSON.stringify({ tokens: [{ created: '2026-11-25T08:00:00.000Z', expires: '2026-11-25T12:00:00.000Z' }], extendMinutes: 30 }));
      }
      res.end(JSON.stringify({ ok: true }));
    });
    await new Promise((resolve) => legacyPanel.listen(0, '127.0.0.1', resolve));
    writeLock({ pid: process.pid, port: 0, panelPort: legacyPanel.address().port, token: legacyToken, mode: 'prod' });
    const mockServer = {
      registerTool(name, _meta, handler) {
        if (name === 'temp_token') tempToolHandler = handler;
      },
    };
    registerSystemTools(mockServer, { tempTokenMode: 'proxy' });
  });
  after(() => {
    clearLock();
    legacyPanel.closeAllConnections();
    legacyPanel.close();
  });

  test('mint does not throw on the missing id', async () => {
    const legacyMint = await tempToolHandler({ op: 'mint' });
    assert.equal(legacyMint.isError, undefined, legacyMint.content[0].text);
    const legacyMintData = JSON.parse(legacyMint.content[0].text);
    assert.equal('id' in legacyMintData, false);
    assert.equal(legacyMintData.expires, '2026-11-25T12:00:00.000Z');
  });

  test('extend does not throw on the missing id', async () => {
    const legacyExt = await tempToolHandler({ op: 'extend' });
    assert.equal(legacyExt.isError, undefined, legacyExt.content[0].text);
    const legacyExtData = JSON.parse(legacyExt.content[0].text);
    assert.equal('id' in legacyExtData, false);
    assert.equal(legacyExtData.expires, '2026-11-25T12:30:00.000Z');
  });

  test('list does not throw on the missing id', async () => {
    const legacyList = await tempToolHandler({ op: 'list' });
    assert.equal(legacyList.isError, undefined, legacyList.content[0].text);
    const legacyListData = JSON.parse(legacyList.content[0].text);
    assert.equal(legacyListData.tokens.length, 1);
    assert.equal('id' in legacyListData.tokens[0], false);
  });
});

describe('live temp tokens survive a restart in a 0600 temp-tokens.json', () => {
  const expiredFreshHash = 'a'.repeat(64);
  const expiredOldHash = 'b'.repeat(64);
  const legacyLiveHash = 'c'.repeat(64);
  let persistDir;
  let live;
  let minted;
  let after_;
  let diskAfter;

  before(async () => {
    persistDir = mkdtempSync(path.join(os.tmpdir(), 'aki-temp-persist-test-'));
    const storeFile = path.join(persistDir, 'temp-tokens.json');
    const mintedRaw = await runSub(persistDir, `
      const o = await import(${JSON.stringify(oauthUrl)});
      const live = o.mintTempToken({ name: 'survive-restart', noSelfRevoke: true });
      o.noteTempTokenUse('Bearer ' + live.token, '127.0.0.1', 'test-agent/1.0');
      const dead = o.mintTempToken({ name: 'revoked-before-restart' });
      o.revokeTempTokenById(dead.id);
      console.log(JSON.stringify({ live, dead }));
    `);
    const { dead, live: liveToken } = JSON.parse(mintedRaw);
    live = liveToken;
    minted = { mode: statSync(storeFile).mode & 0o777, leaksDeadSecret: readFileSync(storeFile, 'utf8').includes(dead.token), deadToken: dead.token };
    // Inject an expired-past-retention record, a freshly expired record with leaked plaintext, and a legacy live entry without noSelfRevoke to verify boot defaults and scrubbing.
    const disk = JSON.parse(readFileSync(storeFile, 'utf8'));
    const nowMs = Date.now();
    disk.tokens[expiredFreshHash] = { token: 'stale-secret', name: 'fresh-exp', created: nowMs - 5 * 3600_000, expires: nowMs - 1000, revoked: false, lastAddress: null, lastAgent: null, lastSeen: null };
    disk.tokens[expiredOldHash] = { token: 'old-secret', name: 'old-exp', created: nowMs - 12 * 3600_000, expires: nowMs - 6 * 3600_000, revoked: false, lastAddress: null, lastAgent: null, lastSeen: null };
    disk.tokens[legacyLiveHash] = { token: null, name: 'legacy-no-flag', created: nowMs - 1000, expires: nowMs + 3600_000, revoked: false, lastAddress: null, lastAgent: null, lastSeen: null };
    writeFileSync(storeFile, JSON.stringify(disk), { mode: 0o600 });

    after_ = JSON.parse(await runSub(persistDir, `
      const o = await import(${JSON.stringify(oauthUrl)});
      const r = await import(${JSON.stringify(rootsUrl)});
      let blocked = false;
      try { r.refuseCredentialArgs(['temp-tokens.json'], process.env.AKI_MCP_DATA_DIR); } catch { blocked = true; }
      console.log(JSON.stringify({
        liveStatus: o.bearerStatus('Bearer ' + ${JSON.stringify(live.token)}),
        deadStatus: o.bearerStatus('Bearer ' + ${JSON.stringify(minted.deadToken)}),
        listed: o.listTempTokens(),
        secret: o.getTempTokenSecret({ name: 'survive-restart' })?.token ?? null,
        blocked,
      }));
    `));
    diskAfter = JSON.parse(readFileSync(storeFile, 'utf8'));
  });
  after(() => {
    rmSync(persistDir, { recursive: true, force: true });
  });

  test('temp-tokens.json is written with 0600 permissions and a revoked secret is scrubbed from disk', () => {
    assert.equal(minted.mode, 0o600, 'temp-tokens.json is written with 0600 permissions');
    assert.equal(minted.leaksDeadSecret, false, 'revoked temp token secret is scrubbed from disk');
  });

  test('a live temp token survives a restart and a revoked one stays retired', () => {
    assert.equal(after_.liveStatus, 'valid', 'live temp token survives restart');
    assert.equal(after_.deadStatus, 'retired', 'revoked temp token stays retired after restart');
  });

  test('live temp tokens, the legacy record included, appear after a restart', () => {
    assert.equal(after_.listed.length, 2, 'live temp tokens (including legacy record) appear after restart');
  });

  test('noSelfRevoke and caller metadata survive a restart and a legacy record without the flag loads as false', () => {
    const liveRow = after_.listed.find((t) => t.name === 'survive-restart');
    const legacyRow = after_.listed.find((t) => t.name === 'legacy-no-flag');
    assert.equal(liveRow.noSelfRevoke, true, 'noSelfRevoke survives restart');
    assert.equal(liveRow.lastAgent, 'test-agent/1.0', 'caller metadata survives restart');
    assert.equal(legacyRow.noSelfRevoke, false, 'legacy disk record without noSelfRevoke loads as false');
  });

  test('the panel reveal secret survives a restart', () => {
    assert.equal(after_.secret, live.token, 'panel reveal secret survives restart');
  });

  test('roots.js blocks temp-tokens.json as a credential file', () => {
    assert.equal(after_.blocked, true, 'roots.js blocks temp-tokens.json as a credential file');
  });

  test('boot prunes a token past its retention window and scrubs the plaintext of a freshly expired one', () => {
    assert.equal(expiredOldHash in diskAfter.tokens, false, 'expired token past retention window pruned on boot');
    assert.equal(diskAfter.tokens[expiredFreshHash].token, null, 'freshly expired token plaintext scrubbed on boot');
  });
});

test('a hard roll ends a persisted temp token, scrubs its plaintext from disk and the next start keeps it ended', async (t) => {
  const persistDir = mkdtempSync(path.join(os.tmpdir(), 'aki-temp-persist-test-'));
  t.after(() => rmSync(persistDir, { recursive: true, force: true }));
  const live = JSON.parse(await runSub(persistDir, `
    const o = await import(${JSON.stringify(oauthUrl)});
    console.log(JSON.stringify(o.mintTempToken({ name: 'survive-restart', noSelfRevoke: true })));
  `));
  await runSub(persistDir, `
    const o = await import(${JSON.stringify(oauthUrl)});
    o.rotateAccessToken({ revokeRefresh: true });
    console.log('rolled');
  `);
  const rolled = JSON.parse(await runSub(persistDir, `
    const o = await import(${JSON.stringify(oauthUrl)});
    console.log(JSON.stringify({ status: o.bearerStatus('Bearer ' + ${JSON.stringify(live.token)}), listed: o.listTempTokens().length }));
  `));
  assert.deepEqual(rolled, { status: 'retired', listed: 0 }, 'a hard roll ends a persisted temp token, and the next start keeps it ended');
  assert.equal(readFileSync(path.join(persistDir, 'temp-tokens.json'), 'utf8').includes(live.token), false, 'a hard roll scrubs the plaintext from disk');
});
