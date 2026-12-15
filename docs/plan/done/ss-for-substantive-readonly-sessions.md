# Plan: Require session file (`ss`) for substantive read-only sessions in `aki__akidevrule_context`

- **Status:** Done (`2026-12-15`).
- **Research record:** [`docs/research/ss-for-substantive-readonly-sessions.md`](../research/ss-for-substantive-readonly-sessions.md).
- **Core-stability check (`CLAUDE.md` § Stable core):** Pure MCP core contract fix for `aki__akidevrule_context` and `session-file.js`; applies identically across every project, OS, and MCP client with zero app-specific logic.

## Goal & Non-Goals

- **Goal:** Eliminate the false binary in `SS_STEP` (`writing act` vs `Q&A/lookups`) so every substantive read-only session (root-cause forensics, deep research, audits, `/akithink` sessions) creates and updates its `ss` with verbatim `## Asked`, while keeping quick Q&A and simple lookups lightweight.
- **Non-Goals:** No new MCP tools or parameters; no `receipt` gating on read-only tools (`rule-gate.js:24` unchanged); no mixing unrelated `rule-gate` receipt-TTL or `FILE_KEYS` changes into this plan.

---

## Steps

### P1 — Fix `SS_STEP` single source of truth (`scripts/rule-context-mcp.js`)

- [x] **P1.1 — Update `SS_STEP` in `scripts/rule-context-mcp.js:19`:**
  - Replace `"Create it with the first act that changes something (a file edit, a commit, a writing command) or when the owner asks for it; skip it for Q&A and lookups."` with a concise 3-way rule (keeping net char delta tight for `test/tool-surface.test.js`):
    - Create `ss` on **(a)** the first act that changes state, **(b)** the start of any substantive read-only session (root-cause debugging, audit, deep research, `/akithink`), or **(c)** when the owner asks; skip it **only** for quick Q&A and simple lookups.
  - Update `"In every turn that acted, rewrite ## Now, append one ## Log line, and end your reply with ss: <absolute path> · <what changed>; no write, no line."` so substantive read-only turns that update `ss` also rewrite `## Now`, record verbatim owner prompts in `## Asked`, append one `## Log` line, and end with `ss: <absolute path> · <what changed>`.
  - Confirm `SS_STEP` remains the single constant shared by `RULE_CONTEXT_DESCRIPTION` (`:37`), `RULE_CONTEXT_INSTRUCTIONS` (`:38`), and `SHARED_WORK` (`:24`) (`pattern.A1`, zero duplication).

### P2 — Add factual `asked empty` write-time check (`scripts/session-file.js`)

- [x] **P2.1 — Extend `shapeNote(text)` in `scripts/session-file.js:184-192`:**
  - Add a small helper `hasAskedContent(text)` that inspects lines under `## Asked` until the next `## ` heading and returns `false` when the heading is present but contains zero non-empty, non-placeholder lines (e.g. blank, `none`, `(none)`, `-`, `—`).
  - When `## Asked` is present (not already listed in `missing`) and `hasAskedContent(text)` is `false`, append `'asked empty'` to `notes` in `shapeNote(text)` (pure factual suffix, same pattern as `size: ...` and `parent open: ...`, never refusing a write).
  - Verify `shapeFromResult(text)` (`session-file.js:195-198`) and `tool-call-log.test.js` remain completely compatible (`SHAPE_LINE` regex already tolerates trailing ` · ...` notes).

### P3 — Sync feature & architecture documentation (`docs.B3`, `docs.A4`)

- [x] **P3.1 — Update `docs/feat/session-file.md` (and bump its `updated` stamp per `docs.A4`):**
  - Document the 3-way `ss` creation rule (writing act, substantive read-only audit/research/`/akithink`, or owner request; skip only quick Q&A and simple lookups).
  - Update § Shape (`:78`): state that `## Asked` records owner orders, scope constraints, and substantive investigation prompts **verbatim** (timestamped/numbered); link huge external dumps instead of pasting them whole.
  - Update § What AkiMCP reports (`:101`): document the `· asked empty` write-time fact beside `size:` and `parent open:`.
- [x] **P3.2 — Update `docs/arch/rule-context-delivery.md` (and bump its `updated` stamp):**
  - Sync § `aki__akidevrule_context` contract (`:67`) with the updated `SS_STEP` scope.
  - Add one concise note under § Goal and parity boundary noting that local CLI/IDE harnesses performing read-only work purely through native file/shell tools bypass MCP read gates, so calling `aki__akidevrule_context` early for substantive read-only sessions relies on the client/rule corpus until an MCP tool is invoked.

### P4 — Tests, Surface Fixtures & Verification (`RULE-test.md` C1–C4)

- [x] **P4.1 — Unit tests in `test/session-file.test.js` & `test/rule-context.test.js`:**
  - `test/session-file.test.js`: add seen-red → green cases for `shapeNote`: (a) `## Asked` with a verbatim quoted entry → `shape ok` (no `asked empty`); (b) `## Asked` present but empty / placeholder-only → `shape ok · asked empty`; (c) `## Asked` missing entirely → `shape: missing ## Asked` (no duplicate `asked empty`); (d) `shapeFromResult` still parses `'ok'` when `· asked empty` trails.
  - `test/rule-context.test.js`: assert `SHARED_WORK` and `RULE_CONTEXT_DESCRIPTION` carry the substantive read-only `ss` trigger and still state the handoff rule once.
- [x] **P4.2 — Update tool-surface fixtures and ledger:**
  - Record exact char delta in `test/tool-surface.test.js` (`SURFACE_CHANGES` ledger, matching the `2026-10-24`/`10-25`/`11-02` entries).
  - Regenerate `test/fixtures/surface-default-aiobox.json` and `test/fixtures/surface-default-optin.json` via `test/fixtures/record-surface.js` and inspect `git diff` to confirm ONLY `instructions` and `akidevrule_context.description` changed.
- [x] **P4.3 — Verification & Public Repo Hygiene:**
  - Run `npm test` at the repo root (verify `0` failed, `0` unexpected skips).
  - Run `scythe.py` over touched docs/JS (`0` `[WRAP]`/`[YAP]`).
  - Run `git diff --cached` pre-commit check confirming zero secrets, zero emails, zero personal paths, and OS-agnostic wording (`CLAUDE.md` § Public repo hygiene & § OS-agnostic).

## Done When

1. `SS_STEP` in `scripts/rule-context-mcp.js` explicitly requires `ss` creation/updates for substantive read-only investigations/audits/research (skipping only quick Q&A and simple lookups).
2. `session-file.js::shapeNote` reports `· asked empty` factually when `## Asked` has no entries, without breaking `shapeFromResult` or refusing writes.
3. `docs/feat/session-file.md` and `docs/arch/rule-context-delivery.md` are synced with updated stamps.
4. `npm test` (including `test/tool-surface.test.js`, `test/rule-context.test.js`, `test/session-file.test.js`, `test/identity-served.test.js`) passes 100% with updated surface fixtures and clean public-repo hygiene.
