# Session file (`ss`) gap in `aki__akidevrule_context` for substantive read-only sessions

- **Start time:** 2026-12-15 11:45 +07
- **Initial purpose:** Investigate why `aki__akidevrule_context` caused an agent running a multi-turn, high-stakes forensic investigation and `/akithink` deep analysis to skip creating a session file (`ss`) and recording verbatim owner prompts (`## Asked`), determine the exact root cause in `aki-mcp-sv`, and design a clean, stable-core fix that preserves fast simple lookups while ensuring substantive read-only sessions always keep a durable `ss`.
- **Baseline:** `aki-mcp-sv` `v4.5.0` (`scripts/rule-context-mcp.js`, `scripts/session-file.js`, `scripts/rule-gate.js`, `scripts/project-rules.js`, `docs/feat/session-file.md`, `docs/arch/rule-context-delivery.md`).

## Strategy

1. Inspect the exact live implementation of `aki__akidevrule_context` (`scripts/rule-context-mcp.js`), session-file lifecycle (`scripts/session-file.js`), rule gating (`scripts/rule-gate.js`, `scripts/project-rules.js`), feature/architecture docs (`docs/feat/session-file.md`, `docs/arch/rule-context-delivery.md`), and surface/regression tests (`test/rule-context.test.js`, `test/session-file.test.js`, `test/tool-surface.test.js`, `test/fixtures/surface-default-*.json`).
2. Verify alignment with `CLAUDE.md` § Stable core (confirm this is a generic core MCP session-file contract fix applicable to every project and every MCP client, never driven by one downstream app) and § Public repo hygiene.
3. Run `/akithink` decomposition + `METHOD-proportionality` sizing + `METHOD-audit-flow` native-flow analysis to separate what belongs in `SS_STEP` / docs / write-time fact lines from what must NOT be hard-gated (avoiding breaking quick read-only lookups or creating over-engineered server state).

## Checklist

- [x] Read `CLAUDE.md`, `docs/feat/session-file.md`, `docs/arch/rule-context-delivery.md`, and `docs/index.md`.
- [x] Read `scripts/rule-context-mcp.js`, `scripts/session-file.js`, `scripts/rule-gate.js`, and `scripts/project-rules.js` in full.
- [x] Check all test files and surface fixtures referencing `SS_STEP`, `session-file.js`, and `rule-context-mcp.js`.
- [x] Run first-principles, proportionality (`METHOD-proportionality` C1), and 5-lens critique (`METHOD-deep-think` B3).
- [x] Define exact, minimal, surface-budget-aware changes and pair them with an implementation plan.

## Result

### 1. Verified Root Causes in Current Code & Docs (`CERTAIN`)

1. **False binary in `SS_STEP` (`scripts/rule-context-mcp.js:19`, mirrored in `RULE_CONTEXT_DESCRIPTION:37`, `RULE_CONTEXT_INSTRUCTIONS:38`, `SHARED_WORK:24`, and `test/fixtures/surface-default-*.json:14,21`):**
   - Current exact text:
     > `"Create it with the first act that changes something (a file edit, a commit, a writing command) or when the owner asks for it; skip it for Q&A and lookups. ... In every turn that acted, rewrite ## Now, append one ## Log line, and end your reply with ss: <absolute path> · <what changed>; no write, no line."`
   - **Defect:** The rule divides every chat into only two buckets: *(a) turns that mutate state* vs *(b) Q&A and lookups*. A third critical class — **substantive read-only work** (forensic debugging, multi-file root-cause audits, `/akithink` architecture/process investigations, postmortems, read-only design reviews) — falls directly into the `"skip it"` bucket until the owner explicitly asks for an `ss` or a file edit finally happens.
   - **Observed real-world failure (`2026-12-15`):** During a multi-turn live-CDP forensic investigation + multi-session archive audit + 5-phase `/akithink` root-cause analysis (0 repo files edited across the first 3 turns), the agent followed the literal `"skip it for Q&A and lookups"` wording, neither calling `aki__akidevrule_context` early nor creating an `ss` with verbatim `## Asked`. Had compaction occurred mid-investigation, every verbatim owner prompt, live evidence trace, and converged analysis would have been lost.

2. **Weak `## Asked` anchor wording in `docs/feat/session-file.md:78`:**
   - Current exact text:
     > `"## Asked numbers each order with its time and keeps only the decisive words; the full message stays in the chat or its transcript."`
   - **Defect:** In a deep investigation or audit, owner questions, constraints, and corrections often carry exact scope boundaries and verbatim acceptance criteria; paraphrasing them down to "decisive words" is a documented drift source across compactions and handoffs (later turns act on a paraphrase instead of the owner's actual words).
   - **Fix direction:** Clarify that short-to-medium owner orders, scope boundaries, and audit questions go into `## Asked` **verbatim** (only pasting huge multi-page logs/dumps is discouraged — link those instead).

3. **Write-time `shapeNote` in `scripts/session-file.js:184-192` checks heading presence, not empty `## Asked`:**
   - `shapeOf(text)` (`session-file.js:125-131`) reports `shape ok` even when `## Asked` exists as a bare heading with zero entries under it.
   - A small, purely factual write-time signal (following `docs/feat/session-file.md § What AkiMCP reports`: *"All of these are facts about a file, never orders"*) — e.g. appending `· asked empty` only when the `## Asked` section contains no non-empty content lines — makes a forgotten `## Asked` anchor immediately visible at write time with zero hard refusals and zero server state.

4. **Honest parity boundary — why the server alone cannot force local-harness read-only calls (`docs/arch/rule-context-delivery.md § Goal and parity boundary`):**
   - `scripts/rule-gate.js:24` defines `isGated = (config) => config?.annotations?.readOnlyHint !== true`, and `withRules` (`rule-gate.js:150-161`) intentionally runs read tools without requiring a `receipt`.
   - Furthermore, local CLI/IDE harnesses (Claude Code, Codex, Antigravity CLI) execute read-only work through native file/shell tools rather than AkiMCP read tools, so no MCP server gate is even invoked during a read-only turn unless the harness/rule corpus directs calling `aki__akidevrule_context` at the start of substantive investigations.
   - Therefore, closing this gap cleanly requires: (a) fixing the authoritative contract wording in `aki-mcp-sv` (`SS_STEP`, `docs/feat/session-file.md`, `docs/arch/rule-context-delivery.md`, optional `asked empty` fact in `session-file.js`), AND (b) keeping the server honest about its parity boundary without breaking fast read-only tools.

### 2. Proportionality & Critique (`METHOD-proportionality` C1 + `METHOD-deep-think` B3)

#### Four-measure sizing (`proportion.A1-A5`)
- **Reach:** Every chat session across all MCP clients (web chats and local CLIs using AkiMCP) that runs multi-step read-only analysis, debugging, or `/akithink` research (*estimated* 20–35% of high-value sessions).
- **Capability:** Triggered passively by compliant models following `SS_STEP` literally (*measured* on `2026-12-15`).
- **Motive:** Zero adversarial motive — purely a contract/wording omission that penalizes conscientious read-only sessions.
- **Blast radius:** Silent loss of verbatim owner prompts, evidence traces, and decisions across compaction or handoff; owner must re-explain or re-run expensive investigations (*recoverable in time, high context-loss cost*).
- **Chosen control rung (`proportion.B3`):**
  - **Rung 1 (Shape fix in single-source constant `SS_STEP` + `docs/feat/session-file.md`):** Eliminate the false binary so substantive read-only sessions explicitly trigger `aki__akidevrule_context` + `ss` creation/updates.
  - **Rung 3 (Detected and alerted — factual write-time signal in `session-file.js`):** Append `· asked empty` on `ss` writes when `## Asked` has no entries (pure fact, never a refusal).
  - **Explicitly rejected (Over-engineering):** Adding `receipt` gating or `ss` mandatory blocking on read-only tools (`read_text_file`, `search_content`, `find_path`, `git`, `devtools_targets`) — would add round-trip overhead and friction to genuine 1-turn lookups and still would not intercept native CLI tools.
- **Reopen trigger:** Revisit server-side enforcement (e.g., an optional read-only `ss` reminder after N consecutive read calls in a session) if call logs (`tool-calls.jsonl`) show ≥3 substantive multi-turn MCP investigations still finishing with `ssState: new` + file missing after the `SS_STEP` fix ships.

#### 5-Lens Critique (`think.B3`)
1. **Steelman keeping current `SS_STEP`:** Shorter prompt, fewer `ss` files created on disk for casual chats, zero tool-surface diff (`test/tool-surface.test.js` budget untouched). *Counter:* casual 1-turn Q&A and lookups STILL skip `ss`; only substantive investigations/audits/deep-think sessions create one — high signal, near-zero noise.
2. **Attack our proposed change:**
   - *Risk 1 — Tool-surface character budget (`test/tool-surface.test.js` & `test/fixtures/surface-default-*.json`):* `SS_STEP` is interpolated into both `RULE_CONTEXT_DESCRIPTION` and `RULE_CONTEXT_INSTRUCTIONS`, so every extra character counts twice in the surface snapshot. → **Mitigation:** Tighten `SS_STEP` wording in place so net char growth stays minimal (`<= ~80 chars` per occurrence) and update `SURFACE_CHANGES` ledger + fixtures honestly via `record-surface.js`.
   - *Risk 2 — Trigger ambiguity ("what counts as substantive read-only?")*: Vague words like "important" fail consistently. → **Mitigation:** Use concrete, observable triggers in `SS_STEP`: *"Create it on the first writing act, at the start of any deep investigation/audit/research (e.g. root-cause analysis, `/akithink`, multi-step review), or when the owner asks; skip it only for quick Q&A and simple lookups."*
   - *Risk 3 — `asked empty` false positive on council seat files or intentionally blank drafts:* Council seat files already skip `shapeNote` (`docs/feat/session-file.md § Council seats`); for regular `ss` files, `## Asked` should never be empty when a real session starts. Still, keep it purely a fact line (`· asked empty`), never an error or write refusal.
3. **Inversion:** Leaving `"skip it for Q&A and lookups"` untouched guarantees that every compliant agent doing read-only audits will continue skipping `ss` right up until the owner catches it.
4. **Pre-mortem:** Six months from now, a local CLI agent (Claude Code / Antigravity CLI) starts a read-only audit using only native `read_file`/`run_command`, never calls `aki__akidevrule_context`, and therefore never sees `SS_STEP`. → **Mitigation:** Document this parity boundary honestly in `docs/arch/rule-context-delivery.md` and track the complementary instruction update in the shared rule corpus (`AkiDevRule`) separately so local-harness clients also call `aki__akidevrule_context` and open an `ss` at the start of deep read-only audits.
5. **Second-order effects:** Improves cross-session continuity across ALL projects on this computer (not tied to any single app — 100% compliant with `CLAUDE.md` § Stable core); keeps `## Asked` verbatim fidelity consistent with multi-seat workflows; zero runtime latency cost and zero new tools or parameters.

### 3. Explicit Boundary with Separate Tracked `rule-gate` Work

During code inspection we also confirmed two previously noted server-side rule-enforcement gaps (`scripts/rule-gate.js:44` receipt longevity across long/compacted sessions; `scripts/project-rules.js:13` `FILE_KEYS` coverage for non-path acting tools). Per SRP (`pattern.A3`), those remain **out of scope** for this `ss` / `akidevrule_context` plan and should stay in their own dedicated plan if scheduled later, so this change stays small, safe, and easy to verify.

### Verification & Corroborating Links

- **Verified directly from source (`CERTAIN`):**
  - [`scripts/rule-context-mcp.js`](../../scripts/rule-context-mcp.js) (`:19` `SS_STEP`, `:37-38` `RULE_CONTEXT_DESCRIPTION` / `RULE_CONTEXT_INSTRUCTIONS`, `:65-73` `sessionFor` header & `structuredContent.ss`)
  - [`scripts/session-file.js`](../../scripts/session-file.js) (`:114-131` `SHAPE_KEYS`/`SHAPE_HEADINGS`/`shapeOf`, `:184-192` `shapeNote`, `:208-215` `staleLine`, `:218-243` `sessionFor`/`keep`)
  - [`scripts/rule-gate.js`](../../scripts/rule-gate.js) (`:24` `isGated`, `:36-40` `withSsLine`, `:129-161` `gate`/`withRules`)
  - [`scripts/project-rules.js`](../../scripts/project-rules.js) (`:11-13` `PATH_KEYS`/`FILE_KEYS`)
  - [`docs/feat/session-file.md`](../feat/session-file.md) (`:77-81` `## Asked` & body rules, `:97-103` write-time/stale/log facts)
  - [`docs/arch/rule-context-delivery.md`](../arch/rule-context-delivery.md) (`:19-25` parity boundary, `:67` description contract)
  - `test/rule-context.test.js:130`, `test/session-file.test.js`, `test/tool-surface.test.js:37-39`, `test/fixtures/surface-default-{aiobox,optin}.json:14,21`
- **Corroborating links:**
  - [`CLAUDE.md`](../../CLAUDE.md) (§ Stable core, § OS-agnostic, § Public repo hygiene)
  - [`docs/plan/done/ss-for-substantive-readonly-sessions.md`](../plan/done/ss-for-substantive-readonly-sessions.md)
  - [`docs/plan/done/ss-session-file.md`](../plan/done/ss-session-file.md)

## Decision

- **Action:** Implement [`docs/plan/done/ss-for-substantive-readonly-sessions.md`](../plan/done/ss-for-substantive-readonly-sessions.md) to fix `SS_STEP` in `scripts/rule-context-mcp.js`, add the factual `· asked empty` write-time signal in `scripts/session-file.js`, update `docs/feat/session-file.md` and `docs/arch/rule-context-delivery.md` (including verbatim `## Asked` guidance and the native-harness parity boundary), and update surface fixtures and unit tests.
- **No action (explicitly scoped out):**
  - Do NOT add `receipt` blocking on read-only tools (`rule-gate.js:24`) — disproportionate cost for simple lookups (`proportion.B3`).
  - Do NOT mix `receipt` compaction TTL or non-path `FILE_KEYS` routing changes into this plan — keep SRP clean as a separate follow-up if needed.
- **Cross-references:** [`docs/plan/done/ss-for-substantive-readonly-sessions.md`](../plan/done/ss-for-substantive-readonly-sessions.md), [`docs/feat/session-file.md`](../feat/session-file.md), [`docs/arch/rule-context-delivery.md`](../arch/rule-context-delivery.md), [`docs/index.md`](../index.md).
