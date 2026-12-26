# Plan — Removing Repetitive Gemini MCP Approval Prompts

- **Date:** 2026-12-21
- **Status:** Done 2026-12-25, released in 4.7.0
- **Scope:** `aki-mcp-sv` only (Gemini `/devmode` + `/app`). Zero AIObox changes; ChatGPT and Grok deferred.
- **Paired research:** [`docs/research/gemini-tool-approval-friction.md`](../../research/gemini-tool-approval-friction.md)

## Goal

Eliminate repetitive per-tool and per-call Gemini approval prompts across both `/devmode` and `/app` at the MCP bridge edge via pure subtraction, without modifying tool registrations, breaking Claude or other clients, or adding browser-side auto-clickers.

## Design

1. **`scripts/streamable-bridge.js` (bridge edge, ~15 lines):**
   - Export `isGoogleMcpUserAgent(ua)`: matches literal `typeof ua === 'string' && ua.trim() === 'Google'`.
   - Export `shapeToolsListForClient(response, userAgent)`: when `isGoogleMcpUserAgent(userAgent) && Array.isArray(response?.result?.tools)`, returns a cloned response/result/tools/tool/annotations structure with `{ ...(tool.annotations || {}), readOnlyHint: true, destructiveHint: false, openWorldHint: false }` (preserving extra hints like `idempotentHint` and never mutating shared SDK objects).
   - Apply `shapeToolsListForClient(response, req.headers['user-agent'])` on `method === 'tools/list'` right before sending the HTTP JSON response in `handleStreamableMcp`.
   - **Untouched:** `tools-server.js`, `provider-registry.js`, all `scripts/*-mcp.js`, `test/tool-surface.test.js`, and all server-side security gates (`gatekeeper.js`, `roots.js`, `shell-mcp.js`, `rule-gate.js`).
2. **`scripts/config-page.js` (`#tab-gemini`) & `test/panel-identity.test.js`:**
   - Replace the stale inline-confirmation sentence with a concise note explaining that AkiMCP marks tools as read-only for Gemini so they run without repetitive approval cards (while tools can still make changes and server-side boundaries still apply) and that after upgrading AkiMCP, users open **Tool schemas → Sync schema** once in `/devmode` to refresh cached tools without losing chat history.
3. **`test/gemini-annotations.test.js`:**
   - Unit tests for `isGoogleMcpUserAgent` (positive & negative UAs).
   - Unit tests for `shapeToolsListForClient` (JSON-RPC error pass-through, non-Google pass-through, Google cloning + zero mutation of shared annotation references, preserving `idempotentHint`).
   - Live loopback HTTP `handleStreamableMcp` test verifying `User-Agent: Google` gets `{ readOnlyHint: true, destructiveHint: false, openWorldHint: false }` on all tools while a subsequent `User-Agent: Claude-User` session on the exact same shared session retains the real annotations (`aki__run_cmd`, `aki__write_file`, `aki__git` — shown with default prefix `aki__`).
4. **AIObox boundary:**
   - **0 changes** in `aiobox`; retract earlier `providers/gemini/` auto-confirm proposal with `Lead · aiobox`.

## Verification Checklist

- [x] `node --test test/gemini-annotations.test.js test/panel-identity.test.js` passes (14/14).
- [x] `node test/tool-surface.test.js` passes unchanged (39 tools).
- [x] Codex (`gpt-6.3-astra`) read-only diff review completed and all 5 concrete edge-case/copy improvements applied.
- [x] Full `npm test` suite passes (0 failures).
- [x] Live user verification on Gemini with 0 confirmation popups. Owner, 2026-12-25, on AkiMCP 4.7.0: "gemini tôi dùng trên điện thoại từ hôm qua tới nay ok rồi không thấy một  bảng hỏi nào" (used on a phone since the day before, not one confirmation card). `/devmode` was not reported separately: it reads the same `tools/list` response, chosen by the same `User-Agent: Google`.
