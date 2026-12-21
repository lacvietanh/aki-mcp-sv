# Gemini Tool-Approval Friction Removal Plan (`aki-mcp-sv` + AIObox Proposal)

> Status: **Planned (docs only — awaiting owner / `Lead · aiobox` sign-off; 0 `aiobox` files modified)** · Note: `task-1796488858920` · Scope: **Gemini only** (ChatGPT & Grok explicitly deferred) · Paired research: [`docs/research/gemini-tool-approval-friction.md`](../research/gemini-tool-approval-friction.md)

## Goal

Make using Gemini with AkiMCP completely friction-free — whether the user is on `/devmode` or `/app` — with **zero** repetitive manual approval clicks, while keeping `aki-mcp-sv` Stable Core (`tools/list`, annotations, OAuth) 100% untouched.

## Boundary Lock (`aiobox/docs/arch/akimcp-boundary.md`)

- **`aki-mcp-sv` (Stable Core — `§ 0a`, `BR-3`, `BR-6`):** **0 changes** to `scripts/*-mcp.js`, `scripts/provider-registry.js`, `annotations`, or `tools/list` (39 tools / `38008` chars stays byte-identical; zero Claude `Always allow` breakage).
- **`aiobox` (`providers/gemini/`):** Owns the entire auto-allow UX parity layer (same boundary as `providers/claude/macros/connect-akimcp.js` setting `Always allow` on Claude). This repo records the proposal only and notifies `Lead · aiobox` (`P8·W185`); no `aiobox` code is edited from `aki-mcp-sv`.

## Part A — `aki-mcp-sv` (Optional Standalone Copy Polish Only, Zero Core Risk)

- [ ] `scripts/config-page.js` (`#tab-gemini`) & `README.md`: add one concise, factual line explaining that Gemini has no native Allow All button (`/devmode` remembers per-tool `Always allow`; `/app` may prompt per call; AIObox removes the manual clicks). Zero changes to MCP server code or `tools/list`.

## Part B — AIObox Proposal (`providers/gemini/`, Owned by `Lead · aiobox`)

### Phase 0 — One-Shot `/app` Card Selector Capture (No New Tabs Needed)

- [ ] On an existing Gemini `/app` chat calling `@AkiMCP`, inspect the rendered `Từ chối` / `Cho phép` confirmation card DOM once (tag name, container, positive/negative button selectors, and disabled/completed state) and record it alongside `<remy-confirmation-card-v2>` in `providers/gemini/panel/_page.js`.

### Phase 1 — Unified Opt-In `Auto-allow AkiMCP` Watcher (`/devmode` + `/app`)

- [ ] **Single setting / toggle (zero surface complexity for the user):** Add one opt-in preference per Gemini profile (default ON when `Connect AkiMCP` succeeds, toggleable OFF in 1 click) so the user never has to think about `/devmode` vs `/app`.
- [ ] **Strict AkiMCP-only guardrails:**
  - Trigger only on an active, enabled approval card in the latest `<model-response>` (or live `/app` approval container) whose tool/app header matches the user's connected AkiMCP server (`AkiMCP` / configured Display Name or tool prefix `aki ` / `aki__`). Never click approvals for Google Workspace extensions or unrelated MCP servers.
  - **Button priority (EN + VI):** click `Always allow` / `Luôn cho phép` first whenever present (persists server-side on `/devmode` so future calls never prompt); otherwise click `Allow` / `Allow once` / `Cho phép` (handles `/app` seamlessly). Never match negative/cancel buttons (`Don't allow` / `Từ chối`).
  - **Idempotency & circuit breaker:** mark each handled card element (`WeakSet`) so duplicate/dual-rollout ticks never double-click; stop auto-confirming and fall back to existing `Waiting for user approval: <tool>` status if a card stays active after click or exceeds a consecutive safety cap (e.g. 12 clicks per turn).
- [ ] **Docs & tests in `aiobox`:**
  - Update `providers/gemini/guide.md` (and `public/guide/gemini.md`) replacing the blanket *"never auto-confirm"* line with the narrow AkiMCP-only opt-in contract (while keeping non-AkiMCP tools strictly manual).
  - Add unit tests in `providers/gemini/test/page.test.mjs` covering: `/devmode` (`Always allow` preferred), `/app` (`Cho phép` fallback), non-AkiMCP card skipped (0 clicks), toggle OFF skipped (0 clicks), and circuit-breaker stop on sticky card.

### Phase 2 — Optional Read-Cleanliness Follow-Up (Only If Needed in Practice)

- [ ] If Gemini's injected synthetic `"Always allow"` / `"Cho phép"` user-turn bubbles meaningfully pollute `op=read` / handoff transcripts, filter or annotate them cleanly in `providers/gemini/panel/_page.js`; otherwise skip (YAGNI).

## Verification Plan (When Executed)

- **AkiMCP (`aki-mcp-sv`):** `npm test` passes with **0 diff** in `test/tool-surface.test.js` hash and tool count.
- **AIObox (`providers/gemini/`):** Unit tests in `providers/gemini/test/page.test.mjs` pass + 1 real live Gemini run (covering both a `/devmode` tool call and an `/app` `@AkiMCP` tool call) completes end-to-end with **0 manual approval clicks** while leaving a non-AkiMCP extension prompt untouched.

## Reopen Triggers

- Google ships a native bulk "Allow all tools for this MCP app" setting or API in Gemini (switch `connect-akimcp.js` to toggle it directly like Claude and retire the DOM watcher).
- Owner later requests extending the same audit to ChatGPT or Grok (open a separate scoped note after Gemini is live-verified).
