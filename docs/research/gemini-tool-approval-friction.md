# Gemini MCP Tool-Approval Friction Research (`@akinet/akimcp` + AIObox Boundary)

> Date: 2026-12-21 · Note: `task-1796488858920` (`.akidevsync/notes.json`) · Scope: **Gemini only** (ChatGPT & Grok deferred by owner directive to save time and RAM) · Paired plan: [`docs/plan/gemini-tool-approval-friction.md`](../plan/gemini-tool-approval-friction.md)

## Question

When a user runs Gemini with AkiMCP attached — regardless of whether the chat is in `/devmode` or `/app` — why do repetitive per-tool / per-call approval prompts keep interrupting work with no native Allow All option, and what is the simplest, boundary-clean way to eliminate that friction completely?

## Owner North Star

> "bớt phức tạp hoá vấn đề ở mọi việc đi. không cần biết devmode hay không devmode nhưng khi dùng gemini có akimcp thì phải không phiền nữa, thế thôi"

## Method & Sources Inspected

- **Live observations (`[obs]`):** Consumer Gemini `/app` session (`@AkiMCP`, 2026-12-21) showing per-call `Từ chối` / `Cho phép` cards with **no** `Always allow`, each click splitting into a new user turn that fragments context, plus duplicate dual-rollout behavior; prior `/devmode` live verification (`aiobox` `docs/plan/done/gemini-devmode-macro-capabilities.md`, `account A`) showing `<remy-confirmation-card-v2>` (`Don't allow` / `Allow once` / `Always allow`) on `aki__run_cmd` and `aki__devtools_eval`, where clicking `Always allow` submits `"Always allow"` as a user turn and saves per-tool approval server-side per custom app.
- **`aki-mcp-sv` codebase (read directly):** `scripts/provider-registry.js` (line 87), `test/tool-surface.test.js` (lines 26–75), all `annotations:` blocks across `scripts/*-mcp.js` (39 tools), `docs/plan/done/gemini-4-devmode-sync.md`.
- **`aiobox` codebase (read-only — 0 files modified):** `docs/arch/akimcp-boundary.md` (`§ 0a`, `BR-3`, `BR-6`), `providers/gemini/guide.md` (v7), `providers/gemini/panel/_page.js`, `providers/gemini/macros/connect-akimcp.js`, `providers/claude/macros/connect-akimcp.js` (precedent for Allow All on AkiMCP).
- **External verification:** Google Gemini MCP `/devmode` & `lm_task_permissions` documentation and known client-side `"Always allow"` reset reports.

## Findings

### 1. Two Gemini Surfaces — Same Core Problem for the User

| Surface | Observed approval card | Options on card | Persistence & side effect |
|---|---|---|---|
| **`/devmode`** (Developer Mode custom MCP app) | `<remy-confirmation-card-v2 class="collapsible draft-approval">` + `<spark-waiting-for-user-banner>` | `Don't allow` / `Allow once` / `Always allow` | Per-tool server-side memory (subject to occasional Google client reset bugs); each click injects an `"Always allow"` user turn into chat history; **no Allow All** button or Settings toggle. |
| **`/app`** (consumer chat calling `@AkiMCP`) | Inline confirmation card (DOM selector to capture once in AIObox Phase 0) | `Từ chối` / `Cho phép` only (**no** `Always allow`) | Prompts on every call; every click splits into a new user turn fragmenting context; can also suffer dual-rollout runs. |

From the user's point of view, splitting mental effort across `/devmode` vs `/app` is noise — both surfaces fail the same basic bar: **using Gemini with your own AkiMCP should not require babysitting approval cards.**

### 2. Side A — MCP / AkiMCP (`aki-mcp-sv`): Already Spec-Compliant, Cannot Solve Gemini's Missing Allow All

- **Annotations are already complete and accurate (`scripts/provider-registry.js:87`, `test/tool-surface.test.js:71-75`):** Every single one of the 39 tools explicitly declares boolean `readOnlyHint` and `destructiveHint` (18 read-only tools carry `{ readOnlyHint: true, destructiveHint: false }`; 21 acting tools declare `readOnlyHint: false` with honest `destructiveHint`). There is **no missing-annotation bug** in `aki-mcp-sv` causing read-only tools to default to destructive.
- **Why lying about annotations (`readOnlyHint: true` on write/shell tools) is rejected:**
  1. **Does not fix `/app` or Google's reset bug:** `/app` prompts per call regardless, and `/devmode` still guards write tools and suffers client-side resets.
  2. **Breaks safety & cross-client contracts:** Violates MCP spec, `test/tool-surface.test.js:71` (*"`readOnlyHint` only where the tool cannot write by mechanism"*), and misleads Claude, Cursor, and ChatGPT into treating `run_cmd` / `write_file` as read-only.
  3. **Violates `akimcp-boundary.md § 0a` and `BR-3`/`BR-6`:** Mutating `tools/list` annotations changes tool definition hashes, immediately breaking `Always allow` across every live Claude window and violating the Stable Core rule (*AIObox / client quirks never drive an AkiMCP core reshape*).
- **Why cutting startup calls / collapsing tools is rejected:** `aki__akidevrule_context` is already `readOnlyHint: true, destructiveHint: false` and is the mandatory receipt gate; merging tools breaks Stable Core and Claude `Always allow` without stopping Gemini `/app` from prompting on every subsequent edit or shell call.
- **Valid AkiMCP-only contribution (zero core/tool impact):** A 1-line truthful note in standalone Panel `#tab-gemini` and `README.md` stating Gemini has no native Allow All button (`/devmode` remembers per-tool `Always allow`; `/app` can re-prompt every call).

### 3. Side B — Gemini UI / Google Settings vs AIObox (`providers/gemini/`)

- **No native Google Allow All or API exists:** Unlike Claude — which exposes `GET /api/account` (`settings.enabled_mcp_tools`) and group-level `Always allow` dropdowns that AIObox `providers/claude/macros/connect-akimcp.js` already configures automatically — Google Gemini offers **zero** bulk pre-allow UI, Settings page, or API endpoint. The `Review permissions` link (`support.google.com/gemini?p=lm_task_permissions`) is a help article, not a permission manager.
- **Why `providers/gemini/guide.md:15` ("AIObox never auto-confirms") should be revised for AkiMCP-scoped opt-in:**
  - **Existing AIObox precedent (`providers/claude/macros/connect-akimcp.js`):** AIObox already grants `Always allow` to **100% of AkiMCP tools** automatically on Claude because AkiMCP is the user's own local server, already guarded server-side by **allowed folders + shell allowlist + rule receipt gate**.
  - **Proportionality & UX (`UX is supreme` + `agent.B3`):** Forcing a human to click `Cho phép` / `Always allow` 20–40 times per Gemini session creates severe approval fatigue (weakening real judgment while ruining UX) for **zero** security gain over AkiMCP's server-side guards.
  - **Narrow, safe scoping eliminates the real risk:** Auto-confirming **only** active cards that explicitly belong to the user's connected **AkiMCP** app (never Gmail/Drive/Workspace extensions or unknown third-party MCP apps), controlled by a single opt-in setting/toggle (enabled with `Connect AkiMCP` or one macro switch) plus a circuit breaker, gives Gemini parity with Claude's frictionless AkiMCP experience across **both** `/devmode` and `/app`.

## Decision Trace (`/akithink`)

| Axis | Decision | Rejected alternatives |
|---|---|---|
| **Where the fix lives** | **100% in AIObox `providers/gemini/`** for eliminating clicks; **0 MCP/tool changes** in `aki-mcp-sv` (only an optional 1-line copy note in standalone `#tab-gemini` / `README.md`). | Lying on `readOnlyHint`, per-client `tools/list` spoofing, collapsing MCP tools (all violate Stable Core / `BR-3` / `BR-6` and break Claude). |
| **Surface handling** | **One unified `Auto-allow AkiMCP` watcher** covering both `/devmode` and `/app`: prefer `Always allow` / `Luôn cho phép` when present (so Google stops re-prompting), fall back to `Allow` / `Allow once` / `Cho phép` on `/app`. | Making the user manually manage `/devmode` vs `/app` rules or leaving `/app` broken. |
| **Safety fence** | Opt-in toggle (default ON once user runs `Connect AkiMCP` on Gemini, 1-click OFF), strict AkiMCP app/tool-prefix match (never non-AkiMCP extensions), positive-button-only match (EN + VI), per-card dedup + max-click circuit breaker (stops and surfaces `Waiting for user approval` if a card sticks). | Blind auto-clicking every confirmation card on Google Gemini (would approve arbitrary non-AkiMCP extensions). |

## Open Evidence Item (Before Coding in AIObox)

- Capture the exact DOM tag/selector of the `/app` `@AkiMCP` confirmation card (`Từ chối` / `Cho phép`) once on an existing Gemini tab inside AIObox (the `/devmode` selector `<remy-confirmation-card-v2>` is already known and tested in `providers/gemini/panel/_page.js`).
