# Session file (ss)

> updated 2026-12-27 · v4.8.0

One Markdown file that holds where a piece of work stands, so a successor, another client or the same chat after a compaction resumes without the owner re-explaining. Each chat opens its own unless the owner hands it an existing one to go on with. AkiMCP names the file and reports on it; only the chat writes it. Decided in `plan/done/ss-session-file.md` (v1 and v2) and `plan/done/ss-long-round.md` (who writes it).

## Path and name

- `<data dir>/ss/<project>/<YYYY.MM.DD-HHMM>-<label>.md`. `<data dir>` is `AKI_MCP_DATA_DIR`, else `~/.aki/mcpsv` (`mcpsv-dev` in dev), joined per OS (`scripts/userdata.js`). Time is the AkiMCP machine's local clock.
- `<project>`: basename of the nearest project folder at or above `workingPath`, walking up and stopping at the allowed root, so the folder survives a repo move. A project folder is a git working tree or a folder holding Aki Dev Sync's `.akidevsync/project.json`. A linked worktree (`.git` file whose common dir is a `.git` folder) counts as its main working tree, so every worktree of `aiobox` mints under `aiobox`; a submodule keeps its own name. With no project folder on that walk, the working folder's real path with every character outside `[A-Za-z0-9._-]` turned into `-`, the key Claude Code uses (`/Volumes/DEV/labs` → `-Volumes-DEV-labs`, `C:\Users\x` → `C--Users-x`). No `workingPath` gives `_`. The basename, not Aki Dev Sync's `name`, so the folder matches the ss already there and the council project folder. The frontmatter `repo:` is the truth for the project, the folder is only where the file was minted. The folder rule is AkiMCP's own and may change in any release: AIObox listing these files is a contract row read tolerantly (`plan/done/IMPORTANT-akimcp-aiobox-contract.md`, row `~/.aki/mcpsv/ss/<project>/*.md`), joining an ss to a project by its folder name is not; a window's ss and project reach AIObox through `aki__aiobox op=whoami` (aiobox `docs/plan/projects.md` step 4, not built; decided `plan/done/ss-project-folder.md`).
- `<label>`: the optional `label` input folded to ASCII, lowercased, spaces and underscores to `-`, other symbols dropped, at most 24 characters cut at the last `-` inside them (`council-secretary-tachnhac` → `council-secretary`), a label with no `-` cut at 24; empty gives 2 random base36 characters. A taken name gets 2 more.
- Existing names are never renamed: their paths are cited.

## Mint and keep

Tool names here use the default prefix `aki__`. A server with another Tool prefix serves the same tools under that prefix; panel section 1 shows yours.

`aki__akidevrule_context` hands out the path and creates nothing (`scripts/session-file.js`). Create the `ss` on (1) the first writing act, (2) the start of any substantive read-only session (root-cause debugging, audit, deep research, `/akithink`), or (3) when the owner asks; skip it only for quick Q&A and simple lookups. No `ss` input mints one; an `ss` input that is an ss path or a council seat file is kept, whether or not the file exists, so a re-call after a compaction or a rule change never starts a second file, and a path the owner hands to a new chat is kept whichever chat created it. One exception: a kept ss under the ss folder that is not created yet and sits in another folder than the project of the call's `workingPath` (not `_`) is re-minted with the same minute and label in that project's folder, so a first call without a path does not leave the chat under `_`. A created file never moves. The line follows the receipt line, outside the receipt hash, and the same values sit in `structuredContent.ss`:

| State | Line |
|---|---|
| minted | `ss: <path> · new · folder ready` or `· folder missing` (create the folder first) |
| kept | `ss: <path> · kept`, plus `· not created yet` when the file does not exist |
| moved | `ss: <new path> · moved from <old project>, not created yet · folder ready` or `· folder missing` |
| working path inside a council room, no `ss` input | `ss: none minted · <room> is a council room; its seat file is this chat's ss` |
| input not an ss path | `ss: <path> · new (the ss given was ignored: not an ss path)` |
| data dir outside the allowed folders | `ss: unavailable · <data dir> is outside the allowed folders; add it under Folders in the panel` |

## Shape

Frontmatter first, one key per line, all keys always present:

```markdown
---
status: active
repo: /abs/path/of/the/repo
chat: <window handle or client> · <chat URL or id>
started: 2026-10-25 01:25
parent: none
successor: none
room: none
plan: none
transcript: none
---
```

- `status`: `active` · `waiting` (`## Now` says on whom) · `handed-off` (`successor` names the next ss) · `done` · `abandoned`.
- `chat`: a chat that knows neither its URL nor an id writes the time it started or took the file over instead, so two chats of one client can be told apart.
- `parent`, `successor`, `room`, `plan`, `transcript`: absolute paths or `none`. `transcript` points at the harness's own log; the ss never holds a raw transcript.

Then a fixed body:

```markdown
# <task title, at most 80 characters>

## Now
<at most 5 lines: where it stands, what waits on whom, the one next step>

## Asked
1. 01:22 <the owner's decisive words, one line, quoted>

## Next
- [ ] <step>

## Decisions
- Decided: X · because Y · rejected Z · reopen if W

## Open
- N1 <item, its weight, what closes it>

## Files
- <absolute path> (<commit hash when committed>)

## Log
- 01:55 <what this turn changed, one line>
```

- `## Now`, `## Next` and `## Open` are rewritten each turn that acted or updated `ss`; a finished step leaves `## Next` and survives as its `## Log` line. `## Log` is the only section that grows, one line per turn that acted or updated `ss`.
- `## Asked` numbers each order or substantive investigation prompt with its time and keeps owner orders, scope boundaries, and audit questions **verbatim**; link huge external dumps (transcripts, multi-page logs) instead of pasting them whole.
- `## Open` uses the `N`/`Q`/`T` codes of `agent.A4`.
- Everything above `## Log` fits about 4 KB; beyond that, detail moves to the plan doc or the side folder and is linked.
- Keys and headings stay English (they are parsed); prose is the chat's reply language, owner quotes verbatim.

## One writer, chained handoffs

- One chat writes an ss at a time: the one its `chat:` names. No chat writes in another chat's ss, except as below.
- **Going on with the same work.** A chat the owner hands an ss path to continue keeps that file: it passes the path as `ss`, creates none, sets `chat:` and `transcript:` to itself and `status:` to `active`, opens with a `## Log` line naming both chats, and starts each later `## Log` line with its short name. Any chat changes an existing ss by edits, which fail where another chat has changed the text, or re-reads the file right before it replaces it whole, because a whole write from memory erases what the other chat wrote. A chat that finds another chat in `chat:` stops writing in the file and, when it still has work, mints its own with `parent:`.
- **Different work, or another chat still writes the old file.** The successor mints its own ss with `parent: <old ss>`. The old chat sets its own `status: handed-off` and `successor: <new ss>`; when it cannot, the successor sets those two keys once and touches nothing else.
- Separate handoff files/letters (such as `~/.aki/handoff/`) are retired — do not create them; hand work over solely via the session file, in one of the two ways above. The successor reads the old ss and chat, takes over its Files list, and notifies related sessions.

## Council seats

Inside an `/akiflow` council room the seat file `<room>/<seat>.md` is the seat's session file: a seat mints no ss and its posts carry no `ss:` line. The chat that opened the room puts the room path in its own ss `room:` key. A room is `~/.aki/agent-council/<project>/<YYYY.MM.DD-HHMM>-<slug>/` and a seat file sits directly in it (`[a-z0-9-]+.md`). AkiMCP keeps `ss=<seat file>` like an ss and names it in the stale line, and a context call whose working path is inside a room mints none. A seat file write carries no `ss file written` line: its format is the room's, not the ss shape.

## Side folder

`<data dir>/ss/<project>/<ss name without .md>/` holds files other chats must read: briefs, openers, letters, copied transcripts, and the older part of a long ss: past 35 KB, old `## Log` lines and closed decisions move to `log-<n>.md` there, linked from `## Files`. The chat creates it when first needed; AkiMCP never does and ignores it when matching ss paths. Drafts and probes go to the harness scratchpad (`agent.C5`).

## What AkiMCP reports

All of these are facts about a file, never orders.

- **On a write**: a `write_file` or `edit_file` of an ss ends with `ss file written: <path> · shape ok`, or `· shape: missing <keys and headings>` naming each missing frontmatter key and heading. Extra factual notes follow only when they apply: `· asked empty` when `## Asked` is present with zero non-empty, non-placeholder entries; `· size: <N.N> KB (> 35 KB — move old log to the side folder)` past 35 KB (4.5.0+), where some web clients cut a file short; and, when `parent:` names a file, `· parent open: <M> item(s) not in this ss` (open bullets under the parent's `## Open` that no bullet of this file names as whole words; ticked, `DONE` (alone or followed by `(`, `:` or a dash, so `Done criteria` stays open), `(none)` and `không có` lines do not count), `· parent missing`, `· parent unreadable` or `· parent is not an ss path`. The parent is read, never written. The write always succeeds (`scripts/filesystem-mcp.js`, `shapeNote` in `scripts/session-file.js`); `shapeFromResult` (`tool-call-log.js`) still reads the `shape ok` / missing count prefix cleanly regardless of trailing notes.
- **On an acting call**: acting tools take an optional `ss` beside `receipt`. When the call did not write that file itself, the result ends with `ss: <path> · not created yet` (file missing) or `ss: <path> · last written N min ago` (15 minutes or more behind); an invalid `ss` gets `ss: not an ss path, ignored` (`scripts/rule-gate.js`). A seat file counts as an ss here.
- **In the call log** (`tool-calls.jsonl`, `scripts/tool-call-log.js`): gated calls carry `ss` (a valid ss or seat file was passed) and `ssAge` (minutes since its last write, `-1` when missing, `null` on any other read error); context calls carry `ssState` (`new`, `kept`, `moved`, `council`, `ignored`, `unavailable`); ss writes carry `ssShape` (`ok` or the count missing). No path is logged.

## Finding open sessions

No tool: `aki__search_content` with query `^status: (active|waiting)` and path `<data dir>/ss` lists the open chats (guide line in `tools.md`). A file still `active` whose last write is more than 24 hours old is reported as stale by whoever reads it; only its chat or the owner changes it.

## Legacy

`<data dir>/task/<slug>/working.md` files stay where they are, since plans cite them. A write of one is an ordinary write, with no `ss file written` line (up to 4.1.0 it got one). `task-logs/` and `tasks.json` belong to `aki__task_start`.

## Limits

On a web chat the model is the only writer: AkiMCP cannot tell chats apart (`CLAUDE.md` § Runtime, OAuth & session lifecycle) and never sets `status` itself. A chat whose host compacts away both the rule and the path starts a new ss on its next context call; HTTP chat agents following `public/guide/mcp-http.md` avoid losing `ss` across compaction and VM recycles by storing it alongside session state in the most persistent private `0600` file available (verified kickoff `GUIDE` first, else `$HOME/.akimcp/token.json`, else a gitignored workspace file verified unserved/`HTTP 403` via harmless nonce, fallback `/tmp/akimcp/token.json`, deleted on revoke or cleanup).
