# Plan: Scoped temporary token for VM workers (`vm-worker`, `noSelfRevoke`)

- **Status:** planned, not started · recorded 2026-12-13 (pinned note task-1797164670766 (c) and (d))
- **Scope:** `scripts/oauth.js` (mint options), `scripts/gatekeeper.js` (`DELETE /mcp`), `scripts/system-mcp.js` (`aki__temp_token`), `scripts/panel.js` and `scripts/temp-token-cli.js` (mint form and flag), tests. No AIObox contract change.
- **Tool names:** written with the default prefix `aki__`; a server with another prefix names them the same way after that prefix.
- **Related:** [feat/security.md](../feat/security.md) (temporary tokens), [done/named-temp-token-external-api.md](done/named-temp-token-external-api.md), [../../public/guide/mcp-http.md](../../public/guide/mcp-http.md).

## 1. Problem

A temporary token used from a container VM passes through the chat provider's history, and today it carries the same tool access as the shared access token, so a leak there has a large blast radius. A token shared by several chats can also be ended by any one of them (`DELETE /mcp`, `aki__temp_token op="revoke_self"`), which cuts the others off.

## 2. Candidate design (to be settled before building)

- **Scope at mint:** an optional `scope: "vm-worker"` on `POST /api/temp-token` and `akimcp temp-token mint`. Such a token reaches the ordinary work tools (file read and write within the roots, `run_cmd` under the allowlist, `akidevrule_context`) and is refused `temp_token` beyond `list`, and any tool that changes server config, roots or identity. The default stays full access, so existing clients are unchanged.
- **`noSelfRevoke: true` at mint:** the server refuses `DELETE /mcp` and `revoke_self` for that token, with a refusal that says the owner ends it; the owner can still revoke it from the panel or CLI.
- **TTL warning:** consider an `expiresInMin` hint in `aki__temp_token op="list"` for the caller's own token, so a long chat sees the end coming before a `401`.

## 3. Open questions

- Where the scope is enforced: at tool registration per caller (changes `tools/list` per principal) or as a refusal inside the call (keeps one `tools/list`; `test/tool-surface.test.js` pins its size). Leaning to the refusal, so `tools/list` does not grow.
- Which tools exactly count as "config/roots/identity" today, listed from `scripts/provider-registry.js`.
- Whether `noSelfRevoke` should be implied by a token shown to more than one chat, or always set by hand.

## 4. Decided

- **Not built in the 2026-12-13 backlog pass.** Because: it changes who may call what over HTTP (a security boundary), needs the open questions above settled with the owner, and the rev 4 guide already tells a holder never to end a token shared with others. Rejected: building it inside the backlog pass. Reopen when the owner picks the enforcement point in § 3.
