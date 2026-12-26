# One session file for a long round

> Plan · drafted 2026-12-16 against 4.6.0 · done 2026-12-25 against 4.7.0, design point 2 changed 2026-12-26, not released

## Goal

When the owner hands a chat an existing session file (ss) and says to go on, that chat keeps writing in that file. Up to 4.7.0 the rule text forced it to open a new one, so a round of work that lasts weeks was spread over many files and the owner had to find the latest.

Owner, 2026-12-16: "tại sao không update hoặc ghi tiếp ss cũ ? chỉ dẫn nào ép tạo ss mới? và thực ra nên như thế nào? đôi khi tôi cần một file ss xuyên suốt cho một đợt tinh chỉnh dài hạn thì sao trời?" · "n5 n6 phải làm chứ. còn phần akimcp nó vừa release nên cần gì thì ghi pinned notes hoặc docs plan" (N6 is this plan).

## State before the change (verified against 4.6.0)

| Fact | Evidence |
|---|---|
| The rule text orders a new file per chat: "Keep one per chat", "a handoff successor mints its OWN ss", "never write another chat's ss otherwise" | `SS_STEP`, `scripts/rule-context-mcp.js:19`, used by the description, the initialize instructions and `SHARED_WORK`; repeated in the handoff bullet at `:28` |
| The same rule in the doc | `docs/feat/session-file.md` § One writer, chained handoffs |
| Past 35 KB the write line says `rotate ss`, a second push toward a new file | `shapeNote`, `scripts/session-file.js:207` |
| The server itself does not force it: an ss path passed in is kept, whichever chat created it | `sessionFor` and `keep`, `scripts/session-file.js:237-262` |
| "One ss per effort shared by every chat" was rejected for three reasons: no attribution, races, a reader cannot tell which chat wrote a stale line | `docs/plan/done/ss-session-file.md` v2 D3 |

Measured on one machine, 2026-12-16, all projects: 554 ss files, 206 of them since 2026-11-25; 211 name a parent; 11 parents have two or more children; 39 are still `active` although a child names them as parent; 39 are over 35 KB. In the case that raised this, one round had three live files, the last two opened 17 minutes apart.

## Design

1. **The owner's word decides.** A chat given an ss path by the owner to continue keeps that file: passes it as `ss=`, mints none. Without such a path nothing changes: one new file per chat.
2. **One writer at a time, shown in the file.** The chat taking over sets `chat:` and `transcript:` to itself and opens with a `## Log` line naming both chats. Each `## Log` line written after a takeover starts with the chat's short name. Before each write a chat re-reads `chat:`; when it names another chat, it stops writing there and mints its own with `parent:`. This answers the three reasons of D3: the log line gives attribution, the single `chat:` key settles who writes, and a stale line has an author.
   - Changed 2026-12-26: the text a chat is given said nothing about reading again before a write. It now says to change the file by edits, or to read it again right before replacing it whole, and to set `status:` to `active` on a takeover. Because 31 of the 92 ss writes in the call log of that day replaced the whole file, and one made from memory erases what the other chat wrote. Rejected: a read before every write, because an edit whose old text another chat changed fails by itself.
3. **A new file only for different work, or while another chat still writes the old one.** Then the chain of today applies unchanged (`parent`, `handed-off`, `successor`).
4. **Past 35 KB, thin the file, do not leave it.** Older `## Log` lines and closed decisions move to the side folder `<ss name>/log-<n>.md`, linked from `## Files`. The write line becomes `> 35 KB — move old log to the side folder`.
5. Council seats, the mint rules, the path shape and the frontmatter keys do not change.

Draft for `SS_STEP`, replacing the sentence that starts "One writer per chat": `One writer at a time: when the owner hands you an ss path to continue, keep that file (pass it as ss=, set its chat: to yourself, start your ## Log lines with your chat name) and mint none. For different work, or while another chat still writes it, mint your OWN ss with parent: <old ss>; the old chat then sets its own status: handed-off and successor: <new ss>, or, if it cannot, you set just those two keys once.` "Keep one per chat" becomes "Keep the same one all chat long".

Rejected: a lock or a writer check in the server, because AkiMCP cannot tell chats apart (`docs/feat/session-file.md` § Limits); a separate "round index" file linking the chain, because it is one more file to keep true.

## Changes that go together

- [x] `scripts/rule-context-mcp.js`: `SS_STEP` and the handoff bullet of `SHARED_WORK`.
- [x] `scripts/session-file.js`: the size text in `shapeNote`.
- [x] `docs/feat/session-file.md`: § Mint and keep, § One writer, the size note in § What AkiMCP reports, the stamp.
- [x] `docs/arch/rule-context-delivery.md`: the session-file step in the description paragraph ("the one-writer handoff chain").
- [x] Tests: `test/session-file.test.js` (the `rotate ss` match), `test/rule-context.test.js` (the two handoff phrases and the "stated once" count), `test/tool-surface.test.js` (one dated budget line), `test/fixtures/surface-default-*.json`.
- [x] `CHANGELOG.md` `[Unreleased]`.

## Checks

- [x] `npm test` green, the surface budget line stating the measured before and after characters (2026-12-25: macOS 552 of 552; Linux 549 of 552, three skipped: one needs a disk that ignores letter case, two a Git checkout).
- [x] A context call with an existing ss path made by another chat answers `kept`; a write of a file over 35 KB shows the new text. Seen 2026-12-25 through `scripts/stdio.js` with its own home and data folder: `kept`, no second file made, then `size: 38.5 KB (> 35 KB — move old log to the side folder)`.
- [x] One takeover: a second chat given an ss path writes in it, and one file for that round has `status: active`, not two. Seen 2026-12-25 with a small model given the served text, a sample ss of another chat, a new ss path offered beside it, and the owner's sentence to go on with the old file: it kept the old file, set `chat:`, opened its log line with its name and left the new path unused. It left `transcript:` on the old chat, which only `docs/feat/session-file.md` asks for. Not seen yet: a takeover in the owner's daily work.

## When

Built on 2026-12-25 in the batch after 4.7.0, because the owner asked that day to finish what was open. It changes a served tool description, so each client refreshes its tools once; a client that does not keeps the old wording, which still works.
