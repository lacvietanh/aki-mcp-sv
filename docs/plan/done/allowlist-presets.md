# Shell allowlist presets — one-click Safe / Balanced / Full

> Plan · drafted 2026-12-15 · against 4.5.0 · not started

## Goal

A fresh install should be usable for real work without hand-editing `setting.json`, and switching between caution levels should be one click in panel section 6. Three presets — **Safe**, **Balanced**, **Full** — share one engine, one storage shape and one deny layer. Safe stays the default so nothing changes for existing installs; Full still blocks a short list of irreversible commands; the deny layer is a seatbelt for careless models, never a sandbox (it is stated as such in the panel and the security doc).

## Current state (verified in this tree)

| Fact | Evidence |
|---|---|
| One source for the list; server enforces, panel displays | `scripts/allowlist.js` (`DEFAULT_ALLOWLIST`, `loadAllowlist`) |
| Default is inspection-first: `ls cat grep git status/log/diff …`, plus per-OS extras | `UNIX_DEFAULT`, `MAC_EXTRA`, `LINUX_EXTRA`, `WIN_EXTRA` in `allowlist.js` |
| Entry forms: bare string = any subcommand, `[bin, ...subs]` = `args[0]` must be one of `subs` | `toMap`, `checkPermission` in `scripts/shell-mcp.js` |
| No shell: `execFile`, metacharacters (`; & | \` $ < > \n`) outside quotes refused | `Shell.parse`, `Shell.DANGEROUS_CHARS` |
| Stored shape v3: `shell.allowlist = { added, revoked }`, deltas against `DEFAULT_ALLOWLIST` | `normalizeStored`, `toStored` in `scripts/panel.js` |
| `git` has read-form guards; `git ls-remote` takes no args; interpreters run only from trusted dirs unless listed | `GIT_READ_FORMS`, `GIT_NO_ARGS_SUBCOMMANDS`, `preallowedByDir` |
| Panel section 6 is a chip editor + save; no preset concept | `scripts/config-page.js`, `public/panel-client.js` |
| Stance: guardrail for weak/overeager models, not a lock against the owner | `docs/feat/security.md` |

## Findings

### Engine gaps (F)

- **F1 — `args[0]` is a subcommand slot, but flag-first tools put flags there.** `git -C <repo> status`, `curl <url>` (no flag first), `sed -n …`, `base64 -i <file>` are refused even when the equivalent `git status` or `curl -sS <url>` passes. Users work around it with long flag lists (order-sensitive) or bare entries (unrestricted). Observed live: routine file transfer and repo inspection were blocked by `scp`, `base64`, `sed`, `git -C`.
- **F2 — `env` is an allowlist bypass.** An entry `["env", "PATH=…"]` matches, then `env` executes the next token, which is never checked. Anything `env` can launch is effectively allowlisted. This is a general hole, not a config mistake.
- **F3 — path entries match the literal string, not the binary.** Listing `/usr/bin/sqlite3` and `sqlite3` separately is the normal outcome; one entry per invocation path is unmaintainable, so users end up listing bare names anyway.
- **F4 — bare `find`, `awk`, `sort -o`, `sed -i`, `rsync -e`, `ssh` are code-execution or write primitives**, which is why the default excludes `find`/`sort`/`fd`. A preset that adds them must say so rather than pretend the list is read-only.
- **F5 — there is no notion of a base set.** Deltas are computed against the single `DEFAULT_ALLOWLIST`; a second base cannot be expressed without a stored marker.
- **F6 — no deny layer.** Once a binary is listed bare, every argument it takes is allowed: `rm -rf ~`, `git push --force`, `chmod -R 777 /`, `diskutil eraseDisk`, `killall`. The only current guard is the human reading the list.

### Surveyed install (one real `setting.json`, anonymized)

| Observation | Consequence |
|---|---|
| ~45 added entries, including `rm`, `cp`, `chmod`, `ssh`, `rsync`, `python3`, `node`, `osascript`, `wrangler`, `firebase deploy`, `gh release`, `git` write subcommands, `npm install/ci`, `npx` | Effectively "Full" already, assembled by hand over months |
| `["env", "PATH=…"]` present | F2 is live: any binary can be run through `env` |
| `find` listed bare | `-exec`/`-delete` reachable (previously accepted as risk in `docs/plan/done/shell-allowlist.md`) |
| `curl` restricted to a ~35-flag list | Works only when a flag comes first; `curl <url>` is refused |
| Duplicate path + bare entries (`sqlite3` and `/usr/bin/sqlite3`, `modal` and a full path) | F3 in practice |
| A relative script entry (`./make.sh`) | Only matches when `cwd` is that folder; silent failure elsewhere |
| Missing `mkdir`, `scp`, `sed`, `base64` | Friction on ordinary tasks; each miss costs a round trip to the owner |

The lesson is not that this list is wrong — it is that a working list converges on "most tools, some scoped, nothing denied", and the product currently ships only the opposite extreme. Presets make that middle reachable in one click and put a deny layer under it.

## Options

- **A — docs only** (publish a recommended list in README). Cheap, no code. Steelman: zero risk, no engine change. Rejected: F1/F2/F6 remain, and a pasted list still drifts per OS and per machine.
- **B — presets in code + one-click in panel + deny layer** (chosen). Steelman against it: more surface in a subsystem the owner asked to keep stable. Answer: it is one module (`allowlist.js`), one panel section, additive storage key, and it removes the need for every user to hand-build what the surveyed install built.
- **C — per-command approval prompts.** Strongest security, worst fit: `docs/feat/security.md` records that the guardrail exists precisely because per-call prompts are unbearable for the models this protects against. Rejected.

## The three presets

All three are built from shared fragments (no entry written twice) and filtered by `process.platform` exactly like today. Names only, no absolute paths, so PATH resolution is the user's own.

| Preset | Audience | Adds over the previous | Honest guarantee |
|---|---|---|---|
| **Safe** (default) | fresh install, untrusted model, "look, don't touch" | — (identical to today's `DEFAULT_ALLOWLIST`) | read-only inspection; no write or execute primitive |
| **Balanced** | daily coding with a model you mostly trust | local file ops (`mkdir touch cp mv rm ln chmod tar zip unzip tee`), read helpers (`rg base64 shasum sha256sum md5sum diff`), `sed` without `-i`, flag-aware `curl` GET-only (no `-o -O -T -K -F -d`), `git` + `add commit restore mv rm switch fetch stash` (no `push`, no `reset --hard`, no `clean -fd`), `npm/pnpm/yarn run|test|ci|install|list|view|pack`, `node`/`python3`/`pytest` **script-path only** (flags like `-c -e -m --eval` refused) | everything local; nothing that pushes, publishes, formats a disk, or runs inline code; remote access stays closed |
| **Full** | power user, release/ops work, model trusted with the machine | `ssh scp rsync docker kubectl make npm publish gh wrangler firebase brew apt-get pip3 osascript awk find` and bare `node python3 npx` | work-complete: every normal dev/ops task runs; the deny layer still refuses the irreversible list below; a malicious model is **not** contained (interpreters are code execution) — stated in the panel |

`shell.allowlist.denyGuards: false` in `setting.json` turns the deny layer off for an owner who wants raw Full; no UI toggle, documented in `docs/feat/security.md`. There is no fourth preset: any hand edit is a delta on top of the chosen preset, shown as "Balanced (edited)".

## Deny layer (all presets, evaluated after the allow check)

Tokenized argv matching; **best effort, seatbelt only**. Each rule carries the message the model sees, so a refusal teaches the next step instead of inviting a retry loop.

| Rule | Refuses | Why |
|---|---|---|
| `rm` root/home | any arg that resolves to `/`, `/*`, `~`, `$HOME`, `..` at depth 0, or `--no-preserve-root`; `rm -rf` with no path | one keystroke from unrecoverable |
| `chmod`/`chown` system | `-R` together with `/`, `/usr`, `/etc`, `/bin`, `/System`, `/Library`, `/var` | bricks the OS, not the project |
| disk | `dd of=/dev/…`, `mkfs*`, `fdisk`, `parted`, `wipefs`, `diskutil erase*` | irreversible, never part of a coding task |
| power/session | `shutdown`, `reboot`, `halt`, `poweroff`, `killall` | ends the owner's session and this server |
| privilege | `sudo`, `su`, `doas` | the allowlist is the only approval surface; escalation bypasses it |
| `git` destructive | `push --force` / `-f` (`--force-with-lease` stays allowed), `reset --hard`, `clean -fdx`/`-fxd`, `filter-branch`, `filter-repo`, `-c` / `config` | loses work or executes config-supplied code |
| publish/delete | `npm publish`/`unpublish`, `gh release delete`, `docker system prune --volumes`, `kubectl delete namespace`, `dropdb` | outward-facing, hard to reverse |
| `env` (F2) | never matched as a binary: `env VAR=val bin args` strips the assignments and re-checks `bin` against the allowlist | closes the bypass without losing the use case |

Limits stated in the doc and in the refusal text: the deny layer cannot see inside `python3 -c`, `node -e`, `osascript`, `make` or a shell script the model just wrote. Those are code execution; that is why they are absent from Safe and Balanced.

## Engine changes

- **E1 — presets as data.** `PRESETS = { safe, balanced, full }` in `scripts/allowlist.js`, built from shared entry fragments; `safe` keeps today's value. `loadAllowlist()` picks the base from `setting.json` `shell.allowlist.preset` (missing → `safe`), then applies `added`/`revoked` deltas against that base.
- **E2 — stored shape stays v3 + one optional key.** `{ "preset": "balanced", "added": [...], "revoked": [...] }`. An older server ignores `preset` and applies the deltas to Safe — fails closed (fewer commands), never open. `toStored(effective, preset)` computes deltas against the chosen base.
- **E3 — flag-aware entries (F1).** New entry form `{ "bin": "curl", "flags": ["-sS", "-L", "-m"], "positional": true }`: leading `-` tokens must be in `flags`, positional args are free. Applied to `curl`, `sed` (no `-i` in Balanced), `tar`, `zip`. `args[0]` subcommand matching stays for everything else; `git -C`/`-c` stay refused on purpose (`-c` executes config-supplied code, `-C` hides the repo from the folder scope).
- **E4 — `env` de-prefixing (F2).** Parse `VAR=value` prefixes, then run the same permission check on the real binary. No preset lists `env`; a hand-added `env` entry no longer widens anything.
- **E5 — deny layer.** `DENY_RULES` + `assertNotDenied(bin, args, cwd)` called from `checkPermission`; `shell.denyGuards === false` disables it. Refusal text names the rule and, where one exists, the safer alternative (e.g. `git push` without `--force`, the `git` tool for tags).
- **E6 — panel API.** `POST /api/allowlist` accepts an optional `preset`; `POST /api/allowlist/preset { preset }` returns `{ preset, added, removed, effective }` so the panel can show what changed and Undo from the response. Settings stay read per call, so the switch is live on the next tool call with no restart.

## Panel UX (section 6)

Three buttons above the chips: **Safe · Balanced · Full**, current one marked, each with a one-line caption. One click applies and saves immediately, keeps entries the user added by hand on top of the new base, and shows `Balanced applied · +23 −0 · Undo` in the section message. Clicking a preset never silently drops custom rows: they are re-added as deltas and listed in the message when the count is non-zero. The chip editor and Save button are unchanged, so the preset is a starting point, not a mode.

## Tests & acceptance

- `test/allowlist-presets.test.js`: each preset's shape; Safe deep-equals the pre-change `DEFAULT_ALLOWLIST`; deltas computed against the chosen base; legacy `{ added, revoked }` with no `preset` behaves exactly as today; unknown preset falls back to Safe.
- `test/shell-mcp.test.js` additions: flag-aware `curl -sS <url>` passes and `curl <url>` passes, `curl -o /tmp/x` refused in Balanced; `node -e` refused, `node scripts/x.js` allowed; `env PATH=/x rm -rf /` refused; every deny rule has one allow case and one refuse case; `git push --force` refused, `git push` allowed in Full.
- Acceptance: fresh install unchanged; one click in the panel changes the effective list on the next tool call; `npm test` green; no absolute personal path, hostname or username in `scripts/allowlist.js`, `docs/`, or fixtures; `docs/index.md` updated; `CHANGELOG.md` `[Unreleased]` entry; README section 6 and the panel helptext describe the three presets and the deny layer's limits in the same words.

## Docs to update

`docs/feat/security.md` (presets, deny layer, `env` fix, the "seatbelt not sandbox" sentence), `README.md` section 6, `docs/index.md`, panel helptext in `scripts/config-page.js`, `CHANGELOG.md`.

## Risks & reopen triggers

- **False confidence in the deny layer** → the refusal text and both docs say what it cannot see; tests pin the limits.
- **Preset switch losing custom rows** → extras are preserved as deltas and Undo is offered.
- **Old server reading a new `setting.json`** → fails closed (deltas over Safe); noted in CHANGELOG.
- **Windows parity** → presets filter by `process.platform`; no macOS-only binary in a shared fragment; Git for Windows supplies the Unix tools, as today.
- **Reopen if** a preset entry is tied to a data-loss report, a model gains a new execution primitive not in the deny table, or a platform adds a flag that turns a Balanced entry into code execution.

## Execution order

- [x] E1/E2 presets + storage + tests (no behavior change on fresh install)
- [x] E3 flag-aware entries, E4 `env` de-prefix, E5 deny layer + tests
- [x] E6 panel API, preset buttons + Undo in section 6
- [x] Docs, helptext, index, CHANGELOG; then `npm test` and a live panel check on macOS + Linux


Rule files applying to this path (separate from this tool's output; applies to work in this repository only): /Volumes/DEV/pj/aki-mcp-sv/CLAUDE.md (sha256 676d5c47392b). Readable with aki__read_text_file.
