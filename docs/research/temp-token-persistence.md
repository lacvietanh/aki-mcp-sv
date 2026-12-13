# Temporary token restart persistence

- **Status:** implemented in commit `67fb102`, released in 4.5.0

## 1. Start time

2026-12-12

## 2. Initial purpose

**Question:** can named temporary HTTP Bearer tokens survive an AkiMCP restart without weakening the security model?

**Context at the time (4.4.0):** temporary tokens (`plan/done/web-chat-client.md`, `plan/done/named-temp-token-external-api.md`) lived only in the `tempTokens` `Map` in `scripts/oauth.js`. Any restart (manual, OS sleep or reboot, config reload) ended every one, so each web-chat client had to mint a new token and bootstrap again, even with hours left on its TTL.

**Constraints:**
1. `~/.aki/mcpsv/tokens.json` (main OAuth and Bearer state, shape pinned by the AIObox contract) stays untouched.
2. Expiry, revoke, hard-roll invalidation and the no-refresh-grant rule hold across restarts.
3. Path-taking tools never reach the stored file, and no tool output carries a live temp token, except the `temp_token` tool's own mint and reveal answers.
4. Core scope only (`CLAUDE.md` § Stable core): no AIObox-specific logic, no tool-surface addition.

## 3. Strategy

Persist temp tokens in their own `0600` sidecar file beside `tokens.json`, validate and scrub it at load, save on every lifecycle change (usage metadata throttled), and extend the existing credential-file guard and output redaction to it, with one exemption for `temp_token`.

## 4. Checklist

- [x] **Sidecar store:** `TEMP_TOKENS_PATH = path.join(USER_DIR, 'temp-tokens.json')` in `scripts/userdata.js` (honors `$AKI_MCP_DATA_DIR`), written atomically (`writeFileAtomic`, mode `0600`):
  ```json
  { "version": 1, "tokens": { "<sha256-hex-64>": { "token": "<plaintext while live, else null>", "name": null, "created": 0, "expires": 0, "revoked": false, "lastAddress": null, "lastAgent": null, "lastSeen": 0 } } }
  ```
  Separate from `tokens.json` so OAuth state needs no migration and `roots.js` can take `entry.token` alone as a secret (never the hash keys).
- [x] **Load (`loadTempTokens`, right after `loadTokens()`):** unreadable or corrupt JSON is skipped with a log line and boot continues; a key must be 64 lowercase hex and `created`/`expires` finite numbers; a record with `raw.expires + TEMP_TTL_MS < now` (revoked ones too) is dropped; `token` is kept only when `!revoked && raw.expires >= now && tokenHash(raw.token) === hash`, else set to `null`; the file is rewritten once if anything was dropped or scrubbed.
- [x] **Saves:** immediate atomic save from `mintTempToken` (which also prunes and scrubs), `endTempToken`, `renameTempToken`, `extendTempToken`, `scrubExpiredTempTokens`, and `bearerPrincipal` when an expired entry still holds a token. Revoke-all and a hard roll (`rotateAccessToken({ revokeRefresh: true })`) end tokens with `persist: false` in a loop and save once. `noteTempTokenUse` saves at once on first use or a changed address or user agent, otherwise at most every `TEMP_USE_SAVE_THROTTLE_MS` (30 s).
- [x] **Isolation and redaction:** `TEMP_TOKENS_PATH` joins `CREDENTIAL_FILES` in `scripts/roots.js`, so `refuseCredentialArgs` and the file checks refuse it; `credentialSecrets({ excludeTempTokens })` adds each live `entry.token` matching `SECRET_SHAPE`, so every tool output redacts it; `scripts/provider-registry.js` passes `{ excludeTempTokens: true }` to `redactResult` only for `temp_token`.
- [x] **Panel copy:** `#tempKickoffNote` in `scripts/config-page.js` no longer says a restart ends the token.
- [x] **Tests:** an isolated subprocess restart suite in `test/temp-token.test.js`.

## 5. Result

Temp tokens survive a restart with every constraint held: a live token keeps working with its name, `lastAgent` and reveal; a revoked or expired one stays ended and loses its plaintext; a record 4 h past expiry is dropped; `tokens.json` is unchanged.

- **Verification:** `node test/temp-token.test.js` runs on a temporary `AKI_MCP_DATA_DIR` (no write to the live `~/.aki/mcpsv/`) and checks: mode `0600`; revoked plaintext scrubbed; a past-retention record pruned at load; a freshly expired record scrubbed at load; a live token, its `lastAgent` and its reveal surviving a restart; `retired` status after restart; `refuseCredentialArgs` refusing the file. Not verified: behavior on a filesystem without POSIX modes (Windows `0600` is advisory).
- **Corroborating links:** `scripts/oauth.js` (`loadTempTokens`, `saveTempTokens`, `noteTempTokenUse`), `scripts/roots.js` (`CREDENTIAL_FILES`, `credentialSecrets`), `scripts/provider-registry.js`, `test/temp-token.test.js`, `test/credential-redaction.test.js`.

## 6. Decision

**Action:** built in commit `67fb102`, released in 4.5.0 (`CHANGELOG.md` [4.5.0]).

**Cross-references:**
- `docs/feat/security.md` — the `temp-tokens.json` row and the temp-token limits.
- `README.md` — the restart sentence, the data tree and the secrets list.
- `docs/plan/done/core-io-concurrency-hardening.md` P2 — the `credentialSecrets()` cache keys on every credential file, `temp-tokens.json` included, and keeps one slot per `excludeTempTokens` value.
- `docs/plan/done/IMPORTANT-akimcp-aiobox-contract.md` — the temp-token panel API AIObox reads.
- A hard roll ends and scrubs every stored temp token by design; Revoke, expiry or a hard roll ends one, a restart does not.
