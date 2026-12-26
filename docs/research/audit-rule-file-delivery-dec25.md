# Audit: which project rule files AkiMCP hands to which caller

**Start time:** 2026-12-25

## Initial purpose

`GEMINI.md` exists to counter habits of the Gemini model line, and other harnesses do not read it. The owner asked whether AkiMCP nevertheless makes every harness read it beside `CLAUDE.md`, and for a fix if so, without over-engineering. Audited against 4.7.0 (`97a3c83`) plus the uncommitted tree of that day.

## Strategy

Read every path that delivers a project rule file, find what decides the file list and whether the caller's identity takes part; compare with what each harness loads by itself, from the vendor's own page; measure the files on the maintainer's computer; then weigh the smallest change against its alternatives.

## Checklist

- [x] Delivery paths: context result, write gate, read-tool line, receipt, 90-minute re-anchor
- [x] What Claude Code, Codex, Gemini CLI and Antigravity load by themselves (vendor pages, read 2026-12-25)
- [x] Size, change rate and text of the 18 project `GEMINI.md` files at hand
- [x] What the server knows about a caller on each transport
- [x] Three options, one attack on the chosen one

## Result

**The prediction is true.** One list of four names, `PROJECT_FILES` in `scripts/rule-context.js:8`, decides what a project rule file is. The context result (`assembleRuleContext`, `:198`) and the write gate with its read-tool line (`rulesFound` in `scripts/project-rules.js:92`) both walk it, and neither looks at who is calling. So every caller is handed the project's `GEMINI.md`.

| Harness | Reads by itself | Source |
|---|---|---|
| Claude Code | `CLAUDE.md`, `CLAUDE.local.md`; `AGENTS.md` only where neither exists | https://code.claude.com/docs/en/memory |
| Codex | `AGENTS.md` and names its user configures | https://learn.chatgpt.com/docs/agent-configuration/agents-md |
| Gemini CLI | `GEMINI.md`, global, per folder, and beside every file a tool touches | https://geminicli.com/docs/cli/gemini-md/ |
| Antigravity | `GEMINI.md` or `AGENTS.md`, global and per folder | https://antigravity.google/docs/rules |
| Web chats | nothing on the computer; only what the connector returns and what the user pasted into the chat's own instructions | they run off the computer; no vendor page read |

### R1 · Where the name came from

Commit `af0330c` (2026-10-05, decision D23 of [akimcp-tool-refactor](../plan/done/akimcp-tool-refactor.md)) added it to cover Claude Code, Codex and Gemini CLI with one list. No harness reads all three conventions at once, and no line says why a caller outside the Gemini line needs the file.

### R2 · Cost

- **Bytes are small:** 284 to 1,127 B a file, median 678 B, about 1.3 % of a context result; no extra round trip, because the file travels with the project's `CLAUDE.md`.
- **Receipts:** an edit of a project `GEMINI.md` refuses the receipt of every chat in that project, whatever its model, and the whole context is sent again (10 such commits in 90 days).
- **The text misfires:** 9 of the 18 files tell their reader to run an installer without asking when a marker is missing from its context. That marker stands only in the global `~/.gemini/GEMINI.md`, which AkiMCP never delivers, so for a caller fed by AkiMCP the condition is always true, on a server that offers `run_cmd`. One of the nine was corrected in its own repository the same day. No occurrence was found in the logs read; the server's own call log was not read.

### R3 · Who loses something without it

Gemini CLI and Antigravity load the file of the folder they work in themselves. Two callers of that line do not: a Gemini web chat, and an Antigravity session that works on another repository through AkiMCP. What they lose is a pointer to the `CLAUDE.md` they receive in the same result and, in one of the 18 files, a pointer to `~/.gemini/GEMINI.md`, where the rules that restrain Gemini stand. AkiMCP has never delivered that global file. A chat that should follow it needs the pointer in its own instruction slot, once for all projects.

### R4 · What the server knows about a caller

| Transport | Seen by the server | Tells the model line |
|---|---|---|
| Signed-in or shared-token HTTP client | one token class, and a user-agent (`scripts/streamable-bridge.js:122` knows `Google`, the Gemini web chat, and reshapes the tool list for it) | for that one product; Notion, for one, names itself and not the model it runs |
| Temporary token | a free-text name given when it was made | no |
| stdio (`agy` and others) | no header; no code reads the client's name | no |

A tool call receives the token's principal and not the user-agent (`scripts/streamable-bridge.js:228`). Sending when unsure keeps today's fault, withholding costs the callers of R3 a pointer.

**Verification:** the two users of the list and the absence of any caller check were read in the code twice, by the auditor and by the reviewer. Sizes and texts were measured on one computer's copies. What a client does with the text was not observed.

## Decision

**Action:** take `GEMINI.md` off the list, planned in [plan/done/project-rule-file-list.md](../plan/done/project-rule-file-list.md).

- **Rejected, delivery by model line:** the server would have to carry the user-agent into every call and keep a table that grows with every client, and the receipt that chats of one project share would split. That buys the Gemini web chat a pointer it can be given once in its own instructions.
- **Rejected, correcting the 18 files instead:** the forced read stays, and every new project repeats the work.
- **Reopen when** an AkiMCP root holds a `GEMINI.md` with no `CLAUDE.md` or `AGENTS.md` beside or above it (0 of 28 projects today). The smallest answer then is to deliver it only in that case.

**Cross-references:** [arch/rule-context-delivery.md](../arch/rule-context-delivery.md) § Deterministic source ordering and imports, [feat/tools.md](../feat/tools.md) § Rule receipt gate.

**No action here:** the installer lines inside the project files belong to those projects and to the rule repository their template comes from. They stop reaching AkiMCP's callers with this change.
