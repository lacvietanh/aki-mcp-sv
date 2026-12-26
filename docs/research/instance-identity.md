# How a launch knows AkiMCP is already running

## 1. Start time

2026-12-24

## 2. Initial purpose

Owner, 2026-12-24: "nếu phụ thuộc instance.json mà không tự phân biệt được mà coi là lạ, thì đây là chắp vá thiếu native chăng? có cách nào khác nhận diện đúng đắn native hơn mà không phải phụ thuộc việc 'động tí là tạo thêm file tạm, file phụ...'?" The trigger: `~/.aki` was lost while AkiMCP 4.7.0 kept running, and AIObox then named the running AkiMCP as a stranger on its own port.

Question: which part of `instance.json` is a normal thing to keep, which part is a patch, and what does the operating system already answer without a file?

## 3. Strategy

List every reader of the file and the question each one asks it. For each question, look for an answer the system gives by itself (the port, the process, HTTP). Compare with how Jupyter, Docker and Chrome publish a running instance. Reproduce the suspected failures on the old code before changing it.

## 4. Checklist

- [x] every reader of `instance.json` in `scripts/`, and the shape pinned in `plan/done/IMPORTANT-akimcp-aiobox-contract.md`
- [x] a red run of each failure on the 4.7.0 code, then green on the change
- [x] the port-conflict message, seen in a real launch on a taken port

## 5. Result

The file does three jobs. One of them was the patch.

| Job | Asked by | Verdict |
|---|---|---|
| Address card: panel port and its token | another process of the same user (AIObox, `temp-token` CLI, a second launch) | keep. The token lives in memory and the port can move, so nothing else can hand them over. A `0600` runtime file is the usual way: Jupyter's `jpserver-<pid>.json`, Docker's `docker.pid`, Chrome's `DevToolsActivePort` |
| "Is AkiMCP running?" | a second launch, through `pid` | the patch. A file outlives a crash or a power cut, and the system gives its pid to another program. The panel answering its own token is the fact |
| "Who holds the port?" | the message on a port conflict | the patch. The operating system knows the holder by name and pid |

Failures of the second job in 4.7.0, each reproduced:

1. After a crash, the recorded pid belonged to another program: a newer AkiMCP **ended that program**, taking it for an older AkiMCP.
2. Same state with the same or a newer version recorded: the launch refused to start, "already running", with nothing running.
3. Two launches at once: the one that lost the port deleted the record of the one that won, so AIObox and the next launch lost sight of a healthy AkiMCP.

- **Verification:** `test/instance-lock.test.js`, 3 of 4 cases failed on the 4.7.0 code and all pass on the change (Linux, Node 22.17). The port-conflict line was read in a real launch on a port held by another process: it names the program and the pid, and the launch exits 1. Not run on Windows or macOS; both use the listing the `port_status` tool already uses there.
- **Corroborating links:** `scripts/instance-lock.js › runningInstance`, `scripts/start.js`, `scripts/gatekeeper.js`, `scripts/port-mcp.js › getListeningPorts` · AIObox `docs/research/audit-akimcp-side-gaps-dec24.md` § R3 (the same mistake on its side).

## 6. Decision

**Action.** The file stays as an address card only, same shape, no new file. A running AkiMCP is one whose panel accepts the token in the card and refuses a different one (`runningInstance`). A process removes the card only when the card is its own. A port conflict names the holder from the operating system.

**Rejected:**
- *No file at all, find AkiMCP by port:* the default port tells that something listens; it cannot hand over the panel token, and `--port` moves it.
- *Write the card again when it goes missing:* covers one rare loss and leaves the wrong question ("the file says so") in place.
- *An identity route or `realm="AkiMCP"`:* its only reader would be AIObox (`CLAUDE.md` § Stable core), which can read the listener's command line.
- *A Unix socket or named pipe instead of file and port:* a different mechanism per system, and AIObox's contract would change.

**No action:** an AkiMCP that lost its card keeps serving its AIs; only the panel link and AIObox lose sight of it until the next start. Reopen if the card is lost without someone deleting the folder.
