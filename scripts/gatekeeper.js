// Public entry: OAuth AS (pre-issued client + DCR connectors) + Streamable HTTP /mcp via streamable-bridge.
// Runs in-process inside start.js (docs/plan/done/consolidate-mcp-tool-processes.md, Part B): startGatekeeper() returns the http.Server so the orchestrator can close it on shutdown.
import http from 'node:http';
import { loadOrCreatePassphrase, metadataHandlers, handleAuthorize, handleToken, handleRegister, handleRevoke, bearerPrincipal, revokeTempToken, noteTempTokenUse } from './oauth.js';
import { handleStreamableMcp, terminateSession, setBridgeOrigin } from './streamable-bridge.js';
import { log, logErr } from './log.js';
import { serveStatic } from './http.js';
import { recordCaller, createCallers } from './callers.js';
import { logSecurity } from './security-log.js';
import { failures, registrations, clientKey } from './rate-limit.js';
import { gatePort } from './userdata.js';
import { getListeningPorts } from './port-mcp.js';

// Only a rejected credential counts: protocol errors and unknown paths happen during normal connects and must never lock the owner out.
const FAILURE_STATUS = 401;
const OAUTH_PATHS = /^(\/\.well-known\/|\/authorize$|\/token$|\/revoke$)/;

function refuse(res, retryAfterSeconds) {
  res.writeHead(429, { 'Content-Type': 'text/plain', 'Retry-After': String(retryAfterSeconds) });
  res.end('too many failed attempts, try again later');
}

// origin: the public https origin, or null on loopback only. onFatal: a listen-socket error tears the whole stack down, so no orphaned hub is left.
export function startGatekeeper(origin = null, onFatal, { registrationsLimiter = registrations } = {}) {
  const port = gatePort();
  const getOrigin = typeof origin === 'function' ? origin : () => origin;
  setBridgeOrigin(getOrigin);
  loadOrCreatePassphrase();
  // No ingress, no OAuth metadata: the OAuth routes answer 503; evaluated dynamically so async tunnel failure drops OAuth discovery immediately.
  let cachedOrigin = null;
  let cachedMeta = null;
  const currentMeta = () => {
    const o = getOrigin();
    if (!o) return null;
    if (o !== cachedOrigin) { cachedOrigin = o; cachedMeta = metadataHandlers(o); }
    return cachedMeta;
  };
  const recordFailure = (key) => {
    if (failures.record(key)) logSecurity(`caller ${key} blocked after repeated failed attempts`);
  };
  const retiredCallers = createCallers();
  const noteRetiredBearer = (key) => {
    if (retiredCallers.recordCaller(key, '')) logSecurity(`/mcp old token from ${key} (rolled, revoked or expired), not counted as a failure: that connector must refresh or reconnect`);
  };
  // RFC 6750 § 3.1: a presented token that fails gets error="invalid_token", the cue for an OAuth client to refresh; on pure loopback there is no resource metadata to advertise.
  const bearerChallenge = (tokenPresented) => {
    const o = getOrigin();
    const params = [tokenPresented && 'error="invalid_token"', o && `resource_metadata="${o}/.well-known/oauth-protected-resource/mcp"`].filter(Boolean);
    return params.length ? `Bearer ${params.join(', ')}` : 'Bearer';
  };

  const route = async (req, res) => {
    const path = (req.url || '').split('?')[0];
    const t0 = Date.now();
    const isSecurityAccess = () => OAUTH_PATHS.test(path) || res.statusCode >= 500;
    res.on('finish', () => { if (isSecurityAccess()) log(`[gatekeeper] ${req.method} ${path} -> ${res.statusCode} ${Date.now() - t0}ms`); });

    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, MCP-Session-Id, MCP-Protocol-Version');
    res.setHeader('Access-Control-Expose-Headers', 'WWW-Authenticate, MCP-Session-Id, MCP-Protocol-Version');
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    const key = clientKey(req);
    if (path !== '/mcp') {
      const wait = failures.retryAfterSeconds(key);
      if (wait) return refuse(res, wait);
      res.on('finish', () => { if (res.statusCode === FAILURE_STATUS) recordFailure(key); });
    }

    // OAuth discovery + authorize are only meaningful with a public ingress (web clients). Local clients send the
    // Bearer token straight to /mcp and never touch these, so return 503 (not 404) when ingress is off.
    if ((path === '/.well-known/oauth-protected-resource' || path === '/.well-known/oauth-protected-resource/mcp') && req.method === 'GET') {
      const meta = currentMeta();
      if (!meta) { res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Remote ingress not configured — local MCP is active at /mcp'); }
      return meta.protectedResource(req, res);
    }
    if ((path === '/.well-known/oauth-authorization-server' || path === '/.well-known/oauth-authorization-server/mcp' || path === '/.well-known/openid-configuration' || path === '/.well-known/openid-configuration/mcp') && req.method === 'GET') {
      const meta = currentMeta();
      if (!meta) { res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Remote ingress not configured — local MCP is active at /mcp'); }
      return meta.authorizationServer(req, res);
    }
    if (path === '/register' && req.method === 'POST') {
      if (!getOrigin()) { res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Remote ingress not configured — local MCP is active at /mcp'); }
      const wait = registrationsLimiter.retryAfterSeconds(key);
      if (wait) return refuse(res, wait);
      registrationsLimiter.record(key);
      return handleRegister(req, res);
    }
    if (path === '/authorize' && (req.method === 'GET' || req.method === 'POST')) {
      const o = getOrigin();
      if (!o) { res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Remote ingress not configured — local MCP is active at /mcp'); }
      return handleAuthorize(req, res, loadOrCreatePassphrase(), o);
    }
    if (path === '/token' && req.method === 'POST') {
      if (!getOrigin()) { res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Remote ingress not configured — local MCP is active at /mcp'); }
      return handleToken(req, res);
    }
    if (path === '/revoke' && req.method === 'POST') {
      if (!getOrigin()) { res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Remote ingress not configured — local MCP is active at /mcp'); }
      return handleRevoke(req, res);
    }

    if (path === '/mcp') {
      const principal = bearerPrincipal(req.headers.authorization);
      if (principal.status !== 'valid') {
        if (principal.status === 'retired') {
          noteRetiredBearer(key);
        } else {
          const wait = failures.retryAfterSeconds(key);
          if (wait) return refuse(res, wait);
          // A request with no Authorization header at all is the probe every MCP client sends first to read this 401 challenge; an empty or non-Bearer header is still a wrong credential.
          if (req.headers.authorization !== undefined) {
            logSecurity(`/mcp rejected bearer from ${key}`);
            recordFailure(key);
          }
        }
        res.writeHead(401, { 'Content-Type': 'text/plain', 'WWW-Authenticate': bearerChallenge(req.headers.authorization !== undefined) });
        res.end('unauthorized');
        return;
      }
      const agent = req.headers['user-agent'] || 'no user-agent';
      if (recordCaller(key, agent)) logSecurity(`token used by new caller ${key} (${agent.slice(0, 64)})`);
      if (principal.kind === 'temp') noteTempTokenUse(principal.id, key, agent);
      if (req.method === 'POST') return handleStreamableMcp(req, res, principal);
      if (req.method === 'DELETE') {
        if (principal.kind === 'temp' && principal.noSelfRevoke) {
          res.writeHead(403, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({
            error: 'self_revoke_disabled',
            message: 'This shared temporary token cannot be self-revoked; only the owner can revoke it from the panel, CLI, or owner MCP.',
          }));
        }
        revokeTempToken(req.headers.authorization);
        const sid = req.headers['mcp-session-id'];
        if (sid) terminateSession(sid);
        res.writeHead(204);
        return res.end();
      }
      res.writeHead(405, { 'Content-Type': 'text/plain', Allow: 'POST, DELETE' });
      return res.end('server push not supported');
    }

    if (req.method === 'GET' && await serveStatic(res, path)) return;

    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('not found');
  };

  // A request that fails (body aborted mid-upload, body over the cap, a handler bug) ends that request only: an unhandled rejection here would end the process for every connected client.
  const server = http.createServer((req, res) => {
    route(req, res).catch((e) => {
      const status = e.statusCode || 500;
      if (status === 500) logErr(`[gatekeeper] ${req.method} ${(req.url || '').split('?')[0]} failed: ${e.message}`);
      if (res.headersSent) return res.destroy();
      res.writeHead(status, { 'Content-Type': 'text/plain', Connection: 'close' });
      res.end(status === 500 ? 'internal error' : e.message);
    });
  });

  server.on('error', async (e) => {
    const taken = e.code === 'EADDRINUSE';
    const [holder] = taken ? await getListeningPorts(port).catch(() => []) : [];
    const by = holder ? ` by ${holder.command ?? 'a program'} (pid ${holder.pid}; a running akimcp shows as node)` : '';
    logErr(`[gatekeeper] failed to listen on :${port}: ${taken ? `the port is already used${by}. Stop that program and start akimcp again, or give akimcp another port: akimcp --port <number>` : e.message}`);
    onFatal?.();
  });
  server.listen(port, '127.0.0.1', () => {
    log(`[gatekeeper] listening on 127.0.0.1:${port} (Local-First MCP engine active)`);
    const o = getOrigin();
    if (o) log(`[gatekeeper] public ingress attached: ${o}`);
  });

  return server;
}
