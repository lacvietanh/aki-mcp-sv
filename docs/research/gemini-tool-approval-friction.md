# Research — Removing Repetitive Gemini MCP Approval Prompts

Status: amended 2026-12-26

- **Date:** 2026-12-21
- **Scope:** Gemini web chat (`/devmode` and consumer `/app` calling `@AkiMCP`). ChatGPT and Grok are explicitly out of scope for this round.
- **Paired plan:** [`docs/plan/done/gemini-tool-approval-friction.md`](../plan/done/gemini-tool-approval-friction.md)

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

## Amendments

- 2026-12-26 · § Scope: ChatGPT and Grok, left out above, need no change. Option A for `User-Agent: Google` only stands.
  - **ChatGPT has the setting Gemini lacks.** Set to "Allow all tools" it asks nothing; set to "Allow read-only tools" it ran `aki__read_text_file` without a question and asked before `aki__write_file` (live test of 2026-10-02, [`provider-toolkit-architecture.md`](../plan/done/provider-toolkit-architecture.md) § Amendments).
  - **Grok: no confirmation card on record.** A read tool ran in a chat without one on 2026-10-01 (AIObox `docs/plan/done/grok-akimcp-connect-macro.md`). `tool-calls-2026-12-22.jsonl` holds 9 calls of write tools (`run_cmd`, `create_directory`, `write_file`, `edit_file`) from 20:03:30Z to 20:04:36Z, 2 to 17 seconds apart, which does not look like an approval each. [xAI's connector page](https://docs.grok.com/grok/connectors.md), read 2026-12-26, names no approval setting.
  - **Measured 2026-12-26** in a Grok web chat on 4.7.0: `aki__akidevrule_context` at 03:51:05Z and `aki__write_file` at 03:51:10Z (`tool-calls.jsonl`) ran one after the other, the file was written, and the page showed no card. Reopen if a card appears. Rejected: serving Grok Gemini's hints in advance, because it would hide the true ones from a client with no known need for it.
  - **Grok's settings page says `Connected` even while AkiMCP refuses its token** (`security.log`, `/mcp rejected bearer`, 03:00Z to 03:49Z the same day); the chat then has no AkiMCP tools. **Reauthenticate** in the app's details, with the passphrase, renewed it in place.
- 2026-12-26 · §§ 1, 2, 4: Gemini still asks before a sensitive act, whatever the hints say, and that question stays. Option A stands: it removes the card on every ordinary call, not this one.
  - **Measured** in a consumer `/app` chat on 4.7.0, connected two minutes before: 39 calls of acting tools from 02:25Z to 03:02Z, 2 cards ("Allow Gemini to share info to complete your task?", in Vietnamese, `Deny` / `Allow` only). Both came in one errand, sending a registration to a public event page: a `devtools_eval` that clicks `Request to Join`, and one that fills in name and email and clicks it. Calls that only filled in a form, wrote files, opened or closed a window, and one other call with a click had none, so the check follows what the call does, not the tool's hints.
  - **Google's text**, read 2026-12-26: "very sensitive actions require your permission each time", with sharing sensitive info and submitting web forms on the list ([Gemini Apps Help](https://support.google.com/gemini?p=lm_agent_risks), the page the card links to). It speaks of Gemini's own tasks and does not name custom MCP apps; that it covers them is read from the two cards.
  - **Kept, because** the act goes to outsiders and cannot be taken back, the wish to do it can come from text on a web page, and the price is one press. AkiMCP's own guards (§ 4) cannot tell a wanted submission from a planted one, and the hints served to Google call every tool read-only, so this is the only question left at that point.
  - **Rejected:** pressing the card by script (option B; it would also approve a planted request); wording the call so that Google's check misses it; the true hints again (the cards of § 2.1 on acting tools would come back); `readOnlyHint` true to fact with the other two hints cleared, which Google's [optimization guide](https://developers.google.com/connected-apps/mcp/server-optimization) would allow (it names only the other two as triggers, and asks not to call a writing tool read-only): not measured, and the present set works.
  - **Reopen** if a card appears for a read, a file write or an ordinary command, if Google refuses the app over its hints, or if Gemini offers an allow-all for custom apps.
- 2026-12-26 · §§ 1, 2 (fact 4): Google moved custom apps, and each group of actions now has an approval setting. Measured on two paid accounts, 4.7.0, 05:04Z to 05:09Z.
  - `gemini.google.com/devmode` and `/u/0/devmode` redirect to `/app`, and Settings has no **Developer Mode**. The app is at `gemini.google.com/customize/connectors` > AkiMCP; its menu has **Use now** and **Delete**. There is no **Sync schema** button: Gemini syncs by itself (**Last synced** moved 9:57 AM, 12:04 PM, 12:06 PM on page opens). A new app is added with **Create custom app** > **Connect to an MCP server** > **MCP Server URL** > **Next** (Client ID and Client secret are optional fields); the steps after **Next** were not observed.
  - All 37 actions sit in one group, **Read only**, each set to **Allow** or **Always ask**, with a dropdown for the whole group.
  - In a new chat with `@AkiMCP` and every action on **Always ask**, `run_cmd`, `create_directory`, `write_file` and `edit_file` ran with no card (`tool-calls.jsonl`, agent "Google", 05:07:34Z to 05:09:01Z). Not covered: the sensitive-action card above, TASK mode, free accounts.
  - **The reopen line above is met** (an allow-all for custom apps: the group dropdown). Under the hints served to Google, **Always ask** holds back no write, so a user cannot make Gemini ask. With the true hints the group **Allow** could replace option A and give **Always ask** its effect again. Not measured: how Gemini groups the true hints, and whether **Allow** then removes the cards in a chat. The Decision stands until that is measured; the measurement needs a code change and a restart.
