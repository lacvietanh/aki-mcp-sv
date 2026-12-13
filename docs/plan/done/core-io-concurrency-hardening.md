# Plan: Core I/O & Concurrency Hardening

- **Status:** done 2026-12-13 (unreleased): P1, P2, P5, P6 built; P3 and P4 not built, see Decided · recorded 2026-12-12
- **Scope:** Standalone `aki-mcp-sv` core performance and durability improvements under concurrent tool load (no tool-surface, OAuth, or AIObox contract changes).
- **Related:** [feat/security.md](../../feat/security.md), [task-lifecycle-dec12.md](task-lifecycle-dec12.md), [CLAUDE.md](../../../CLAUDE.md) (Stable core, OS-agnostic).

## 1. Goal / Outcome

Remove synchronous I/O stalls and state-file race risks in the single-process MCP server so parallel tool calls (from local or remote clients) do not freeze the Node event loop, repeat redundant disk parses on unchanged files, or leave partial JSON on disk.

## 2. Verified Gaps in the Code Before

1. **Event-loop freeze in `find_path` (`scripts/search-mcp.js`):** `walk()` traversed directories synchronously, so one search over a large root blocked the whole HTTP `/mcp` server.
2. **Per-response synchronous credential parsing (`scripts/roots.js`):** `credentialSecrets()` read and parsed every credential file plus `instance.json` (including the growing `oauth-dcr-clients.json`) on every tool response and error.
3. **Repeated `setting.json` reads and per-call log-directory scans (`scripts/allowlist.js`, `scripts/tool-call-log.js`).**
4. **Receipt cap and non-atomic `tasks.json` writes (`scripts/rule-gate.js`, `scripts/task-mcp.js`).**

## 3. Boundaries & Invariants

- **Zero contract / surface changes:** tool names, schemas, annotations, OAuth flows and loopback panel endpoints stay unchanged.
- **Live config freshness preserved:** a token roll, a rename-over or a delete counts on the very next call.
- **Fail-closed redaction:** any stat uncertainty re-reads from disk rather than returning stale or empty secrets.
- **OS-agnostic.**

## 4. Implementation Checklist

- [x] **P1 — Async `find_path` traversal:** `walk()` and `findPath()` use `fs.promises.opendir` with `for await` (closes each handle, also on a throw) and the handler is `async`; output, `SKIP_DIRS`, `MAX_DEPTH`, sorting and omitted notes unchanged (covered by `test/search-mcp.test.js`).
- [x] **P2 — Cache for `credentialSecrets()`:** secrets are kept per `excludeTempTokens` slot, keyed by each credential file's and `instance.json`'s size, inode, mtime and ctime in nanoseconds (`fs.statSync(..., { bigint: true })`), with `-` for a missing file; a stat that fails any other way gives no key and the files are read. Tested in `test/credential-redaction.test.js` (in-place roll at the same size, rename-over, delete and restore).
- [-] **P3 — Cache for `readSettingsChecked()`:** dropped: a cache saves one small read per call but needs a deep copy per caller; see Decided.
- [-] **P4 — Defer log pruning, async append:** dropped: no measured cost, and an async append could lose the last lines at exit; see Decided.
- [x] **P5 — Receipt cap & atomic task persistence:** `MAX_ISSUED` 200 → 1000 in `scripts/rule-gate.js`; `saveTasks()` writes a temp file and renames it over `tasks.json` (with T1 of `task-lifecycle-dec12.md`).
- [x] **P6 — Tests:** `test/rule-gate.test.js` (cap 1000, seen red then green), `test/credential-redaction.test.js` (P2), `test/task-mcp.test.js` (P5 with T1–T4), `test/search-mcp.test.js` unchanged and green (P1 parity); `npm test` green.

## 5. Decided

- **P2 key is nanosecond mtime and ctime plus size and inode, not `size:mtimeMs`.** Because: a roll writes a token of the same length, and two writes inside one millisecond with the same size would keep the old secret set, so the new token would leave unredacted; ctime and inode also catch a rename-over. Rejected: `size:mtimeMs` as first planned. Reopen if a filesystem with coarse timestamps is supported (then drop the cache there).
- **P3 not built.** Because: `setting.json` is small, so a cache saves one small read and parse per call, while callers that mutate the returned object would need a deep copy each time (about the parse it saves), and the settings hold the folder boundary. Rejected: a stat-keyed cache returning a shared object. Reopen if profiling shows `readSettingsChecked()` as a real cost.
- **P4 not built.** Because: the sidecar scan reads one small directory per call, and moving the append to async would risk losing or reordering the last lines at exit for no measured gain; `test/tool-call-log.test.js` also pins pruning on every call. Rejected: day-cached pruning; an async append queue. Reopen if the log directory grows large or the append shows in profiling.
