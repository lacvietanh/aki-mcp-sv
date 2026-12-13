# Plan: Background Task Lifecycle & Live-Task Preservation

- **Status:** done 2026-12-13 (unreleased; T1–T4 in `scripts/task-mcp.js`, tested in `test/task-mcp.test.js`) · recorded 2026-12-12
- **Scope:** `scripts/task-mcp.js` only (core durability fix; no tool-surface, OAuth, or AIObox contract changes).
- **Related:** [core-io-concurrency-hardening.md](core-io-concurrency-hardening.md) (P5 atomic `saveTasks()`), [CLAUDE.md](../../../CLAUDE.md) (Stable core, OS-agnostic).

## 1. Incident & Root Cause

A detached background dev server (`wrangler pages dev`) started via `task_start` was forgotten and ran unattended for 6 days until an upstream infinite debug-log retry loop (`InspectorProxyWorker.sendProxyControllerRequest`) exhausted all 16,384 host ephemeral ports (`EADDRNOTAVAIL`). Two gaps in `scripts/task-mcp.js` kept the live process invisible and unmanaged:

1. **Silent eviction of still-running tasks:** `saveTasks()` meant to prune finished tasks past 100, but sorted all entries by `startTime` and kept the newest 100 **without looking at `status` or liveness**. Once 100 newer tasks ran, the still-running dev server was dropped from `tasks.json` and became invisible to `task_manage action=list`.
2. **Detached processes with no age visibility or verified teardown:** `startBackgroundProcess()` spawns with `detached: true` + `child.unref()` and showed no age; `action=stop` sent one `SIGTERM` (POSIX) and set `status = 'stopped'` at once, without confirming the exit or escalating.

## 2. Implementation Checklist

- [x] **T1 — Never evict live tasks when pruning:** `pruneTasks()` keeps every `running` entry whose pid is alive and applies the 100 cap to finished records only, oldest first; `saveTasks()` writes it atomically (temp file + rename, `0600`).
- [x] **T2 — Verified teardown in `action=stop`:** `SIGTERM` to the process group, a 2 s grace polled with `pidAlive`, then `SIGKILL` (Windows' `taskkill /t /f` is already forced). The result carries `exited` as observed and `escalated: "SIGKILL"` when it was needed; a process that outlives `SIGKILL` stays `running`, so `list` still shows it and `stop` can be tried again.
- [x] **T3 — Long-running visibility:** `action=list` gives `ageSeconds` for every live task.
- [x] **T4 — Tests:** `test/task-mcp.test.js` proves pruning keeps an old live task and drops the oldest finished ones, `list` shows the age, `stop` reports a confirmed exit, and a child that ignores `SIGTERM` is escalated (POSIX); seen red, then green.

## 3. Decided

- **No TTL or idle guard (T3).** Because: ending a process is the owner's call, and a server killed on a timer loses work the owner meant to keep; the age in `list` makes a forgotten one stand out. Rejected: a default TTL; a panel badge (a panel change for one field). Reopen if a forgotten task causes harm again with the age already shown.
- **No group sweep after the leader exits.** Because: on Windows a dead leader's pid can be reused at once, and `taskkill /pid <pid> /t /f` would then end an unrelated tree. Rejected: always `SIGKILL` the group after the grace. Reopen if stray grandchildren that ignore `SIGTERM` show up in practice.
