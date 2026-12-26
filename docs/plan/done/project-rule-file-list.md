# Plan: AkiMCP stops handing out GEMINI.md

Status: done 2026-12-25 against 4.7.0, not released. From [research/audit-rule-file-delivery-dec25.md](../../research/audit-rule-file-delivery-dec25.md).

## Goal

A caller gets from AkiMCP the project rules meant for every AI, and no file written for one model line that loads it by itself.

## Decision

`GEMINI.md` leaves `PROJECT_FILES` in `scripts/rule-context.js`. That one list feeds the context result, the write gate, the read-tool line and the receipt, so one entry less changes all four.

Rejected: delivery by model line, and correcting the project files one by one; reasons and the reopen trigger are in the research doc.

## Steps

- [x] Tests, each seen failing on the old list: a project's context leaves `GEMINI.md` out; a write into a folder whose only rule file is `GEMINI.md` runs at once; the line a read tool adds does not name it
- [x] `scripts/rule-context.js`: remove the name; its comment says why, and the header of `scripts/project-rules.js` no longer names Gemini CLI
- [x] `docs/arch/rule-context-delivery.md`, `docs/feat/tools.md`, `CHANGELOG.md`, `docs/index.md`
- [x] Review of the change by a seat that did not write it (five points, all corrected); full suite green

## Stays as it is

`AGENTS.md` and `CLAUDE.local.md`, the receipt format, the 32 KiB cap on pushed rules, every tool name, description and schema.

## Upgrade

Receipts live in memory, so the restart an upgrade needs already asks every chat for a new one. Nothing else changes for a caller.
