# Connecting to AkiMCP over HTTP
> Guide rev 7 · AkiMCP 4.5+

## 0. Kickoff block
````text
I own this AkiMCP server. Connect to MCP_URL using TOKEN by following GUIDE, then wait for my task. When I say the work is done, revoke the token and remove any saved state/helper files as section 4 describes (DELETE MCP_URL, or aki__temp_token op="revoke_self" for POST-only clients).
GUIDE: https://akimcp.top/guide/mcp-http.md
MCP_URL: https://<owner-host>/mcp
TOKEN: <temporary token>
NAME: <optional token name — omitted when unnamed>
AKIMCP_SHARED=1 (optional — present when shared / self-revoke disabled)
````
`TOKEN` defaults to 4h (owner may extend in panel); ends on revoke, expiry, or a full roll (4.5+ keeps it across restarts).

## 1. Token & state storage (most persistent private `0600`)
Never print, commit, or serve `TOKEN` (no chat, commits, URLs, logs, CLI `argv`). Keep `{url, token, name, sid, receipt, ss, shared, ctxTool, gatedTools}` in one `0600` file (atomic write, no symlink) at the first safe tier:
1. **Verified kickoff `GUIDE`:** if the kickoff names a verified guide (`0600`, gitignored, unserved/`HTTP 403` canary, `clean` before export/share), follow it; do not downgrade to `/tmp`.
2. **Persistent `$HOME` (default):** `$HOME/.akimcp/token.json` (`0600`, dir `0700`) beside `akimcp.py` when `$HOME` persists (or client/shell secrets on shared hosts).
3. **Verified workspace file (only when `$HOME` and `/tmp` wipe):** a non-symlink `0600` file masked by `.gitignore` and verified via a harmless nonce probe not served locally (`HTTP 403`/`404` or unserved); never auto-edit dev-server config; delete before export/share.
4. **`/tmp` fallback / fail closed:** `/tmp/akimcp/token.json` (`0600`, dir `0700`) only when no safer persistent path exists or checks fail; if missing/`401` after compaction, fail closed and ask for a new kickoff — never scan other `/tmp/*` files, logs, or caches.

## 2. Handshake & reusable helper
One JSON-RPC 2.0 object per `POST` to `MCP_URL` (plain JSON; CORS exposes `MCP-Session-Id`, allows `DELETE`). Headers: `Authorization: Bearer <TOKEN>`, `Content-Type: application/json`, `Accept: application/json, text/event-stream`, `MCP-Protocol-Version: 2025-06-18`, `User-Agent: akimcp-client/1.0`, plus `MCP-Session-Id` after `initialize`.
1. **`initialize`** → save `MCP-Session-Id` (`notifications/initialized` optional, `202`).
2. **`tools/list`** → discover context and receipt-gated tools (`aki__` by default).
3. **`tools/call` `<ctxTool>`** → `{}` on cold kickoff, or `{"workingPath":"/abs/path/to/repo"}` once a repo is named (`ss` on later calls). Save `receipt` (`sha256:<64 hex>`) and `ss`; gated tools refuse without `receipt`.

### 2a. Reusable Python 3 helper (write once, call in 1 line)
Run `mkdir -p -m 700 "$HOME/.akimcp"` (or `/tmp/akimcp` fallback), save `akimcp.py`, then run `MCP_URL=... TOKEN=... NAME=... AKIMCP_SHARED=1 python3 "$HOME/.akimcp/akimcp.py" init [workingPath]` (`AKIMCP_TOKEN_FILE=<path>` overrides token path; omit `NAME`/`AKIMCP_SHARED` when absent; secrets via env, never `argv`):
````python
#!/usr/bin/env python3
import json, os, re, sys, tempfile, urllib.error as ue, urllib.request as ur
D = os.path.dirname(os.path.abspath(__file__)); F = os.environ.get("AKIMCP_TOKEN_FILE") or os.path.join(D, "token.json")
PV, UA = "2025-06-18", "akimcp-client/1.0"
def save(s):
  if os.path.islink(F): sys.exit(f"refused symlink: {F}")
  fd = os.path.dirname(os.path.abspath(F)); os.makedirs(fd, mode=0o700, exist_ok=True); os.umask(0o077)
  with tempfile.NamedTemporaryFile("w", dir=fd, delete=False, encoding="utf-8") as f: json.dump(s, f); t = f.name
  os.chmod(t, 0o600); os.replace(t, F)
def load():
  if os.path.islink(F): sys.exit(f"refused symlink: {F}")
  with open(F, encoding="utf-8") as f: return json.load(f)
def clean():
  if os.path.islink(F): sys.exit(f"refused symlink: {F}")
  for p in (F, os.path.abspath(__file__)):
    if os.path.exists(p) or os.path.islink(p): os.remove(p)
def hd(x): return {k.lower(): v for k, v in x.items()}
def req(u, tok, b=None, sid=None, m="POST"):
  h = {"Authorization": f"Bearer {tok}", "Accept": "application/json, text/event-stream", "MCP-Protocol-Version": PV, "User-Agent": UA}
  if b is not None: h["Content-Type"] = "application/json"
  if sid: h["MCP-Session-Id"] = sid
  r = ur.Request(u, data=(json.dumps(b).encode() if b is not None else None), headers=h, method=m)
  try:
    with ur.urlopen(r, timeout=60) as p: return p.status, hd(p.headers), p.read().decode("utf-8", "replace")
  except ue.HTTPError as e: return e.code, hd(e.headers), e.read().decode("utf-8", "replace")
def hs(s):
  st, h, b = req(s["url"], s["token"], {"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": PV, "capabilities": {}, "clientInfo": {"name": "web-chat-agent", "version": "1.0.0"}}})
  if st != 200 or not h.get("mcp-session-id"): sys.exit(f"init HTTP {st}: {b[:200]}")
  s["sid"] = h["mcp-session-id"]; save(s); return s
def rpc(s, m, p):
  pl = {"jsonrpc": "2.0", "id": 2, "method": m, "params": p}
  st, _, b = req(s["url"], s["token"], pl, s.get("sid"))
  if st == 404: s = hs(s); st, _, b = req(s["url"], s["token"], pl, s["sid"])
  if st == 401: sys.exit("HTTP 401: token expired or revoked; ask owner for a new kickoff")
  if st != 200: sys.exit(f"HTTP {st}: {b[:240]}")
  d = json.loads(b)
  if isinstance(d, dict) and "error" in d: sys.exit(f"RPC error: {d['error']}")
  return d
def tc(s, n, a):
  res = rpc(s, "tools/call", {"name": n, "arguments": a}).get("result", {})
  parts = [c.get("text", "") for c in (res.get("content") or []) if isinstance(c, dict) and c.get("text")]
  return res, parts, "\n\n".join(parts)
def discover(s, refresh=False):
  if not refresh and s.get("ctxTool") and isinstance(s.get("gatedTools"), list): return s["ctxTool"], s["gatedTools"]
  tools = rpc(s, "tools/list", {})["result"]["tools"]
  ctx_tool, fb, gated = None, None, []
  for t in tools:
    name, props = t["name"], (t.get("inputSchema") or {}).get("properties") or {}
    if "receipt" in props: gated.append(name)
    if not ctx_tool and "workingPath" in props and "ss" in props and re.search(r"(?:akidevrule|akirule|rule|aki).*context$", name, re.I): ctx_tool = name
    elif not fb and name.endswith("akidevrule_context"): fb = name
  ctx_tool = ctx_tool or fb
  if not ctx_tool: sys.exit("rule-context tool not found in tools/list")
  s["ctxTool"], s["gatedTools"] = ctx_tool, gated; save(s); return ctx_tool, gated
def ctx(s, wp=None):
  wp = wp or s.get("wp")
  if wp: s["wp"] = wp
  ct, _ = discover(s, refresh=True)
  res, _, txt = tc(s, ct, {k: v for k, v in (("workingPath", wp), ("ss", s.get("ss"))) if v})
  rc = (res.get("structuredContent") or {}).get("receipt") or (re.search(r"sha256:[0-9a-f]{64}", txt) or [None])[0]
  if rc: s["receipt"] = rc
  ss = ((res.get("structuredContent") or {}).get("ss") or {}).get("path")
  if ss: s["ss"] = ss
  save(s); return txt
cmd = sys.argv[1] if len(sys.argv) > 1 else ""
if cmd == "init":
  s = hs({"url": os.environ["MCP_URL"], "token": os.environ["TOKEN"], "name": os.environ.get("NAME") or None, "shared": os.environ.get("AKIMCP_SHARED") == "1"})
  print(ctx(s, sys.argv[2] if len(sys.argv) > 2 else None))
elif cmd == "ctx": print(ctx(load(), sys.argv[2] if len(sys.argv) > 2 else None))
elif cmd == "list":
  for t in rpc(load(), "tools/list", {})["result"]["tools"]: print(t["name"], list((t.get("inputSchema") or {}).get("properties", {}).keys()))
elif cmd == "call":
  s, n, a = load(), sys.argv[2], json.loads(sys.argv[3]) if len(sys.argv) > 3 else {}
  _, gated = discover(s)
  if n in gated:
    if s.get("receipt") and "receipt" not in a: a["receipt"] = s["receipt"]
    if s.get("ss") and "ss" not in a: a["ss"] = s["ss"]
  res, parts, txt = tc(s, n, a)
  first = parts[0] if parts else ""
  if (n in gated or "receipt" in a) and first.startswith("RULE_PUSH:"):
    m = re.search(r"receipt=(sha256:[0-9a-f]{64})", first) or re.search(r"sha256:[0-9a-f]{64}", first)
    if m: s["receipt"] = m.group(m.lastindex or 0); save(s)
    print(txt); sys.exit(2)
  if res.get("isError") and "RULE_RECEIPT_" in first:
    print(txt); print("\n--- Reloaded rule context ---\n"); print(ctx(s)); sys.exit(2)
  print(txt)
elif cmd == "clean": clean(); print("local state removed")
elif cmd == "revoke":
  s = load()
  if s.get("shared") or os.environ.get("AKIMCP_SHARED") == "1": sys.exit("refused: shared token (AKIMCP_SHARED=1); run clean instead")
  st, _, b = req(s["url"], s["token"], None, s.get("sid"), "DELETE")
  if st in (200, 204): clean(); print(f"revoked (HTTP {st}); state removed")
  elif st == 401: clean(); print("token already invalid (HTTP 401); local state removed")
  else: sys.exit(f"revoke HTTP {st}: {b[:160]}")
````
1-line calls: `python3 "$HOME/.akimcp/akimcp.py" call aki__git '{"op":"status","repoPath":"/path"}'` (`ctx /path` binds a repo; after compaction run `ctx` and re-read `ss`; `clean` removes local files; exit `2` = read printed rules first).
### 2b. Non-Python clients
- **Node 18+:** mirror `akimcp.py` with `fetch()` + `0600` `token.json` per §1.
- **POSIX sh / curl 7.55+:** header via stdin, never `argv`: `printf 'Authorization: Bearer %s\n' "$TOKEN" | curl -sS -H @- -A 'akimcp-client/1.0' -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' -H 'MCP-Protocol-Version: 2025-06-18'`; check HTTP `200`, extract `MCP-Session-Id` (`awk -F':' 'tolower($1)=="mcp-session-id"{sub(/^[[:space:]]+/,"",$2); print $2; exit}'`).
- **Postman:** collection vars `mcp_url`, `token` (secret), `session_id`; on `initialize`: `const sid = pm.response.headers.get("MCP-Session-Id"); if (sid) pm.collectionVariables.set("session_id", sid);`.

## 3. Errors
| Code | Meaning | Action |
|---|---|---|
| `401 Unauthorized` | wrong/expired/revoked | after revoke: done; else fail closed, ask for new kickoff |
| `403 Forbidden` / `self_revoke_disabled` | WAF blocked UA, or shared token refused `DELETE` | send `User-Agent: akimcp-client/1.0`; on `self_revoke_disabled` run `clean` instead |
| `404 Session not found` | missing/stale `MCP-Session-Id` | re-run `initialize`, update `sid`, retry |
| `RULE_PUSH:` / `RULE_RECEIPT_*` (exit `2`) | new path/re-anchor rules or stale receipt | read printed rules/context, then re-call with updated `receipt` |
| connection error | server/tunnel down | tell owner; no retry loop |
## 4. Revoke & cleanup
Only when the owner says the work is done (never on compaction or transient errors), and never a token shared with others (`AKIMCP_SHARED=1` or `403 self_revoke_disabled` / `SELF_REVOKE_DISABLED` — run `python3 "$HOME/.akimcp/akimcp.py" clean` to delete local token/state and `akimcp.py`):
- **`DELETE`:** `python3 "$HOME/.akimcp/akimcp.py" revoke` (or §2b curl with `-f -X DELETE "$MCP_URL"`, then remove token file and helper). `2xx`/`401` → delete token file and helper; `403 self_revoke_disabled` → clean local files only; on network error ask owner to click **Revoke** in panel first.
- **POST-only (4.3.0+):** `aki__temp_token` `{"op":"revoke_self","receipt":"sha256:<64 hex>"}`, then delete token file and helper (blocked with `SELF_REVOKE_DISABLED` for shared tokens).
