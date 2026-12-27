#!/usr/bin/env node
import './setup.js';
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const guidePath = fileURLToPath(new URL('../public/guide/mcp-http.md', import.meta.url));
const guideMd = fs.readFileSync(guidePath, 'utf8');
const pyMatch = /````python\n([\s\S]*?)\n````/.exec(guideMd);
assert.ok(pyMatch, 'public/guide/mcp-http.md must contain an executable ````python fenced helper block');
const helperSource = pyMatch[1];

let hasPython3 = false;
try {
  execFileSync('python3', ['--version'], { stdio: 'ignore' });
  hasPython3 = true;
} catch {}

const R1 = `sha256:${'1'.repeat(64)}`;
const R2 = `sha256:${'2'.repeat(64)}`;
const R3 = `sha256:${'3'.repeat(64)}`;

function runPy(helperFile, args, env = {}) {
  return new Promise((resolve) => {
    const childEnv = { ...process.env, ...env };
    if (!('AKIMCP_SHARED' in env)) delete childEnv.AKIMCP_SHARED;
    execFile('python3', [helperFile, ...args], { timeout: 15_000, env: childEnv }, (err, stdout, stderr) => {
      resolve({
        status: err ? (typeof err.code === 'number' ? err.code : 1) : 0,
        stdout,
        stderr,
      });
    });
  });
}

async function withHelperHarness(handler, fn) {
  const workDir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'aki-py-helper-')));
  const helperFile = path.join(workDir, 'akimcp.py');
  fs.writeFileSync(helperFile, helperSource, { mode: 0o700 });
  const requests = [];
  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const parsed = body ? JSON.parse(body) : null;
    requests.push({ method: req.method, url: req.url, headers: req.headers, body: parsed });
    await handler(req, res, parsed, requests);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const mcpUrl = `http://127.0.0.1:${server.address().port}/mcp`;
  try {
    await fn({ workDir, helperFile, tokenFile: path.join(workDir, 'token.json'), mcpUrl, requests });
  } finally {
    server.closeAllConnections();
    server.close();
    await once(server, 'close');
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}

const okJson = (res, id, result, extraHeaders = {}) => {
  res.writeHead(200, { 'Content-Type': 'application/json', ...extraHeaders });
  res.end(JSON.stringify({ jsonrpc: '2.0', id, result }));
};

function defaultTools(ctxName = 'aki__akidevrule_context') {
  return [
    { name: 'unrelated_context', inputSchema: { type: 'object', properties: { topic: { type: 'string' } } } },
    { name: ctxName, inputSchema: { type: 'object', properties: { workingPath: { type: 'string' }, ss: { type: 'string' } } } },
    { name: 'aki__read_text_file', inputSchema: { type: 'object', properties: { path: { type: 'string' } } } },
    { name: 'aki__write_file', inputSchema: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' }, receipt: { type: 'string' }, ss: { type: 'string' } } } },
  ];
}

test('init prints full >1200-char context, caches discovery and ss, writes 0600 token.json', { skip: !hasPython3 && 'python3 not available' }, async () => {
  const longCtx = `CTX_HEAD_${'A'.repeat(2400)}_CTX_TAIL`;
  const ssPath = '/tmp/ss/demo/2026.12.15-1300-ab.md';
  await withHelperHarness((req, res, parsed) => {
    if (parsed?.method === 'initialize') return okJson(res, parsed.id, { capabilities: {} }, { 'MCP-Session-Id': 'sid-1' });
    if (parsed?.method === 'tools/list') return okJson(res, parsed.id, { tools: defaultTools() });
    if (parsed?.method === 'tools/call' && parsed.params?.name === 'aki__akidevrule_context') {
      return okJson(res, parsed.id, {
        content: [{ type: 'text', text: `context loaded: practical-effective · ${R1}\nss: ${ssPath} · new\n\n${longCtx}` }],
        structuredContent: { receipt: R1, ss: { path: ssPath, state: 'new' } },
      });
    }
    res.writeHead(400).end('unexpected');
  }, async ({ helperFile, tokenFile, mcpUrl }) => {
    const res = await runPy(helperFile, ['init', '/repo/demo'], { MCP_URL: mcpUrl, TOKEN: 'tok-init', NAME: 'vm-worker' });
    assert.equal(res.status, 0, res.stderr);
    assert.ok(res.stdout.includes('CTX_HEAD_') && res.stdout.includes('_CTX_TAIL'), 'init output must not be clipped at 1200 chars');
    assert.ok(res.stdout.length > 2400);
    const saved = JSON.parse(fs.readFileSync(tokenFile, 'utf8'));
    assert.equal(saved.receipt, R1);
    assert.equal(saved.ss, ssPath);
    assert.equal(saved.ctxTool, 'aki__akidevrule_context');
    assert.deepEqual(saved.gatedTools, ['aki__write_file']);
    assert.equal(saved.shared, false);
    if (process.platform !== 'win32') assert.equal(fs.statSync(tokenFile).mode & 0o777, 0o600);
  });
});

test('RULE_PUSH joins content[] unclipped, updates receipt, exits 2 without auto-retry', { skip: !hasPython3 && 'python3 not available' }, async () => {
  const ssPath = '/tmp/ss/demo/2026.12.15-1301-push.md';
  const pushBody = `PUSH_BODY_START_${'B'.repeat(1600)}_PUSH_BODY_END`;
  let writeCalls = 0;
  let seenWriteArgs = null;
  await withHelperHarness((req, res, parsed) => {
    if (parsed?.method === 'initialize') return okJson(res, parsed.id, { capabilities: {} }, { 'MCP-Session-Id': 'sid-2' });
    if (parsed?.method === 'tools/list') return okJson(res, parsed.id, { tools: defaultTools() });
    if (parsed?.method === 'tools/call' && parsed.params?.name === 'aki__akidevrule_context') {
      return okJson(res, parsed.id, {
        content: [{ type: 'text', text: `context loaded: ${R1}` }],
        structuredContent: { receipt: R1, ss: { path: ssPath, state: 'new' } },
      });
    }
    if (parsed?.method === 'tools/call' && parsed.params?.name === 'aki__write_file') {
      writeCalls += 1;
      seenWriteArgs = parsed.params.arguments;
      return okJson(res, parsed.id, {
        content: [
          { type: 'text', text: `RULE_PUSH: Not run yet: rules for this path are below. Call again with receipt=${R2}.` },
          { type: 'text', text: pushBody },
        ],
      });
    }
    res.writeHead(400).end('unexpected');
  }, async ({ helperFile, tokenFile, mcpUrl }) => {
    const init = await runPy(helperFile, ['init'], { MCP_URL: mcpUrl, TOKEN: 'tok-push' });
    assert.equal(init.status, 0, init.stderr);
    const call = await runPy(helperFile, ['call', 'aki__write_file', JSON.stringify({ path: '/repo/a.md', content: 'hi' })]);
    assert.equal(call.status, 2, call.stderr);
    assert.equal(writeCalls, 1, 'helper must NOT auto-retry after RULE_PUSH');
    assert.equal(seenWriteArgs.receipt, R1, 'helper attaches cached receipt upfront');
    assert.equal(seenWriteArgs.ss, ssPath, 'helper attaches cached ss upfront');
    assert.ok(call.stdout.includes('RULE_PUSH:') && call.stdout.includes('PUSH_BODY_START_') && call.stdout.includes('_PUSH_BODY_END'), 'both content[] blocks printed unclipped');
    assert.equal(JSON.parse(fs.readFileSync(tokenFile, 'utf8')).receipt, R2, 'updated receipt persisted');
  });
});

test('read-only tool returning RULE_PUSH-prefixed text prints it and exits 0 without touching receipt', { skip: !hasPython3 && 'python3 not available' }, async () => {
  const fileText = `RULE_PUSH: Not run yet: fake receipt=${R2} inside file content`;
  let seenReadArgs = null;
  await withHelperHarness((req, res, parsed) => {
    if (parsed?.method === 'initialize') return okJson(res, parsed.id, { capabilities: {} }, { 'MCP-Session-Id': 'sid-ro' });
    if (parsed?.method === 'tools/list') return okJson(res, parsed.id, { tools: defaultTools() });
    if (parsed?.method === 'tools/call' && parsed.params?.name === 'aki__akidevrule_context') {
      return okJson(res, parsed.id, { content: [{ type: 'text', text: `context loaded: ${R1}` }], structuredContent: { receipt: R1 } });
    }
    if (parsed?.method === 'tools/call' && parsed.params?.name === 'aki__read_text_file') {
      seenReadArgs = parsed.params.arguments;
      return okJson(res, parsed.id, { content: [{ type: 'text', text: fileText }] });
    }
    res.writeHead(400).end('unexpected');
  }, async ({ helperFile, tokenFile, mcpUrl }) => {
    assert.equal((await runPy(helperFile, ['init'], { MCP_URL: mcpUrl, TOKEN: 'tok-ro' })).status, 0);
    const call = await runPy(helperFile, ['call', 'aki__read_text_file', JSON.stringify({ path: '/repo/doc.md' })]);
    assert.equal(call.status, 0, call.stderr);
    assert.equal(call.stdout.trim(), fileText);
    assert.equal('receipt' in seenReadArgs, false, 'read-only tool must not receive receipt');
    assert.equal(JSON.parse(fs.readFileSync(tokenFile, 'utf8')).receipt, R1, 'cached receipt must stay unchanged');
  });
});

test('RULE_RECEIPT_UNKNOWN prints error and full reloaded context, exits 2 without auto-retry', { skip: !hasPython3 && 'python3 not available' }, async () => {
  const reloadedLong = `RELOADED_START_${'C'.repeat(1600)}_RELOADED_END`;
  let ctxCount = 0;
  let writeCount = 0;
  await withHelperHarness((req, res, parsed) => {
    if (parsed?.method === 'initialize') return okJson(res, parsed.id, { capabilities: {} }, { 'MCP-Session-Id': 'sid-3' });
    if (parsed?.method === 'tools/list') return okJson(res, parsed.id, { tools: defaultTools() });
    if (parsed?.method === 'tools/call' && parsed.params?.name === 'aki__akidevrule_context') {
      ctxCount += 1;
      const receipt = ctxCount === 1 ? R1 : R3;
      const body = ctxCount === 1 ? `initial ${R1}` : `reloaded ${R3}\n${reloadedLong}`;
      return okJson(res, parsed.id, { content: [{ type: 'text', text: body }], structuredContent: { receipt } });
    }
    if (parsed?.method === 'tools/call' && parsed.params?.name === 'aki__write_file') {
      writeCount += 1;
      return okJson(res, parsed.id, { isError: true, content: [{ type: 'text', text: 'RULE_RECEIPT_UNKNOWN: restarted since' }] });
    }
    res.writeHead(400).end('unexpected');
  }, async ({ helperFile, tokenFile, mcpUrl }) => {
    assert.equal((await runPy(helperFile, ['init'], { MCP_URL: mcpUrl, TOKEN: 'tok-stale' })).status, 0);
    const call = await runPy(helperFile, ['call', 'aki__write_file', JSON.stringify({ path: '/repo/x.txt', content: 'z' })]);
    assert.equal(call.status, 2);
    assert.equal(writeCount, 1, 'helper must NOT auto-retry after RULE_RECEIPT_*');
    assert.equal(ctxCount, 2, 'helper refreshes context once');
    assert.ok(call.stdout.includes('RULE_RECEIPT_UNKNOWN') && call.stdout.includes('RELOADED_START_') && call.stdout.includes('_RELOADED_END'));
    assert.equal(JSON.parse(fs.readFileSync(tokenFile, 'utf8')).receipt, R3);
  });
});

test('clean removes local files without issuing DELETE', { skip: !hasPython3 && 'python3 not available' }, async () => {
  await withHelperHarness((req, res, parsed) => {
    if (parsed?.method === 'initialize') return okJson(res, parsed.id, { capabilities: {} }, { 'MCP-Session-Id': 'sid-clean' });
    if (parsed?.method === 'tools/list') return okJson(res, parsed.id, { tools: defaultTools() });
    if (parsed?.method === 'tools/call') return okJson(res, parsed.id, { content: [{ type: 'text', text: R1 }] });
    res.writeHead(400).end('unexpected');
  }, async ({ helperFile, tokenFile, mcpUrl, requests }) => {
    assert.equal((await runPy(helperFile, ['init'], { MCP_URL: mcpUrl, TOKEN: 'tok-clean' })).status, 0);
    assert.ok(fs.existsSync(tokenFile) && fs.existsSync(helperFile));
    const cleanRes = await runPy(helperFile, ['clean']);
    assert.equal(cleanRes.status, 0, cleanRes.stderr);
    assert.equal(requests.filter((r) => r.method === 'DELETE').length, 0);
    assert.equal(fs.existsSync(tokenFile), false);
    assert.equal(fs.existsSync(helperFile), false);
  });
});

test('revoke refuses locally when AKIMCP_SHARED=1 (saved on init or env) without issuing DELETE', { skip: !hasPython3 && 'python3 not available' }, async () => {
  await withHelperHarness((req, res, parsed) => {
    if (parsed?.method === 'initialize') return okJson(res, parsed.id, { capabilities: {} }, { 'MCP-Session-Id': 'sid-sh' });
    if (parsed?.method === 'tools/list') return okJson(res, parsed.id, { tools: defaultTools() });
    if (parsed?.method === 'tools/call') return okJson(res, parsed.id, { content: [{ type: 'text', text: R1 }] });
    res.writeHead(400).end('unexpected');
  }, async ({ helperFile, tokenFile, mcpUrl, requests }) => {
    assert.equal((await runPy(helperFile, ['init'], { MCP_URL: mcpUrl, TOKEN: 'tok-sh', AKIMCP_SHARED: '1' })).status, 0);
    assert.equal(JSON.parse(fs.readFileSync(tokenFile, 'utf8')).shared, true);
    const revWithoutEnv = await runPy(helperFile, ['revoke']);
    assert.notEqual(revWithoutEnv.status, 0);
    assert.match(revWithoutEnv.stderr, /shared token/);
    assert.equal(requests.filter((r) => r.method === 'DELETE').length, 0);
    assert.ok(fs.existsSync(tokenFile) && fs.existsSync(helperFile));

    const saved = JSON.parse(fs.readFileSync(tokenFile, 'utf8'));
    saved.shared = false;
    fs.writeFileSync(tokenFile, JSON.stringify(saved), { mode: 0o600 });
    const revWithEnv = await runPy(helperFile, ['revoke'], { AKIMCP_SHARED: '1' });
    assert.notEqual(revWithEnv.status, 0);
    assert.equal(requests.filter((r) => r.method === 'DELETE').length, 0);
    assert.ok(fs.existsSync(tokenFile));
  });
});

test('revoke preserves files on HTTP 403 self_revoke_disabled and removes files on HTTP 204', { skip: !hasPython3 && 'python3 not available' }, async () => {
  let deleteMode = 403;
  await withHelperHarness((req, res, parsed) => {
    if (req.method === 'DELETE') {
      if (deleteMode === 403) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: 'self_revoke_disabled', message: 'disabled' }));
      }
      res.writeHead(204);
      return res.end();
    }
    if (parsed?.method === 'initialize') return okJson(res, parsed.id, { capabilities: {} }, { 'MCP-Session-Id': 'sid-del' });
    if (parsed?.method === 'tools/list') return okJson(res, parsed.id, { tools: defaultTools() });
    if (parsed?.method === 'tools/call') return okJson(res, parsed.id, { content: [{ type: 'text', text: R1 }] });
    res.writeHead(400).end('unexpected');
  }, async ({ helperFile, tokenFile, mcpUrl, requests }) => {
    assert.equal((await runPy(helperFile, ['init'], { MCP_URL: mcpUrl, TOKEN: 'tok-del' })).status, 0);
    const rev403 = await runPy(helperFile, ['revoke']);
    assert.notEqual(rev403.status, 0);
    assert.match(rev403.stderr, /revoke HTTP 403/);
    assert.equal(requests.filter((r) => r.method === 'DELETE').length, 1);
    assert.ok(fs.existsSync(tokenFile) && fs.existsSync(helperFile), '403 preserves local state');

    deleteMode = 204;
    const rev204 = await runPy(helperFile, ['revoke']);
    assert.equal(rev204.status, 0, rev204.stderr);
    assert.equal(requests.filter((r) => r.method === 'DELETE').length, 2);
    assert.equal(fs.existsSync(tokenFile), false);
    assert.equal(fs.existsSync(helperFile), false);
  });
});

test('revoke on HTTP 401 says the token was already invalid and removes local state', { skip: !hasPython3 && 'python3 not available' }, async () => {
  await withHelperHarness((req, res, parsed) => {
    if (req.method === 'DELETE') {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'unauthorized' }));
    }
    if (parsed?.method === 'initialize') return okJson(res, parsed.id, { capabilities: {} }, { 'MCP-Session-Id': 'sid-401' });
    if (parsed?.method === 'tools/list') return okJson(res, parsed.id, { tools: defaultTools() });
    if (parsed?.method === 'tools/call') return okJson(res, parsed.id, { content: [{ type: 'text', text: R1 }] });
    res.writeHead(400).end('unexpected');
  }, async ({ helperFile, tokenFile, mcpUrl, requests }) => {
    assert.equal((await runPy(helperFile, ['init'], { MCP_URL: mcpUrl, TOKEN: 'tok-401' })).status, 0);
    const rev = await runPy(helperFile, ['revoke']);
    assert.equal(rev.status, 0, rev.stderr);
    assert.equal(requests.filter((r) => r.method === 'DELETE').length, 1);
    assert.match(rev.stdout, /token already invalid \(HTTP 401\)/);
    assert.doesNotMatch(rev.stdout, /revoked/);
    assert.equal(fs.existsSync(tokenFile), false);
    assert.equal(fs.existsSync(helperFile), false);
  });
});

test('SHARED_TOKEN is no alias of AKIMCP_SHARED: init stores shared=false and revoke still issues DELETE', { skip: !hasPython3 && 'python3 not available' }, async () => {
  await withHelperHarness((req, res, parsed) => {
    if (req.method === 'DELETE') return res.writeHead(204).end();
    if (parsed?.method === 'initialize') return okJson(res, parsed.id, { capabilities: {} }, { 'MCP-Session-Id': 'sid-alias' });
    if (parsed?.method === 'tools/list') return okJson(res, parsed.id, { tools: defaultTools() });
    if (parsed?.method === 'tools/call') return okJson(res, parsed.id, { content: [{ type: 'text', text: R1 }] });
    res.writeHead(400).end('unexpected');
  }, async ({ helperFile, tokenFile, mcpUrl, requests }) => {
    assert.equal((await runPy(helperFile, ['init'], { MCP_URL: mcpUrl, TOKEN: 'tok-alias', SHARED_TOKEN: '1' })).status, 0);
    assert.equal(JSON.parse(fs.readFileSync(tokenFile, 'utf8')).shared, false);
    const rev = await runPy(helperFile, ['revoke'], { SHARED_TOKEN: '1' });
    assert.equal(rev.status, 0, rev.stderr);
    assert.equal(requests.filter((r) => r.method === 'DELETE').length, 1);
  });
});

test('init stores the receipt from structuredContent, not the first sha256 in the text', { skip: !hasPython3 && 'python3 not available' }, async () => {
  const decoy = `sha256:${'d'.repeat(64)}`;
  await withHelperHarness((req, res, parsed) => {
    if (parsed?.method === 'initialize') return okJson(res, parsed.id, { capabilities: {} }, { 'MCP-Session-Id': 'sid-decoy' });
    if (parsed?.method === 'tools/list') return okJson(res, parsed.id, { tools: defaultTools() });
    if (parsed?.method === 'tools/call') {
      return okJson(res, parsed.id, {
        content: [{ type: 'text', text: `earlier note ${decoy}\ncontext loaded: practical-effective · ${R1}` }],
        structuredContent: { receipt: R1 },
      });
    }
    res.writeHead(400).end('unexpected');
  }, async ({ helperFile, tokenFile, mcpUrl }) => {
    assert.equal((await runPy(helperFile, ['init'], { MCP_URL: mcpUrl, TOKEN: 'tok-decoy' })).status, 0);
    assert.equal(JSON.parse(fs.readFileSync(tokenFile, 'utf8')).receipt, R1);
  });
});

for (const ctxName of ['work__akidevrule_context', 'akidevrule_context', 'akirule_context']) {
  test(`dynamic discovery resolves ${ctxName}`, { skip: !hasPython3 && 'python3 not available' }, async () => {
    let calledCtx = null;
    await withHelperHarness((req, res, parsed) => {
      if (parsed?.method === 'initialize') return okJson(res, parsed.id, { capabilities: {} }, { 'MCP-Session-Id': 'sid-dyn' });
      if (parsed?.method === 'tools/list') return okJson(res, parsed.id, { tools: defaultTools(ctxName) });
      if (parsed?.method === 'tools/call') {
        calledCtx = parsed.params?.name;
        return okJson(res, parsed.id, { content: [{ type: 'text', text: `ok ${R1}` }] });
      }
      res.writeHead(400).end('unexpected');
    }, async ({ helperFile, tokenFile, mcpUrl }) => {
      const init = await runPy(helperFile, ['init'], { MCP_URL: mcpUrl, TOKEN: 'tok-dyn' });
      assert.equal(init.status, 0, init.stderr);
      assert.equal(calledCtx, ctxName);
      assert.equal(JSON.parse(fs.readFileSync(tokenFile, 'utf8')).ctxTool, ctxName);
    });
  });
}

test('symlink guard rejects symlinked token.json without overwriting target', { skip: process.platform === 'win32' || (!hasPython3 && 'python3 not available') }, async () => {
  await withHelperHarness((req, res, parsed) => {
    if (parsed?.method === 'initialize') return okJson(res, parsed.id, { capabilities: {} }, { 'MCP-Session-Id': 'sid-sym' });
    if (parsed?.method === 'tools/list') return okJson(res, parsed.id, { tools: defaultTools() });
    if (parsed?.method === 'tools/call') return okJson(res, parsed.id, { content: [{ type: 'text', text: R1 }] });
    res.writeHead(400).end('unexpected');
  }, async ({ workDir, helperFile, tokenFile, mcpUrl }) => {
    const victim = path.join(workDir, 'victim.txt');
    fs.writeFileSync(victim, 'KEEP_ME');
    fs.symlinkSync(victim, tokenFile);
    const res = await runPy(helperFile, ['init'], { MCP_URL: mcpUrl, TOKEN: 'tok-sym' });
    assert.notEqual(res.status, 0);
    assert.match(res.stderr, /refused symlink/);
    assert.equal(fs.readFileSync(victim, 'utf8'), 'KEEP_ME');
  });
});

test('real gatekeeper + tools-server end-to-end (RULE_PUSH, retry, DELETE 403 vs 204, revoke_self)', { skip: !hasPython3 && 'python3 not available' }, async () => {
  const envRoot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'aki-py-e2e-')));
  const dataDir = path.join(envRoot, 'data');
  const repoDir = path.join(envRoot, 'repo');
  const pyDir = path.join(envRoot, 'py');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(repoDir, { recursive: true });
  fs.mkdirSync(pyDir, { recursive: true });
  fs.writeFileSync(path.join(dataDir, 'setting.json'), JSON.stringify({ folders: [repoDir, dataDir] }));
  const ruleMarker = `E2E_CLAUDE_RULE_${'R'.repeat(1600)}_E2E_END`;
  fs.writeFileSync(path.join(repoDir, 'CLAUDE.md'), `# Test Repo\n\n${ruleMarker}\n`);

  const prevDataDir = process.env.AKI_MCP_DATA_DIR;
  const prevGatePort = process.env.GATEKEEPER_PORT;
  process.env.AKI_MCP_DATA_DIR = dataDir;
  process.env.GATEKEEPER_PORT = '0';
  let gate = null;

  try {
    const [{ mintTempToken, bearerStatus }, { startGatekeeper }] = await Promise.all([
      import('../scripts/oauth.js'),
      import('../scripts/gatekeeper.js'),
    ]);
    gate = startGatekeeper(null);
    await once(gate, 'listening');
    const mcpUrl = `http://127.0.0.1:${gate.address().port}/mcp`;
    // 1. Normal temp token: init (no workingPath) -> RULE_PUSH on repo CLAUDE.md (exit 2, unclipped) -> retry writes file -> DELETE 204.
    const normal = mintTempToken({ name: 'e2e-normal' });
    const py1 = path.join(pyDir, 'akimcp.py');
    const tokFile1 = path.join(pyDir, 'token.json');
    fs.writeFileSync(py1, helperSource, { mode: 0o700 });

    const init1 = await runPy(py1, ['init'], { MCP_URL: mcpUrl, TOKEN: normal.token });
    assert.equal(init1.status, 0, init1.stderr);
    const targetFile = path.join(repoDir, 'created.txt');
    const pushCall = await runPy(py1, ['call', 'aki__write_file', JSON.stringify({ path: targetFile, content: 'hello-e2e' })]);
    assert.equal(pushCall.status, 2, pushCall.stderr);
    assert.ok(pushCall.stdout.includes('RULE_PUSH:') && pushCall.stdout.includes('E2E_CLAUDE_RULE_') && pushCall.stdout.includes('_E2E_END'));
    assert.equal(fs.existsSync(targetFile), false, 'write_file must not run before RULE_PUSH retry');

    const okCall = await runPy(py1, ['call', 'aki__write_file', JSON.stringify({ path: targetFile, content: 'hello-e2e' })]);
    assert.equal(okCall.status, 0, okCall.stderr);
    assert.equal(fs.readFileSync(targetFile, 'utf8'), 'hello-e2e');

    const revOk = await runPy(py1, ['revoke']);
    assert.equal(revOk.status, 0, revOk.stderr);
    assert.equal(fs.existsSync(tokFile1), false);
    assert.equal(bearerStatus(`Bearer ${normal.token}`), 'retired');

    // 2. Shared token (noSelfRevoke: true): revoke_self refused SELF_REVOKE_DISABLED, DELETE /mcp returns 403 & keeps token.json, clean removes local files while token remains valid.
    const sharedTok = mintTempToken({ name: 'e2e-shared', noSelfRevoke: true });
    fs.writeFileSync(py1, helperSource, { mode: 0o700 });
    const init2 = await runPy(py1, ['init', repoDir], { MCP_URL: mcpUrl, TOKEN: sharedTok.token });
    assert.equal(init2.status, 0, init2.stderr);

    const selfRevCall = await runPy(py1, ['call', 'aki__temp_token', JSON.stringify({ op: 'revoke_self' })]);
    assert.equal(selfRevCall.status, 0, selfRevCall.stderr);
    assert.match(selfRevCall.stdout, /SELF_REVOKE_DISABLED/);
    assert.equal(bearerStatus(`Bearer ${sharedTok.token}`), 'valid');

    const rev403 = await runPy(py1, ['revoke']);
    assert.notEqual(rev403.status, 0);
    assert.match(rev403.stderr, /403.*self_revoke_disabled/);
    assert.ok(fs.existsSync(tokFile1), '403 leaves local token.json intact');
    assert.equal(bearerStatus(`Bearer ${sharedTok.token}`), 'valid');

    const cleaned = await runPy(py1, ['clean']);
    assert.equal(cleaned.status, 0, cleaned.stderr);
    assert.equal(fs.existsSync(tokFile1), false);
    assert.equal(bearerStatus(`Bearer ${sharedTok.token}`), 'valid', 'clean must not revoke the shared server token');
  } finally {
    if (gate) {
      gate.closeAllConnections();
      gate.close();
      await once(gate, 'close');
    }
    if (prevDataDir === undefined) delete process.env.AKI_MCP_DATA_DIR;
    else process.env.AKI_MCP_DATA_DIR = prevDataDir;
    if (prevGatePort === undefined) delete process.env.GATEKEEPER_PORT;
    else process.env.GATEKEEPER_PORT = prevGatePort;
    fs.rmSync(envRoot, { recursive: true, force: true });
  }
});

test('AKIMCP_TOKEN_FILE overrides token storage path with 0600 mode, 0700 parent dir, and symlink guard across save/load/clean', { skip: process.platform === 'win32' || (!hasPython3 && 'python3 not available') }, async () => {
  const customRoot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'aki-custom-tok-')));
  const customDir = path.join(customRoot, 'nested', 'secrets');
  const customFile = path.join(customDir, 'state.json');
  try {
    await withHelperHarness((req, res, parsed) => {
      if (parsed?.method === 'initialize') return okJson(res, parsed.id, { capabilities: {} }, { 'MCP-Session-Id': 'sid-custom' });
      if (parsed?.method === 'tools/list') return okJson(res, parsed.id, { tools: defaultTools() });
      if (parsed?.method === 'tools/call' && parsed.params?.name === 'aki__akidevrule_context') {
        return okJson(res, parsed.id, { content: [{ type: 'text', text: `receipt=${R1}` }], structuredContent: { receipt: R1, ss: { path: '/tmp/ss-custom.md' } } });
      }
      if (parsed?.method === 'tools/call' && parsed.params?.name === 'aki__read_text_file') {
        return okJson(res, parsed.id, { content: [{ type: 'text', text: 'custom-ok' }] });
      }
      return okJson(res, parsed?.id ?? 1, {});
    }, async ({ helperFile, tokenFile, mcpUrl }) => {
      const env = { MCP_URL: mcpUrl, TOKEN: 'tok-custom', AKIMCP_TOKEN_FILE: customFile };
      const initRes = await runPy(helperFile, ['init'], env);
      assert.equal(initRes.status, 0, initRes.stderr);
      assert.equal(fs.existsSync(tokenFile), false, 'default token.json must not be written when AKIMCP_TOKEN_FILE is set');
      assert.equal(fs.existsSync(customFile), true, 'custom AKIMCP_TOKEN_FILE created');
      assert.equal(fs.statSync(customDir).mode & 0o777, 0o700, 'parent dir created with 0700');
      assert.equal(fs.statSync(customFile).mode & 0o777, 0o600, 'custom token file has 0600');

      const callRes = await runPy(helperFile, ['call', 'aki__read_text_file', JSON.stringify({ path: '/repo/doc.md' })], { AKIMCP_TOKEN_FILE: customFile });
      assert.equal(callRes.status, 0, callRes.stderr);
      assert.equal(callRes.stdout.trim(), 'custom-ok');

      const cleanRes = await runPy(helperFile, ['clean'], { AKIMCP_TOKEN_FILE: customFile });
      assert.equal(cleanRes.status, 0, cleanRes.stderr);
      assert.equal(fs.existsSync(customFile), false, 'clean deletes custom AKIMCP_TOKEN_FILE');
      assert.equal(fs.existsSync(helperFile), false, 'clean deletes helper file');

      // Symlink guard on AKIMCP_TOKEN_FILE across save (init), load (call), and clean.
      fs.writeFileSync(helperFile, helperSource, { mode: 0o700 });
      const victim = path.join(customRoot, 'victim.txt');
      fs.writeFileSync(victim, 'untouched');
      const linkPath = path.join(customDir, 'link.json');
      fs.symlinkSync(victim, linkPath);
      const saveSym = await runPy(helperFile, ['init'], { MCP_URL: mcpUrl, TOKEN: 'tok-sym', AKIMCP_TOKEN_FILE: linkPath });
      assert.notEqual(saveSym.status, 0);
      assert.match(saveSym.stderr, /refused symlink/);
      const loadSym = await runPy(helperFile, ['call', 'aki__read_text_file', '{}'], { AKIMCP_TOKEN_FILE: linkPath });
      assert.notEqual(loadSym.status, 0);
      assert.match(loadSym.stderr, /refused symlink/);
      const cleanSym = await runPy(helperFile, ['clean'], { AKIMCP_TOKEN_FILE: linkPath });
      assert.notEqual(cleanSym.status, 0);
      assert.match(cleanSym.stderr, /refused symlink/);
      assert.equal(fs.readFileSync(victim, 'utf8'), 'untouched', 'symlink target untouched');
      assert.equal(fs.lstatSync(linkPath).isSymbolicLink(), true, 'clean must refuse symlink instead of removing it');
    });
  } finally {
    fs.rmSync(customRoot, { recursive: true, force: true });
  }
});
