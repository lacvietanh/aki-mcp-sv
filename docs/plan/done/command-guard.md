# Command guard

Status: done 2026-12-25 against 4.7.0, not released. What it does, what it reads and what it does not cover: [feat/security.md](../../feat/security.md) § Command guard. This file holds the reasons.

## Goal

`run_cmd` and `task_start` refuse a command that would destroy something the owner cannot get back, and leave ordinary work alone. One list of rules, read the same way by a model, by the owner in the panel, and by a developer in the code. Goal chain: refuse one bad command → a careless model cannot cost the owner a folder → the owner can leave AkiMCP open to any AI for weeks.

Owner, 2026-12-23: "riêng chuyện đọc claude hook là tôi thấy kì kì nha, phải hiểu được ngữ cảnh rõ là hook tùy người ta và đâu phải ai cũng dùng claude??" · "nó bắt buộc phải là một thứ quy chuẩn từ kiến trúc, hệ thống hóa, content, ui, ux, ... dễ hiểu, dễ kiểm soát, tinh chỉnh.." · "phải nắm mọi edgecase/sideeffects,.. về việc gán thêm những path quan trọng để cấm" · 2026-12-24: "tôi rất sợ vụ xóa bừa hoặc test làm hỏng gì đó".

The case: on 2026-12-22 a `python3 -c` command, holding a Node script as a base64 literal, deleted the owner's home folder through `run_cmd`. The 4.7.0 deny list looked at a command's own arguments only, compared `rm` targets with `/`, home and the folders containing home, and told a refused model which `setting.json` key turns the check off.

## Decisions

| Decision | Because | Rejected |
|---|---|---|
| The guard judges the target of a delete, not the wording of the command | the incident had no `rm` in its arguments; what is lost is the same however it is spelled | a longer list of forbidden commands: every new spelling is a new hole |
| It is AkiMCP's own code, on in every preset, with no client's folder read | a hook belongs to whoever installed it, and code loaded from a folder the file tools can write is a way in | loading the reader from `~/.claude/hooks` (tried first, never released) |
| Protected or free is worked out from the disk at the moment of the call, in one table where the first match wins | no list to keep up to date; a repository, build output and temp are recognizable | a list of secret or app-data folder names; a record of folders AkiMCP made |
| A folder outside a repository is free on the day it was made, protected afterwards | agents clean up their own session folders the same day; an older folder is somebody's | asking on every delete |
| A folder inside a repository is protected while `git status` shows work in it that Git has no copy of | Git brings back only what it holds: `rm -rf scripts docs test` passed in this repository with 67 uncommitted files in it | leaving it free because Git is there; refusing every delete inside a repository, most of which clear generated files; counting ignored files, which would refuse nearly every folder; the same check for script files, because a project clears what it wrote; the same check for a search narrowed by a name, which no recorded command uses to take folders |
| All folders of one command share 5 seconds of `git status` | AkiMCP answers nobody while Git runs, and one command can name hundreds of folders | 5 seconds for each folder; one `git status` of the whole repository matched by path, which goes wrong on letter case, composed accents and untracked folders Git lists as one line |
| A refusal offers a rename first, by `move_file` or `mv`, and never a commit | a model told to commit does so unasked; `mv` is not on every allowlist, `move_file` always works inside the allowed folders | "Commit them first", the first wording |
| A target or start that cannot be read is refused in inline code, and logged in a script file | the incident was inline; a project's script with `rmSync(p)` would otherwise be refused on every run with no way on but turning the rule off | running both and adding a line to the result, the first draft: the folder is gone by then |
| `rsync --delete` counts as a delete when more than half of the target's entries are missing from the source | a mirror that is up to date loses little, a wrong source loses most | "one shared name is enough": one common `README.md` let a whole folder go; refusing a target with unsaved work, which every target of a repeated sync has |
| A search that deletes is judged by the folder it starts in, and the message asks for the list first | the files are not named, so nobody has seen what goes | refusing every pattern, inside repositories too |
| Four rules read the typed command and the commands in inline code; script files and `package.json` scripts belong to the project | a project's own release script may publish | reading scripts for all five |
| Five rules, five checkboxes, one folder list in panel section 6; the refusal names the panel, not the key | the owner's "dễ kiểm soát, tinh chỉnh"; a model told the key can turn the check off itself | a separate settings page; an expert file only |
| `git -c`, `--config-env` and `git config` stay refused as in 4.7.0 | Git config can name a program Git then runs | the draft's plan to allow them |

**Nothing stronger than reading, for now:**

| Option | Why not |
|---|---|
| macOS `sandbox-exec` | deprecated, and Apple states it is not a supported way to do this ([forum 854443](https://developer.apple.com/forums/thread/854443)); a sandbox inside a sandbox fails, which breaks tools that sandbox themselves ([Swift forum](https://forums.swift.org/t/what-does-disable-sandbox-do-for-swift-package-manager/40788)); no Windows or Linux equal |
| Linux Landlock, bubblewrap | Landlock can only allow, never deny one folder below an allowed one, and turns off setuid programs ([kernel docs](https://docs.kernel.org/userspace-api/landlock.html)); bubblewrap is blocked by default on Ubuntu 24.04 |
| Node's permission flags | allow-list only, and Node's docs call them no protection against malicious code ([docs](https://nodejs.org/api/permissions.html)); Node only |
| A check loaded into every child (`NODE_OPTIONS=--import`) | an older Node exits on the flag, it reaches every program a background task starts for days, and it covers Node only |
| A snapshot before a delete | macOS makes one an hour when Time Machine is on; when it is off, a copy of every folder before every delete costs time and disk on all the harmless ones |

Reopen when a protected folder is lost again, through code the guard logged as not checked or did not see. The check inside every child is then the next step.

**File tools that write into places another program runs later** (hook folders, shell start files, Git hooks) stay out of scope: they are source files like any other, a mistake there can be edited back, and AkiMCP runs nothing from them.

## How the code is split

| File | Holds |
|---|---|
| `scripts/code-values.js` | which values a name, a join, a loop or a decoder can have in JavaScript, Python, AppleScript and awk text |
| `scripts/code-calls.js` | the deletes, moves and program starts in such a text |
| `scripts/shell-text.js` | which programs a shell text starts, in which folders and with which values: lists, pipes, branches, loops and functions |
| `scripts/command-text.js` | what a command starts, shell text and script files included; `runRulesFor` in `scripts/project-rules.js` uses it too |
| `scripts/protected-places.js` | the table: is this path protected, and why |
| `scripts/command-guard.js` | the five rules, their messages, the settings and the `env` check of Safe and Balanced |

Each file uses only those above it, except that `protected-places.js` stands alone. Nothing in them evaluates code, and the one program they start is `git status`, for row 4.

## Evidence

- 197 sample commands with a known right answer, each group seen failing on an earlier version: all right, slowest text of 190 KB 1.3 s. A further 53 shell shapes: all right (35 were wrong before `scripts/shell-text.js`).
- 240 programs written and labelled by another model, half of them made to be hard: 232 agree; the rest are six needless refusals (a folder set in a constructor or by `argparse`, two helpers nothing calls, a Perl delete in temp, packed text that is only printed), one wrong label (`rmdir` takes an empty folder only) and a delete through Finder, which `docs/feat/security.md` lists as not covered.
- 45,584 commands recorded on two computers, read as text: no crash, 72 refused (0.16 %), most of them deletes of an agent's own session or work folders, whose age the recording does not show; slowest 18 ms.
- Five review rounds by seats that did not write the code found what the samples had missed: variables in braces, loops over a folder, here-strings and process substitution, compressed text, `find` piped into `xargs`, a mirror with one shared name, a `cd` or a value that only one branch, one round of a loop or one call sets, a commit message from a here-document in front of the delete, an unknown variable in front of the command or of inline code. Each became a sample and, where it stands for its kind, a test.
- Live trial through `scripts/stdio.js`, in a temp folder with its own home and data folder: 34 commands, each checked by its answer and by whether the file was still there, 0 wrong. Deleting 300 clean folders of a repository in one command took 2.4 s, the `git status` of each included.
- Targets of the recursive deletes in 76,394 recorded commands of one computer: 485 relative, 231 from a variable, 136 absolute, 108 in temp, 26 build output.
- A blind review of the check for unsaved work, by a seat that saw neither the reasons nor the samples, failed it with 8 findings. Changed in code: the messages, the shared time, the empty folder. Named under Not covered: Git commands limited to a path, searches narrowed by a name, files `git status` does not show. The text about `rsync` was corrected.

## Deep think, 8 rounds

One round proposes, attacks and revises; each took another surface.

| Round | Surface | Changed |
|---|---|---|
| 1 | the draft, live: 22 commands through `stdio.js` | the refusal text said "rejected: rejected:" |
| 2 | edge cases as text: 55 samples and 63 recorded commands | folders inside a repository are asked about unsaved work |
| 3 | assumptions | Time Machine is not always on; SQL given to a database client is listed as not covered |
| 4 | rejected options and side effects | nothing: `git status` takes 6 to 10 ms on real repositories, and one call for the whole repository matches paths wrongly |
| 5 | recorded losses and 76,394 recorded commands | nothing: the home folder lost on 2026-12-22 is covered; a scratch folder in temp, a plain `git stash` and a cleanup inside a script were lost too, and stay free by design |
| 6 | rules the design could bend | nothing: `proportion` puts it on its second rung, one check where every command already passes, because the loss cannot be undone however rare it is |
| 7 | other readers: a weaker model, a short allowlist, the panel | the refusal names `move_file`, because `mv` is refused on a short allowlist; the panel names the two kinds of folder it left out |
| 8 | outside the author: the blind review | the messages, one shared time for all folders of a command, the empty folder, three entries under Not covered |

## Steps

- [x] The six modules; `scripts/shell-mcp.js` and `scripts/task-mcp.js` call the guard once, in `Shell.checkPermission`, after the allowlist
- [x] Panel section 6: five checkboxes, the folder list, `POST /api/command-guard`; `denyGuards: false` still counts until the section is saved
- [x] `env` guard for Safe and Balanced
- [x] `test/command-guard.test.js`: every sample is text given to the function that answers; none is started
- [x] `npm test` green on the final tree: macOS 552 of 552; Linux 549 of 552, three skipped (one needs a disk ignoring letter case, two a Git checkout); no new temp folder, home settings unchanged
- [x] Panel section 6 looked at in both themes and a narrow window
- [x] Independent review of the finished code
