#!/usr/bin/env node
import './setup.js';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { once } from 'node:events';
import os from 'node:os';
import path from 'node:path';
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

try {
  const shared = getOrIssueAccessToken();
  const first = mintTempToken();
  const second = mintTempToken();
  assert.equal(bearerStatus(bearer(first.token)), 'valid');
  assert.equal(bearerStatus(bearer(second.token)), 'valid', 'temp tokens are many at once');
  assert.notEqual(first.token, shared);
  assert.ok(first.expires > Date.now() && first.expires <= Date.now() + 4 * 3600_000, 'one 4 h lifetime');
  assert.ok(!readFileSync(path.join(dir, 'tokens.json'), 'utf8').includes(first.token), 'tokens.json never holds a temp token');

  // Self-revoke over the wire: DELETE with the temp Bearer ends that token only, then the same token gets the retired 401.
  const preflight = await fetch(base, { method: 'OPTIONS' });
  assert.match(preflight.headers.get('access-control-allow-methods'), /DELETE/);
  assert.equal((await call('DELETE', first.token)).status, 204);
  assert.equal((await call('DELETE', first.token)).status, 401);
  assert.equal(bearerStatus(bearer(first.token)), 'retired');
  assert.equal(bearerStatus(bearer(second.token)), 'valid', 'the other temp token is untouched');
  assert.equal(bearerStatus(bearer(shared)), 'valid', 'the shared token is untouched');

  // A shared-token DELETE behaves as before: it ends no token.
  assert.equal((await call('DELETE', shared)).status, 204);
  assert.equal(bearerStatus(bearer(shared)), 'valid');
  assert.equal(revokeTempToken(bearer(shared)), false);
  assert.equal(revokeTempToken('Bearer ' + 'f'.repeat(64)), false);

  // Expiry: past its lifetime a temp token is retired, not valid, and +30 min cannot bring it back before it is pruned.
  const [{ id: secondId }] = listTempTokens();
  Date.now = () => realNow() + 5 * 3600_000;
  assert.equal(bearerStatus(bearer(second.token)), 'retired');
  assert.equal(extendTempTokenById(secondId), false, 'an expired token stays dead');
  Date.now = realNow;

  // Soft roll keeps temp tokens; hard roll ends them.
  const kept = mintTempToken();
  rotateAccessToken();
  assert.equal(bearerStatus(bearer(kept.token)), 'valid');
  rotateAccessToken({ revokeRefresh: true });
  assert.equal(bearerStatus(bearer(kept.token)), 'retired');

  // Extend: each call adds exactly 30 min to a live token; a revoked or unknown id changes nothing.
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

  // Extend by a chosen time: one call adds exactly `minutes` and writes one log line naming the new end; the list says how much room is left under the 7-day cap, and a refusal changes nothing.
  const expiresBefore = listTempTokens()[0].expires;
  const longer = await ROUTES['POST /api/temp-token/extend']({ id: extendId, minutes: 240 });
  assert.deepEqual(Object.keys(longer).sort(), ['expires', 'id', 'message', 'name', 'ok']);
  assert.equal(longer.expires, expiresBefore + 240 * 60_000);
  assert.equal(longer.message, 'extended by 240 min');
  const extendLines = readFileSync(path.join(dir, 'security.log'), 'utf8').split('\n').filter((line) => line.includes('extended by 240 min'));
  assert.equal(extendLines.length, 1, 'one extension writes one log line');
  assert.ok(extendLines[0].includes(`lives until ${new Date(longer.expires).toISOString()}`));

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
  Date.now = realNow;
  revokeTempTokenTarget({ id: capped.id });

  // Use is recorded through the public /mcp entry with the caller facts the callers list derives: address and user-agent.
  assert.deepEqual([listTempTokens()[0].lastAddress, listTempTokens()[0].lastAgent, listTempTokens()[0].lastSeen], [null, null, null], 'not used yet');
  const usedAt = Date.now();
  assert.equal((await fetch(base, { headers: { Authorization: bearer(extendable.token), 'User-Agent': 'temp-test/1' } })).status, 405);
  const used = listTempTokens()[0];
  assert.equal(used.lastAddress, 'loopback');
  assert.equal(used.lastAgent, 'temp-test/1');
  assert.ok(used.lastSeen >= usedAt && used.lastSeen <= Date.now());

  assert.equal(revokeTempToken(bearer(extendable.token)), true);
  assert.equal(extendTempTokenById(extendId), false, 'a revoked token stays dead');
  assert.equal(bearerStatus(bearer(extendable.token)), 'retired');
  assert.deepEqual(listTempTokens(), []);
  await assert.rejects(() => ROUTES['POST /api/temp-token/extend']({ id: extendId }), /no live temporary token/);

  // Panel mint: needs a public origin, returns the labelled block, and the token it carries works.
  await assert.rejects(() => ROUTES['POST /api/temp-token']({}, {}), /public address/);
  const minted = await ROUTES['POST /api/temp-token']({}, { origin: 'https://akimcp.example' });
  const labels = Object.fromEntries(minted.kickoff.split('\n').filter((line) => /^[A-Z_]+: /.test(line)).map((line) => line.split(': ')));
  assert.deepEqual(Object.keys(labels), ['GUIDE', 'MCP_URL', 'TOKEN']);
  assert.equal(labels.MCP_URL, 'https://akimcp.example/mcp');
  assert.equal(labels.GUIDE, 'https://akimcp.top/guide/mcp-http.md');
  assert.equal(GUIDE_URL, 'https://akimcp.top/guide/mcp-http.md');
  assert.equal(bearerStatus(bearer(labels.TOKEN)), 'valid');

  // Panel list stays strictly secret-free and advertises rename/reveal capabilities.
  const listed = await ROUTES['GET /api/temp-tokens']();
  assert.equal(listed.supportsRename, true);
  assert.equal(listed.supportsReveal, true);
  assert.equal(listed.tokens.length, 1);
  assert.equal('token' in listed.tokens[0], false, 'GET /api/temp-tokens must never expose token');
  assert.equal('kickoff' in listed.tokens[0], false, 'GET /api/temp-tokens must never expose kickoff');

  // Panel rename: unnamed -> named -> case-only rename -> duplicate refused -> clear name.
  const ren1 = await ROUTES['POST /api/temp-token/rename']({ id: listed.tokens[0].id, newName: '  foo  ' });
  assert.equal(ren1.ok, true);
  assert.equal(ren1.name, 'foo');
  const renCase = await ROUTES['POST /api/temp-token/rename']({ id: listed.tokens[0].id, newName: 'Foo' });
  assert.equal(renCase.name, 'Foo', 'case-only self-rename succeeds');
  const peer = await ROUTES['POST /api/temp-token']({ name: 'bar' }, { origin: 'https://akimcp.example' });
  await assert.rejects(() => ROUTES['POST /api/temp-token/rename']({ id: listed.tokens[0].id, newName: 'BAR' }), /already exists/);
  const renClear = await ROUTES['POST /api/temp-token/rename']({ id: listed.tokens[0].id, newName: '' });
  assert.equal(renClear.name, null);
  assert.match(readFileSync(path.join(dir, 'security.log'), 'utf8'), /renamed "foo" -> "Foo"/);
  await ROUTES['POST /api/temp-token/revoke']({ id: peer.id });

  // Panel reveal: returns live token + dynamically rebuilt kickoff reflecting live origin and updated name; scrubbed on revoke/expiry/hard-roll.
  const revBefore = await ROUTES['POST /api/temp-token/reveal']({ id: listed.tokens[0].id }, { origin: 'https://akimcp.example' });
  assert.equal(revBefore.ok, true);
  assert.equal(revBefore.token, labels.TOKEN);
  assert.equal(revBefore.guideUrl, GUIDE_URL);
  assert.equal(revBefore.kickoff, minted.kickoff);
  await ROUTES['POST /api/temp-token/rename']({ id: listed.tokens[0].id, newName: 'rev-renamed' });
  const extBeforeRev = await ROUTES['POST /api/temp-token/extend']({ id: listed.tokens[0].id });
  const revAfterExt = await ROUTES['POST /api/temp-token/reveal']({ id: listed.tokens[0].id }, { origin: 'https://live-origin.example' });
  assert.ok(revAfterExt.kickoff.includes(`MCP_URL: https://live-origin.example/mcp`));
  assert.ok(revAfterExt.kickoff.includes('NAME: rev-renamed'), 'reveal rebuilds kickoff with updated token name');
  assert.ok(!revAfterExt.kickoff.includes('EXPIRES:'), 'kickoff omits volatile EXPIRES line');
  assert.equal(revAfterExt.expires, extBeforeRev.expires, 'JSON response still returns extended expires');

  // Revoking scrubs the plaintext token at once.
  assert.equal((await ROUTES['POST /api/temp-token/revoke']({ id: listed.tokens[0].id })).message, 'revoked 1 temporary token');
  assert.equal(bearerStatus(bearer(labels.TOKEN)), 'retired');
  assert.equal(getTempTokenSecret({ id: listed.tokens[0].id }), null, 'revoked token secret is scrubbed');
  await assert.rejects(() => ROUTES['POST /api/temp-token/reveal']({ id: listed.tokens[0].id }, { origin: 'https://akimcp.example' }), /no live temporary token/);
  await assert.rejects(() => ROUTES['POST /api/temp-token/rename']({ id: listed.tokens[0].id, newName: 'ghost' }), /no live temporary token/);
  assert.deepEqual((await ROUTES['GET /api/temp-tokens']()).tokens, []);

  // Expiry and hard roll also scrub the plaintext token.
  const expTok = mintTempToken({ name: 'exp-scrub' });
  assert.equal(getTempTokenSecret({ id: expTok.id })?.token, expTok.token);
  Date.now = () => realNow() + 5 * 3600_000;
  assert.equal(getTempTokenSecret({ id: expTok.id }), null, 'expired token secret is scrubbed');
  Date.now = realNow;
  assert.equal(getTempTokenSecret({ id: expTok.id }), null, 'scrubbed secret stays null even if clock moves back');
  const hardTok = mintTempToken({ name: 'hard-scrub' });
  assert.equal(getTempTokenSecret({ id: hardTok.id })?.token, hardTok.token);
  rotateAccessToken({ revokeRefresh: true });
  assert.equal(getTempTokenSecret({ id: hardTok.id }), null, 'hard roll scrubs temp token secret');

  // Guide serves byte-identically at /guide/mcp-http.md and permanent alias /guide/mcp-http/v1.md on BOTH gatekeeper and panel, and §0 kickoff matches tempTokenKickoff verbatim.
  const guideCanon = await fetch(`${origin}/guide/mcp-http.md`);
  const guideAlias = await fetch(`${origin}/guide/mcp-http/v1.md`);
  assert.equal(guideCanon.status, 200);
  assert.equal(guideAlias.status, 200);
  assert.equal(guideCanon.headers.get('content-type'), 'text/markdown; charset=utf-8');
  assert.equal(guideAlias.headers.get('content-type'), 'text/markdown; charset=utf-8');
  const guideText = await guideCanon.text();
  assert.equal(await guideAlias.text(), guideText, 'gatekeeper /guide/mcp-http/v1.md must be byte-identical to /guide/mcp-http.md');

  const livePanelToken = 'panel-guide-and-nostore-token';
  const livePanel = startPanel({ port: 0, token: livePanelToken, origin: 'https://akimcp.example', ingress: 'funnel', client: { clientId: 'c', clientSecret: 's' }, passphrase: 'p', updateInfo: { mcp: {}, rule: {} } });
  if (!livePanel.listening) await once(livePanel, 'listening');
  const livePanelBase = `http://127.0.0.1:${livePanel.address().port}`;
  try {
    const pGuideCanon = await fetch(`${livePanelBase}/guide/mcp-http.md`);
    const pGuideAlias = await fetch(`${livePanelBase}/guide/mcp-http/v1.md`);
    assert.equal(pGuideCanon.status, 200);
    assert.equal(pGuideAlias.status, 200);
    assert.equal(pGuideCanon.headers.get('content-type'), 'text/markdown; charset=utf-8');
    assert.equal(pGuideAlias.headers.get('content-type'), 'text/markdown; charset=utf-8');
    assert.equal(await pGuideCanon.text(), guideText, 'panel /guide/mcp-http.md matches canonical guide');
    assert.equal(await pGuideAlias.text(), guideText, 'panel /guide/mcp-http/v1.md is byte-identical');

    // Cache-Control: no-store on /api/access-token, /api/temp-token, and /api/temp-token/reveal.
    const accRes = await fetch(`${livePanelBase}/api/access-token`, { headers: { 'x-panel-token': livePanelToken } });
    assert.equal(accRes.headers.get('cache-control'), 'no-store');
    const mintHttp = await fetch(`${livePanelBase}/api/temp-token`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-panel-token': livePanelToken }, body: JSON.stringify({ name: 'no-store-check' }) });
    assert.equal(mintHttp.status, 200);
    assert.equal(mintHttp.headers.get('cache-control'), 'no-store');
    const mintHttpBody = await mintHttp.json();
    const revHttp = await fetch(`${livePanelBase}/api/temp-token/reveal`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-panel-token': livePanelToken }, body: JSON.stringify({ id: mintHttpBody.id }) });
    assert.equal(revHttp.status, 200);
    assert.equal(revHttp.headers.get('cache-control'), 'no-store');
    assert.equal((await revHttp.json()).token, mintHttpBody.token);
    await ROUTES['POST /api/temp-token/revoke']({ id: mintHttpBody.id });
  } finally {
    livePanel.closeAllConnections();
    livePanel.close();
    await once(livePanel, 'close');
  }

  const kickoffLead = tempTokenKickoff({ mcpUrl: 'https://x/mcp', token: 't' }).split('\n')[0];
  for (const snippet of [
    '> Guide rev 6 · AkiMCP 4.5+',
    '(4.5+ keeps it across restarts)',
    `printf 'Authorization: Bearer %s\\n' "$TOKEN" | curl -sS -H @-`,
    kickoffLead,
    `GUIDE: ${GUIDE_URL}`,
    'never write `TOKEN` or `token.json` inside an app or repo workspace',
    '$HOME/.akimcp/token.json',
    '/tmp/akimcp/token.json',
    'NamedTemporaryFile("w", dir=D, delete=False',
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
    assert.ok(guideText.includes(snippet), `guide mcp-http.md missing: ${snippet}`);
  }
  assert.ok(guideText.split('\n').length <= 145, `mcp-http.md stays compact (${guideText.split('\n').length} lines)`);
  assert.ok(Buffer.byteLength(guideText, 'utf8') <= 11264, `mcp-http.md fits compact shell buffer (${Buffer.byteLength(guideText, 'utf8')} bytes)`);
  assert.doesNotMatch(guideText, /cannot revoke the token itself/i, 'mcp-http.md must not claim POST-only clients cannot revoke on 4.3.0+');
  assert.doesNotMatch(guideText, /AIObox|chủ|lead/i, 'public mcp-http.md keeps neutral owner terminology');
  assert.doesNotMatch(guideText, /-H "Authorization: Bearer \$TOKEN"/, 'no curl example puts the token in argv, where ps shows it');

  // Shared temporary token (noSelfRevoke: true): panel UI, kickoff, HTTP 403 DELETE /mcp, and MCP revoke_self refusal.
  assert.throws(() => mintTempToken({ name: 'bad-flag', noSelfRevoke: 'yes' }), /noSelfRevoke must be a boolean/);
  const panelHtml = renderPanel({ origin: 'https://akimcp.example', client: {}, passphrase: 'p', token: 't', accessToken: shared, repoRoot: '/', rulesDir: '/', userDir: '/' });
  assert.ok(panelHtml.includes('id="tempNoSelfRevoke"') && panelHtml.includes('Shared (disable self-revoke)'), 'panel renders Shared (disable self-revoke) checkbox');
  const sharedMint = await ROUTES['POST /api/temp-token']({ name: 'shared-team', noSelfRevoke: true }, { origin: 'https://akimcp.example' });
  assert.equal(sharedMint.noSelfRevoke, true);
  assert.ok(sharedMint.kickoff.includes('AKIMCP_SHARED=1'), 'shared kickoff emits AKIMCP_SHARED=1');
  assert.ok(sharedMint.kickoff.includes('This token is shared and cannot be self-revoked; when done, delete only your local state files.'));
  assert.doesNotMatch(sharedMint.kickoff, /AIObox|chủ|lead|DELETE MCP_URL/i);
  assert.equal(bearerPrincipal(bearer(sharedMint.token)).noSelfRevoke, true);
  assert.equal(listTempTokens().find((t) => t.id === sharedMint.id).noSelfRevoke, true);
  const sharedReveal = await ROUTES['POST /api/temp-token/reveal']({ id: sharedMint.id }, { origin: 'https://akimcp.example' });
  assert.equal(sharedReveal.noSelfRevoke, true);
  assert.equal(sharedReveal.kickoff, sharedMint.kickoff, 'reveal preserves noSelfRevoke in rebuilt kickoff');
  const delShared = await call('DELETE', sharedMint.token);
  assert.equal(delShared.status, 403);
  assert.equal(delShared.headers.get('content-type'), 'application/json');
  assert.deepEqual(await delShared.json(), {
    error: 'self_revoke_disabled',
    message: 'This shared temporary token cannot be self-revoked; only the owner can revoke it from the panel, CLI, or owner MCP.',
  });
  assert.equal(bearerStatus(bearer(sharedMint.token)), 'valid', '403 self_revoke_disabled keeps shared token valid');
  await ROUTES['POST /api/temp-token/revoke']({ id: sharedMint.id });

  // Name normalization, NFC, control-char stripping, length caps, case-insensitive uniqueness, selector conflicts, 7-day extend cap, and 64-live cap.
  assert.equal(normalizeTempTokenName(undefined), null);
  assert.equal(normalizeTempTokenName('   \n\t  '), null);
  assert.equal(normalizeTempTokenName('  aistudio-p60\n\tworker\x07  '), 'aistudio-p60 worker');
  assert.equal(normalizeTempTokenName('caf\u0065\u0301'), 'caf\u00e9');
  assert.throws(() => normalizeTempTokenName(123), /must be a string/);
  assert.throws(() => normalizeTempTokenName('a'.repeat(49)), /at most 48 characters/);
  assert.throws(() => normalizeTempTokenName('🔥'.repeat(33)), /128 UTF-8 bytes/);

  const namedA = await ROUTES['POST /api/temp-token']({ name: '  AIStudio-P60\nWorker  ' }, { origin: 'https://akimcp.example' });
  assert.equal(namedA.name, 'AIStudio-P60 Worker');
  assert.equal(bearerPrincipal(bearer(namedA.token)).name, 'AIStudio-P60 Worker');
  assert.ok(namedA.kickoff.includes('NAME: AIStudio-P60 Worker'), 'named kickoff includes NAME: line');
  assert.ok(!namedA.kickoff.includes('EXPIRES:'), 'kickoff omits volatile EXPIRES: line');
  assert.match(readFileSync(path.join(dir, 'security.log'), 'utf8'), /name="AIStudio-P60 Worker"/);

  // Case-insensitive duplicate live name is refused.
  await assert.rejects(
    () => ROUTES['POST /api/temp-token']({ name: 'aistudio-p60 worker' }, { origin: 'https://akimcp.example' }),
    /already exists/,
  );

  // Conflicting selectors are refused.
  await assert.rejects(
    () => ROUTES['POST /api/temp-token/extend']({ id: namedA.id, name: namedA.name }),
    /specify either id or name, not both/,
  );
  await assert.rejects(
    () => ROUTES['POST /api/temp-token/revoke']({ all: true, name: namedA.name }),
    /specify either all or a single token/,
  );

  // Extend by case-insensitive name and by >=8-hex id prefix.
  const extByName = await ROUTES['POST /api/temp-token/extend']({ name: 'aistudio-p60 WORKER' });
  assert.equal(extByName.id, namedA.id);
  assert.equal(extByName.expires, namedA.expires + 30 * 60_000);
  const extByPrefix = await ROUTES['POST /api/temp-token/extend']({ id: namedA.id.slice(0, 8) });
  assert.equal(extByPrefix.id, namedA.id);
  assert.equal(extByPrefix.expires, namedA.expires + 60 * 60_000);

  // 7-day horizon cap throws instead of silently adding 0 min.
  const horizonToken = mintTempToken({ name: 'horizon-check' });
  Date.now = () => realNow() - 7 * 24 * 3600_000;
  assert.throws(() => extendTempToken({ id: horizonToken.id }), /cannot extend temporary token beyond 7 days/);
  Date.now = realNow;
  revokeTempTokenTarget({ id: horizonToken.id });

  // Revoke by case-insensitive name frees the name for immediate reuse.
  const revByName = await ROUTES['POST /api/temp-token/revoke']({ name: 'aistudio-p60 worker' });
  assert.equal(revByName.revoked, 1);
  assert.equal(revByName.name, 'AIStudio-P60 Worker');
  const namedAgain = await ROUTES['POST /api/temp-token']({ name: 'aistudio-p60 worker' }, { origin: 'https://akimcp.example' });
  assert.equal(namedAgain.name, 'aistudio-p60 worker');
  await ROUTES['POST /api/temp-token/revoke']({ all: true });

  // 64 live token cap.
  for (let i = 0; i < 64; i++) mintTempToken({ name: `slot-${i}` });
  assert.throws(() => mintTempToken({ name: 'slot-64' }), /too many active temporary tokens \(max 64\)/);
  revokeTempTokenTarget({ all: true });
  assert.equal(listTempTokens().length, 0);

  // MCP tool aki__temp_token over HTTP /mcp enforces caller principal isolation (access vs temp) and fail-closed requireCaller.
  setBridgeOrigin(() => 'https://akimcp.example');
  const activeShared = getOrIssueAccessToken();
  const mcpPost = async (token, body, sid) => {
    const res = await fetch(base, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: bearer(token),
        ...(sid ? { 'MCP-Session-Id': sid } : {}),
      },
      body: JSON.stringify(body),
    });
    return { status: res.status, sid: res.headers.get('MCP-Session-Id'), json: await res.json() };
  };
  const initRes = await mcpPost(activeShared, {
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'temp-token-test', version: '1.0' } },
  });
  assert.equal(initRes.status, 200);
  const sid = initRes.sid;
  const ctxRes = await mcpPost(activeShared, {
    jsonrpc: '2.0',
    id: 2,
    method: 'tools/call',
    params: { name: 'aki__akidevrule_context', arguments: {} },
  }, sid);
  const { receipt } = ctxRes.json.result.structuredContent;

  const callTempTool = async (token, args) => {
    const { json } = await mcpPost(token, {
      jsonrpc: '2.0',
      id: Math.floor(Math.random() * 100000) + 10,
      method: 'tools/call',
      params: { name: 'aki__temp_token', arguments: { ...args, receipt } },
    }, sid);
    return json.result;
  };

  // Owner (shared access token) mints two named temp tokens via aki__temp_token.
  const mint1Res = await callTempTool(activeShared, { op: 'mint', name: 'agent-alpha' });
  assert.ok(!mint1Res.isError, mint1Res.content[0].text);
  assert.ok(!mint1Res.content[0].text.includes('\n'), '1-line compact JSON');
  const mint1 = JSON.parse(mint1Res.content[0].text);
  assert.equal(mint1.id.length, 12, '12-char short id');
  assert.equal(mint1.name, 'agent-alpha');
  assert.equal(mint1.ok, undefined, 'redundant ok field omitted');
  const alphaToken = mint1.kickoff.match(/^TOKEN: ([0-9a-f]{64})$/m)[1];

  const mint2Res = await callTempTool(activeShared, { op: 'mint', name: 'agent-beta' });
  const mint2 = JSON.parse(mint2Res.content[0].text);
  assert.equal(mint2.name, 'agent-beta');

  // MCP tool aki__temp_token strictly rejects op="reveal" for EVERY caller (access and temp).
  for (const tok of [activeShared, alphaToken]) {
    const revAttempt = await mcpPost(tok, {
      jsonrpc: '2.0',
      id: 77,
      method: 'tools/call',
      params: { name: 'aki__temp_token', arguments: { op: 'reveal', name: 'agent-alpha', receipt } },
    }, sid);
    assert.ok(revAttempt.json.error || revAttempt.json.result?.isError, 'aki__temp_token op="reveal" must be rejected');
  }

  // Temp-token caller (alphaToken) CANNOT mint, extend, or revoke other tokens.
  for (const forbiddenArgs of [
    { op: 'mint', name: 'rogue' },
    { op: 'extend', name: 'agent-alpha' },
    { op: 'revoke', name: 'agent-beta' },
    { op: 'revoke', all: true },
  ]) {
    const denied = await callTempTool(alphaToken, forbiddenArgs);
    assert.equal(denied.isError, true, `temp token must be forbidden from ${forbiddenArgs.op}`);
    assert.match(denied.content[0].text, /TEMP_TOKEN_FORBIDDEN/);
  }

  // Temp-token caller op="list" sees ONLY its own record (not agent-beta).
  const selfList = JSON.parse((await callTempTool(alphaToken, { op: 'list' })).content[0].text);
  assert.equal(selfList.callerKind, 'temp');
  assert.equal(selfList.tokens.length, 1);
  assert.equal(selfList.tokens[0].name, 'agent-alpha');

  // Shared access-token caller op="list" sees both tokens.
  const ownerList = JSON.parse((await callTempTool(activeShared, { op: 'list' })).content[0].text);
  assert.equal(ownerList.callerKind, 'access');
  assert.equal(ownerList.tokens.length, 2);

  // Temp-token caller op="revoke_self" revokes only its own token.
  const selfRev = JSON.parse((await callTempTool(alphaToken, { op: 'revoke_self' })).content[0].text);
  assert.equal(selfRev.revoked, 1);
  assert.equal(selfRev.name, 'agent-alpha');
  assert.equal(bearerStatus(bearer(alphaToken)), 'retired');
  assert.equal(listTempTokens().length, 1);
  assert.equal(listTempTokens()[0].name, 'agent-beta');

  // Shared temp token cannot self-revoke via aki__temp_token op="revoke_self", only owner op="revoke" ends it.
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

  // Shared access-token caller revokes agent-beta by name.
  const betaRev = JSON.parse((await callTempTool(activeShared, { op: 'revoke', name: 'agent-beta' })).content[0].text);
  assert.equal(betaRev.revoked, 1);
  assert.equal(betaRev.name, 'agent-beta');
  assert.equal(listTempTokens().length, 0);

  // Fail-closed check: calling handleStreamableMcp without a principal fails closed on aki__temp_token.
  const bareServer = http.createServer((req, res) => { handleStreamableMcp(req, res); });
  await new Promise((resolve) => bareServer.listen(0, '127.0.0.1', resolve));
  try {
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
  } finally {
    bareServer.closeAllConnections();
    bareServer.close();
  }

  // CLI akimcp temp-token subcommand (including --dev temp-token --help and live loopback panel proxy).
  const binPath = fileURLToPath(new URL('../bin/akimcp.js', import.meta.url));
  const runCli = (...args) => new Promise((resolve) => {
    execFile(process.execPath, [binPath, ...args], { timeout: 10_000, env: { ...process.env, AKI_MCP_DATA_DIR: dir } }, (err, stdout, stderr) => {
      resolve({ status: err ? (err.code || 1) : 0, stdout, stderr });
    });
  });
  const helpRun = await runCli('--dev', 'temp-token', '--help');
  assert.equal(helpRun.status, 0, helpRun.stderr);
  assert.match(helpRun.stdout, /akimcp temp-token list/);

  const panelToken = 'panel-secret-token-for-cli-test';
  const stubPanel = http.createServer(async (req, res) => {
    if (req.headers['x-panel-token'] !== panelToken) {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'wrong panel token' }));
    }
    let body = '';
    for await (const chunk of req) body += chunk;
    const handler = ROUTES[`${req.method} ${req.url}`];
    try {
      const out = await handler(JSON.parse(body || '{}'), { origin: 'https://akimcp.example' });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(out));
    } catch (e) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: e.message }));
    }
  });
  await new Promise((resolve) => stubPanel.listen(0, '127.0.0.1', resolve));
  writeLock({ pid: process.pid, panelPort: stubPanel.address().port, gatePort: server.address().port, token: panelToken, version: '4.2.0', origin: 'https://akimcp.example' });
  try {
    const cli = (...args) => runCli('temp-token', ...args);
    const cliMint = await cli('mint', '--name', 'cli-runner', '--json');
    assert.equal(cliMint.status, 0, cliMint.stderr);
    const cliMinted = JSON.parse(cliMint.stdout.trim());
    assert.equal(cliMinted.name, 'cli-runner');

    const cliList = await cli('list', '--json');
    assert.equal(cliList.status, 0, cliList.stderr);
    assert.equal(JSON.parse(cliList.stdout.trim()).tokens.length, 1);

    // CLI rename: positional, --name, --id, and --clear.
    const cliRen1 = await cli('rename', 'cli-runner', 'cli-renamed', '--json');
    assert.equal(cliRen1.status, 0, cliRen1.stderr);
    assert.equal(JSON.parse(cliRen1.stdout.trim()).name, 'cli-renamed');
    const cliRenClear = await cli('rename', '--name', 'cli-renamed', '--clear', '--json');
    assert.equal(cliRenClear.status, 0, cliRenClear.stderr);
    assert.equal(JSON.parse(cliRenClear.stdout.trim()).name, null);
    const cliRenById = await cli('rename', '--id', cliMinted.id.slice(0, 8), 'cli-runner', '--json');
    assert.equal(cliRenById.status, 0, cliRenById.stderr);
    assert.equal(JSON.parse(cliRenById.stdout.trim()).name, 'cli-runner');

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

    // Regression (a): CLI extend and revoke with full 64-hex id target (>48 chars).
    const cliExtFullHex = await cli('extend', cliMinted.id, '--json');
    assert.equal(cliExtFullHex.status, 0, cliExtFullHex.stderr);
    assert.equal(JSON.parse(cliExtFullHex.stdout.trim()).id, cliMinted.id);

    // Regression (b): Ambiguous target when token A name equals 8-hex prefix of token B id.
    const prefixCollisionName = cliMinted.id.slice(0, 8);
    const cliMintCollision = await cli('mint', '--name', prefixCollisionName, '--json');
    assert.equal(cliMintCollision.status, 0, cliMintCollision.stderr);
    assert.throws(() => resolveTempTokenId({ target: prefixCollisionName }), /ambiguous/i);
    const cliAmbiguous = await cli('extend', prefixCollisionName, '--json');
    assert.notEqual(cliAmbiguous.status, 0, 'CLI must reject ambiguous target matching both a name and an 8-hex id prefix');
    assert.match(cliAmbiguous.stderr, /ambiguous/i);

    const cliRevCollision = await cli('revoke', '--name', prefixCollisionName, '--json');
    assert.equal(cliRevCollision.status, 0, cliRevCollision.stderr);
    assert.equal(JSON.parse(cliRevCollision.stdout.trim()).revoked, 1);

    const cliRev = await cli('revoke', cliMinted.id, '--json');
    assert.equal(cliRev.status, 0, cliRev.stderr);
    assert.equal(JSON.parse(cliRev.stdout.trim()).revoked, 1);

    // --token-only and --no-self-revoke are strictly validated per action.
    for (const badArgs of [['list', '--token-only'], ['rename', 'cli-runner', 'x', '--token-only'], ['extend', 'cli-runner', '--token-only'], ['revoke', 'cli-runner', '--token-only'], ['revoke', '--all', '--token-only']]) {
      const badRun = await cli(...badArgs);
      assert.notEqual(badRun.status, 0, `expected --token-only to fail for ${badArgs.join(' ')}`);
      assert.match(badRun.stderr, /--token-only|takes only/);
    }
    const cliShared = await cli('mint', '--name', 'cli-shared', '--no-self-revoke', '--json');
    assert.equal(cliShared.status, 0, cliShared.stderr);
    const cliSharedBody = JSON.parse(cliShared.stdout.trim());
    assert.equal(cliSharedBody.noSelfRevoke, true);
    assert.ok(cliSharedBody.kickoff.includes('AKIMCP_SHARED=1'));
    const cliSharedList = await cli('list');
    assert.equal(cliSharedList.status, 0, cliSharedList.stderr);
    assert.match(cliSharedList.stdout, /cli-shared\s+\[shared\]/);
    await cli('revoke', cliSharedBody.id);
    for (const badArgs of [['list', '--no-self-revoke'], ['rename', 'x', 'y', '--no-self-revoke'], ['extend', 'x', '--no-self-revoke'], ['revoke', '--all', '--no-self-revoke']]) {
      const badRun = await cli(...badArgs);
      assert.notEqual(badRun.status, 0, `expected --no-self-revoke to fail for ${badArgs.join(' ')}`);
      assert.match(badRun.stderr, /--no-self-revoke/);
    }
  } finally {
    clearLock();
    stubPanel.closeAllConnections();
    stubPanel.close();
  }

  // Cross-version regression: 4.3.x stdio/MCP proxy calling an older 4.2.0 daemon whose panel API omits `id` must not throw on `.slice`.
  const { register: registerSystemTools } = await import('../scripts/system-mcp.js');
  const legacyToken = 'legacy-panel-token-for-420-test';
  const legacyPanel = http.createServer((req, res) => {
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
  try {
    writeLock({ pid: process.pid, port: 0, panelPort: legacyPanel.address().port, token: legacyToken, mode: 'prod' });
    let tempToolHandler;
    const mockServer = {
      registerTool(name, _meta, handler) {
        if (name === 'temp_token') tempToolHandler = handler;
      },
    };
    registerSystemTools(mockServer, { tempTokenMode: 'proxy' });

    const legacyMint = await tempToolHandler({ op: 'mint' });
    assert.equal(legacyMint.isError, undefined, legacyMint.content[0].text);
    const legacyMintData = JSON.parse(legacyMint.content[0].text);
    assert.equal('id' in legacyMintData, false);
    assert.equal(legacyMintData.expires, '2026-11-25T12:00:00.000Z');

    const legacyExt = await tempToolHandler({ op: 'extend' });
    assert.equal(legacyExt.isError, undefined, legacyExt.content[0].text);
    const legacyExtData = JSON.parse(legacyExt.content[0].text);
    assert.equal('id' in legacyExtData, false);
    assert.equal(legacyExtData.expires, '2026-11-25T12:30:00.000Z');

    const legacyList = await tempToolHandler({ op: 'list' });
    assert.equal(legacyList.isError, undefined, legacyList.content[0].text);
    const legacyListData = JSON.parse(legacyList.content[0].text);
    assert.equal(legacyListData.tokens.length, 1);
    assert.equal('id' in legacyListData.tokens[0], false);
  } finally {
    clearLock();
    legacyPanel.closeAllConnections();
    legacyPanel.close();
  }

  // Live temp tokens survive a restart in 0600 temp-tokens.json; boot prunes and scrubs; roots.js treats the file as a credential.
  {
    const persistDir = mkdtempSync(path.join(os.tmpdir(), 'aki-temp-persist-test-'));
    try {
      const oauthUrl = new URL('../scripts/oauth.js', import.meta.url).href;
      const rootsUrl = new URL('../scripts/roots.js', import.meta.url).href;
      const runSub = (code) => new Promise((resolve, reject) => {
        execFile(process.execPath, ['--input-type=module', '-e', code], {
          env: { ...process.env, AKI_MCP_DATA_DIR: persistDir, GATEKEEPER_PORT: '0' },
        }, (err, stdout, stderr) => {
          if (err) reject(new Error(stderr || stdout || err.message));
          else resolve(stdout.trim().split('\n').pop());
        });
      });

      const mintedRaw = await runSub(`
        const o = await import(${JSON.stringify(oauthUrl)});
        const live = o.mintTempToken({ name: 'survive-restart', noSelfRevoke: true });
        o.noteTempTokenUse('Bearer ' + live.token, '127.0.0.1', 'test-agent/1.0');
        const dead = o.mintTempToken({ name: 'revoked-before-restart' });
        o.revokeTempTokenById(dead.id);
        console.log(JSON.stringify({ live, dead }));
      `);
      const { live, dead } = JSON.parse(mintedRaw);
      const storeFile = path.join(persistDir, 'temp-tokens.json');
      const mode = statSync(storeFile).mode & 0o777;
      assert.equal(mode, 0o600, 'temp-tokens.json is written with 0600 permissions');
      assert.equal(readFileSync(storeFile, 'utf8').includes(dead.token), false, 'revoked temp token secret is scrubbed from disk');
      // Inject an expired-past-retention record, a freshly expired record with leaked plaintext, and a legacy live entry without noSelfRevoke to verify boot defaults & scrubbing.
      const disk = JSON.parse(readFileSync(storeFile, 'utf8'));
      const expiredFreshHash = 'a'.repeat(64);
      const expiredOldHash = 'b'.repeat(64);
      const legacyLiveHash = 'c'.repeat(64);
      const nowMs = Date.now();
      disk.tokens[expiredFreshHash] = { token: 'stale-secret', name: 'fresh-exp', created: nowMs - 5 * 3600_000, expires: nowMs - 1000, revoked: false, lastAddress: null, lastAgent: null, lastSeen: null };
      disk.tokens[expiredOldHash] = { token: 'old-secret', name: 'old-exp', created: nowMs - 12 * 3600_000, expires: nowMs - 6 * 3600_000, revoked: false, lastAddress: null, lastAgent: null, lastSeen: null };
      disk.tokens[legacyLiveHash] = { token: null, name: 'legacy-no-flag', created: nowMs - 1000, expires: nowMs + 3600_000, revoked: false, lastAddress: null, lastAgent: null, lastSeen: null };
      writeFileSync(storeFile, JSON.stringify(disk), { mode: 0o600 });

      const afterRaw = await runSub(`
        const o = await import(${JSON.stringify(oauthUrl)});
        const r = await import(${JSON.stringify(rootsUrl)});
        let blocked = false;
        try { r.refuseCredentialArgs(['temp-tokens.json'], process.env.AKI_MCP_DATA_DIR); } catch { blocked = true; }
        console.log(JSON.stringify({
          liveStatus: o.bearerStatus('Bearer ' + ${JSON.stringify(live.token)}),
          deadStatus: o.bearerStatus('Bearer ' + ${JSON.stringify(dead.token)}),
          listed: o.listTempTokens(),
          secret: o.getTempTokenSecret({ name: 'survive-restart' })?.token ?? null,
          blocked,
        }));
      `);
      const after = JSON.parse(afterRaw);
      assert.equal(after.liveStatus, 'valid', 'live temp token survives restart');
      assert.equal(after.deadStatus, 'retired', 'revoked temp token stays retired after restart');
      assert.equal(after.listed.length, 2, 'live temp tokens (including legacy record) appear after restart');
      const liveRow = after.listed.find((t) => t.name === 'survive-restart');
      const legacyRow = after.listed.find((t) => t.name === 'legacy-no-flag');
      assert.equal(liveRow.noSelfRevoke, true, 'noSelfRevoke survives restart');
      assert.equal(liveRow.lastAgent, 'test-agent/1.0', 'caller metadata survives restart');
      assert.equal(legacyRow.noSelfRevoke, false, 'legacy disk record without noSelfRevoke loads as false');
      assert.equal(after.secret, live.token, 'panel reveal secret survives restart');
      assert.equal(after.blocked, true, 'roots.js blocks temp-tokens.json as a credential file');

      const diskAfter = JSON.parse(readFileSync(storeFile, 'utf8'));
      assert.equal(expiredOldHash in diskAfter.tokens, false, 'expired token past retention window pruned on boot');
      assert.equal(diskAfter.tokens[expiredFreshHash].token, null, 'freshly expired token plaintext scrubbed on boot');

      await runSub(`
        const o = await import(${JSON.stringify(oauthUrl)});
        o.rotateAccessToken({ revokeRefresh: true });
        console.log('rolled');
      `);
      const rolled = JSON.parse(await runSub(`
        const o = await import(${JSON.stringify(oauthUrl)});
        console.log(JSON.stringify({ status: o.bearerStatus('Bearer ' + ${JSON.stringify(live.token)}), listed: o.listTempTokens().length }));
      `));
      assert.deepEqual(rolled, { status: 'retired', listed: 0 }, 'a hard roll ends a persisted temp token, and the next start keeps it ended');
      assert.equal(readFileSync(storeFile, 'utf8').includes(live.token), false, 'a hard roll scrubs the plaintext from disk');
    } finally {
      rmSync(persistDir, { recursive: true, force: true });
    }
  }

  console.log('PASS: temp tokens — named tokens, caps/uniqueness, caller principal isolation, CLI proxy, legacy 4.2.0 proxy, panel mint and revoke, restart persistence, guide MIME');
} finally {
  Date.now = realNow;
  server.closeAllConnections();
  server.close();
  rmSync(dir, { recursive: true, force: true });
}
