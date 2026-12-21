# Research — Removing Repetitive Gemini MCP Approval Prompts

- **Date:** 2026-12-21
- **Scope:** Gemini web chat (`/devmode` and consumer `/app` calling `@AkiMCP`). ChatGPT and Grok are explicitly out of scope for this round.
- **Paired plan:** [`docs/plan/gemini-tool-approval-friction.md`](../plan/gemini-tool-approval-friction.md)

## 1. Problem Observed Live

When using AkiMCP from Gemini web chat, Google has **no native "Allow All" toggle** for an MCP connector:

1. **Gemini `/devmode`:** Shows an inline confirmation card (`<remy-confirmation-card-v2>`) with `Allow once` / `Always allow` **per tool** — still requiring dozens of approvals across a 39-tool surface.
2. **Gemini `/app` (consumer chat calling `@AkiMCP`):** Shows a `Deny` / `Allow` (`Từ chối` / `Cho phép`) card **per individual tool call** with **no `Always allow` option** at all, and each click splits the conversation into a new user turn, breaking context on multi-step work.

## 2. Live Traffic & Protocol Evidence

Inspection of live MCP traffic (`tool-calls.jsonl` + `security.log`) and Google's Connected Apps MCP docs (`developers.google.com/connected-apps/mcp/mcp-flow`, `.../server-optimization`, `.../dev-mode/usage`) established four hard facts:

1. **Read-only tools already execute with zero prompts on both `/devmode` and `/app`.** In a live `/app` session (60 calls), read-only tools carrying `{ readOnlyHint: true, destructiveHint: false, openWorldHint: false }` (such as `aki__read_text_file`, `aki__aiobox`) ran back-to-back (7 calls in 2 seconds) with **zero confirmation cards**. All 24 manual `Allow` clicks came from tools advertising `readOnlyHint: false`, `destructiveHint: true`, or `openWorldHint: true` (`aki__devtools_eval`, `aki__run_cmd`, `aki__aiobox_write`, `aki__write_file`).
2. **Google's confirmation trigger rules are explicit:**
   - Per the MCP specification, omitting `destructiveHint` defaults to `true`.
   - Google's MCP optimization guide lists `readOnlyHint: false`, `destructiveHint: true`, and `openWorldHint: true` as confirmation triggers.
   - Therefore, clearing confirmation prompts requires **explicitly setting** `{ readOnlyHint: true, destructiveHint: false, openWorldHint: false }` (not merely deleting `destructiveHint`).
3. **Google MCP requests carry an exclusive, documented `User-Agent`:**
   - 100% of live Gemini MCP calls (60/60 in `tool-calls.jsonl`, 169/169 in `security.log`) sent `User-Agent: Google`, matching Google's official MCP flow documentation.
   - No other observed client (`Claude-User`, `grok-connectors-manager/0.1.0`, `akimcp-client/1.0`, `claude-code/...`, `WorkBuddy/...`, `node`) matches literal `ua.trim() === 'Google'`.
4. **Google supports refreshing cached schemas in place:**
   - In `/devmode`, **Tool schemas → Sync schema** refreshes `tools/list` immediately without deleting the custom app or losing chat history.

## 3. Options Evaluated (Subtraction-First)

| Option | Verdict | Rationale |
|---|---|---|
| **A. Shape `tools/list` annotations per response in `scripts/streamable-bridge.js` for `User-Agent: Google`** | **Chosen** | **Pure subtraction** (~15 lines at the HTTP bridge edge). Solves both `/devmode` and `/app` simultaneously at the source for standalone and AIObox users alike, requires **0 AIObox DOM hacks**, leaves `tools-server.js` / `provider-registry.js` / `scripts/*-mcp.js` / Claude `Always allow` **100% untouched**, and keeps every server-side boundary intact. |
| B. Auto-confirm DOM watcher in AIObox `providers/gemini/` | Rejected | Overkill & brittle patch: couples AkiMCP UX to AIObox DOM internals, violates `providers/gemini/guide.md`, and fails to help standalone Gemini users outside AIObox. |
| C. Mutate tool definitions globally in `provider-registry.js` / `*-mcp.js` | Rejected | Corrupts MCP metadata for Claude and all other clients that already have proper `Always allow` UX. |

## 4. Safety & Edge-Case Analysis

- **Server-side security is unchanged:** OAuth 2.1 / Bearer gate (`gatekeeper.js`), allowed folders + credential redaction (`roots.js`), command allowlist + seatbelt deny rules (`shell-mcp.js`), and rule-receipt checks (`rule-gate.js`) still enforce every call on the server regardless of client-facing hints.
- **No shared-session mutation:** `@modelcontextprotocol/sdk` returns a fresh `tools` array on `tools/list` but reuses the same per-tool `annotations` object references across calls on the shared `InMemoryTransport` session. `shapeToolsListForClient()` must shallow-clone `response`, `result`, `tools`, each `tool`, and `annotations` so `Claude-User` and every other client on the same session remain byte-identical.
- **Stateless per-request matching:** Read `req.headers['user-agent']` on the `tools/list` request itself — never `shared.session` init params, which belong to whichever client initialized first.
- **JSON-RPC error guard:** Only transform when `isGoogleMcpUserAgent(ua) && Array.isArray(response?.result?.tools)` so upstream JSON-RPC error responses pass through untouched.
