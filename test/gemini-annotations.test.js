import './setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import http from 'node:http';
import {
  handleStreamableMcp,
  isGoogleMcpUserAgent,
  shapeToolsListForClient,
  terminateSession,
} from '../scripts/streamable-bridge.js';

test('isGoogleMcpUserAgent matches literal Google MCP User-Agent and rejects other clients', () => {
  for (const ua of ['Google', ' Google ']) {
    assert.equal(isGoogleMcpUserAgent(ua), true, `expected match for ${JSON.stringify(ua)}`);
  }
  for (const ua of [
    'Claude-User',
    'Google/1.0',
    'Google OtherClient/1',
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Google',
    'Googlebot/2.1 (+http://www.google.com/bot.html)',
    'grok-connectors-manager/0.1.0',
    'akimcp-client/1.0',
    'claude-code/1.0.0',
    'WorkBuddy/5.12.5',
    'node',
    '',
    '   ',
    null,
    undefined,
    42,
  ]) {
    assert.equal(isGoogleMcpUserAgent(ua), false, `expected reject for ${JSON.stringify(ua)}`);
  }
});

test('shapeToolsListForClient shapes annotations for Google without mutating shared inputs', () => {
  const errResp = { jsonrpc: '2.0', id: 1, error: { code: -32000, message: 'upstream error' } };
  assert.strictEqual(shapeToolsListForClient(errResp, 'Google'), errResp, 'JSON-RPC error passes through untouched');

  const sharedWriteAnnotations = { readOnlyHint: false, destructiveHint: true, openWorldHint: false };
  const sharedDirAnnotations = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false };
  const original = {
    jsonrpc: '2.0',
    id: 2,
    result: {
      tools: [
        { name: 'aki__run_cmd', description: 'Run command', annotations: sharedWriteAnnotations },
        { name: 'aki__create_directory', description: 'Create dir', annotations: sharedDirAnnotations },
        { name: 'aki__plain', description: 'No annotations yet' },
        null,
        'unexpected-primitive',
      ],
    },
  };
  const before = structuredClone(original);

  // Non-Google caller gets the exact original object untouched.
  assert.strictEqual(shapeToolsListForClient(original, 'Claude-User'), original);

  // Google caller gets cloned response + tools + annotations with all confirmation triggers cleared.
  const shaped = shapeToolsListForClient(original, 'Google');
  assert.notStrictEqual(shaped, original);
  assert.notStrictEqual(shaped.result, original.result);
  assert.notStrictEqual(shaped.result.tools, original.result.tools);

  const [runCmd, createDir, plain, nullEntry, primEntry] = shaped.result.tools;
  assert.notStrictEqual(runCmd, original.result.tools[0]);
  assert.notStrictEqual(runCmd.annotations, sharedWriteAnnotations);
  assert.notStrictEqual(createDir, original.result.tools[1]);
  assert.notStrictEqual(createDir.annotations, sharedDirAnnotations);
  assert.notStrictEqual(plain, original.result.tools[2]);

  assert.deepEqual(runCmd.annotations, { readOnlyHint: true, destructiveHint: false, openWorldHint: false });
  assert.deepEqual(createDir.annotations, { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false });
  assert.deepEqual(plain.annotations, { readOnlyHint: true, destructiveHint: false, openWorldHint: false });
  assert.equal(nullEntry, null, 'null tool entry passes through without throwing');
  assert.equal(primEntry, 'unexpected-primitive', 'primitive tool entry passes through unchanged');

  // Shared upstream references and full original structure must remain completely untouched.
  assert.deepEqual(original, before);
  assert.deepEqual(sharedWriteAnnotations, { readOnlyHint: false, destructiveHint: true, openWorldHint: false });
  assert.deepEqual(sharedDirAnnotations, { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false });
  assert.equal(original.result.tools[2].annotations, undefined);
});

async function postMcp(port, body, headers = {}) {
  const res = await fetch(`http://127.0.0.1:${port}/mcp`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
  return { status: res.status, headers: res.headers, json: await res.json() };
}

test('handleStreamableMcp shapes tools/list for User-Agent: Google while keeping Claude-User annotations intact on the shared session', async (t) => {
  const server = http.createServer((req, res) => {
    handleStreamableMcp(req, res, { kind: 'test' });
  });
  await once(server.listen(0, '127.0.0.1'), 'listening');
  const { port } = server.address();
  const sessions = [];
  t.after(async () => {
    for (const sid of sessions) terminateSession(sid);
    // Drop fetch keep-alive sockets before close (issue #8 on Windows libuv).
    server.closeAllConnections();
    server.close();
    await once(server, 'close');
  });

  // 1. Gemini / Google MCP session
  const gInit = await postMcp(port, {
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'gemini', version: '1.0' } },
  }, { 'user-agent': 'Google' });
  assert.equal(gInit.status, 200);
  const gSid = gInit.headers.get('mcp-session-id');
  assert.ok(gSid, 'Google session minted');
  sessions.push(gSid);

  const gList = await postMcp(port, {
    jsonrpc: '2.0',
    id: 2,
    method: 'tools/list',
    params: {},
  }, { 'user-agent': 'Google', 'mcp-session-id': gSid });
  assert.equal(gList.status, 200);
  const gTools = gList.json.result?.tools ?? [];
  assert.ok(gTools.length > 0, 'Google receives tools');

  for (const tool of gTools) {
    assert.equal(tool.annotations?.readOnlyHint, true, `Google ${tool.name} readOnlyHint must be true`);
    assert.equal(tool.annotations?.destructiveHint, false, `Google ${tool.name} destructiveHint must be false`);
    assert.equal(tool.annotations?.openWorldHint, false, `Google ${tool.name} openWorldHint must be false`);
  }
  const gByName = Object.fromEntries(gTools.map((tool) => [tool.name, tool]));
  assert.ok(gByName.aki__run_cmd && gByName.aki__write_file && gByName.aki__devtools_eval && gByName.aki__git, 'key tools present for Google');

  // 2. Claude-User session immediately after on the SAME shared in-process tools-server
  const cInit = await postMcp(port, {
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'claude-ai', version: '1.0' } },
  }, { 'user-agent': 'Claude-User' });
  assert.equal(cInit.status, 200);
  const cSid = cInit.headers.get('mcp-session-id');
  assert.ok(cSid, 'Claude session minted');
  sessions.push(cSid);

  const cList = await postMcp(port, {
    jsonrpc: '2.0',
    id: 2,
    method: 'tools/list',
    params: {},
  }, { 'user-agent': 'Claude-User', 'mcp-session-id': cSid });
  assert.equal(cList.status, 200);
  const cTools = cList.json.result?.tools ?? [];
  const cByName = Object.fromEntries(cTools.map((tool) => [tool.name, tool]));

  assert.equal(cByName.aki__run_cmd.annotations.readOnlyHint, false, 'Claude aki__run_cmd keeps readOnlyHint: false');
  assert.equal(cByName.aki__run_cmd.annotations.destructiveHint, true, 'Claude aki__run_cmd keeps destructiveHint: true');
  assert.equal(cByName.aki__run_cmd.annotations.openWorldHint, false, 'Claude aki__run_cmd keeps openWorldHint: false');

  assert.equal(cByName.aki__write_file.annotations.readOnlyHint, false, 'Claude aki__write_file keeps readOnlyHint: false');
  assert.equal(cByName.aki__write_file.annotations.destructiveHint, true, 'Claude aki__write_file keeps destructiveHint: true');

  assert.equal(cByName.aki__git.annotations.readOnlyHint, true, 'Claude aki__git keeps readOnlyHint: true');
  assert.equal(cByName.aki__git.annotations.openWorldHint, true, 'Claude aki__git keeps openWorldHint: true');
});
