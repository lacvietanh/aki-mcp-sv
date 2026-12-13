# Temporary Token Restart Persistence — Research & Change Record

- **Date:** 2026-12-12
- **Status:** Implemented in commit `67fb102` (unreleased; CHANGELOG [Unreleased]), tested in `test/temp-token.test.js`
- **Boundary check:** Core credential lifecycle & operational reliability in `aki-mcp-sv` (`CLAUDE.md § Stable core`: zero AIObox-specific logic or tool-surface additions; applies generically to every HTTP temporary-token caller).

## 1. Context & Problem Statement

Before this change (`plan/done/web-chat-client.md`, `plan/done/named-temp-token-external-api.md`), named temporary HTTP Bearer tokens lived strictly in process memory (`tempTokens` `Map` in `scripts/oauth.js`). Whenever `aki-mcp-sv` restarted (e.g., manual restart, OS sleep/reboot, or config reload), every active temporary token vanished immediately, forcing every web-chat HTTP client to re-mint a token and re-bootstrap even when hours remained on its TTL or extended expiry window.

At the same time, persisting temporary tokens cannot weaken the existing security model:
1. Main OAuth/Bearer token storage (`~/.aki/mcpsv/tokens.json`) must stay isolated and untouched.
2. Temporary tokens must retain their expiry, revocation, hard-roll invalidation, and no-refresh-grant guarantees across restarts.
3. Persisted files must be inaccessible to path-taking MCP tools (`roots.js`) and never leak plaintext secrets into tool outputs, while still allowing the dedicated `temp_token` management tool to return minted/revealed secrets to authorized callers.

## 2. Architecture & Design Decisions

### Separate `0600` Sidecar Store (`temp-tokens.json`)
- **Path:** `TEMP_TOKENS_PATH = path.join(USER_DIR, 'temp-tokens.json')` in `scripts/userdata.js` (default `~/.aki/mcpsv/temp-tokens.json`, honoring `$AKI_MCP_DATA_DIR`).
- **Format:** Atomic JSON write (`writeFileAtomic`, mode `0600`):
  ```json
  {
    "version": 1,
    "tokens": {
      "<sha256-hex-64>": {
        "token": "<plaintext-while-live-or-null>",
        "name": "<optional-label-or-null>",
        "created": 0,
        "expires": 0,
        "revoked": false,
        "lastAddress": "<truncated-ip-or-null>",
        "lastAgent": "<truncated-ua-or-null>",
        "lastSeen": 0
      }
    }
  }
  ```
- **Why separate from `tokens.json`:** Keeps OAuth/main-Bearer state untouched, avoids cross-file migration risk, and lets `roots.js` apply targeted secret extraction (`entry.token` only, never hashing keys).

### Boot-Time Validation, Pruning & Plaintext Scrubbing (`loadTempTokens`)
- Runs on module initialization right after `loadTokens()`.
- Fails safe on unreadable/corrupt JSON (logs `[oauth] skipping unreadable ...` and continues boot).
- Validates every key as 64-char lowercase hex and requires finite numeric `created` / `expires`.
- Prunes records past retention (`raw.expires + TEMP_TTL_MS < now`).
- Keeps plaintext `token` **only** when `!revoked && raw.expires >= now && tokenHash(raw.token) === hash`; any expired, revoked, or hash-mismatched record has `token` forced to `null`.
- Rewrites `temp-tokens.json` atomically if any entry was pruned or scrubbed during boot.

### Mutation Persistence & Write Throttling
- **Immediate atomic save (`saveTempTokens`):**
  - `mintTempToken` (after scrubbing expired plaintext and pruning old entries)
  - `endTempToken` (single revoke, scrubs `entry.token = null` and marks `revoked = true`)
  - `renameTempToken`, `extendTempToken`
  - `scrubExpiredTempTokens` and `bearerPrincipal` (when an expired entry still holds non-null `token`)
- **Batched single save:**
  - `revokeTempTokenTarget({ all: true })` and `rotateAccessToken({ revokeRefresh: true })` (hard roll) call `endTempToken(..., { persist: false })` in a loop and flush once via `saveTempTokens()` if any token ended.
- **Throttled usage metadata save (`noteTempTokenUse`):**
  - Persists `lastAddress` / `lastAgent` / `lastSeen` immediately on first use or when address/user-agent changes, and otherwise throttles disk writes to `TEMP_USE_SAVE_THROTTLE_MS = 30_000` (30 s) to prevent write amplification on busy HTTP streams.

### Credential Isolation & Output Redaction (`roots.js`, `provider-registry.js`)
- `TEMP_TOKENS_PATH` is added to `CREDENTIAL_FILES` in `scripts/roots.js`, so `refuseCredentialArgs` and file-access checks block all path-taking tools from accessing `temp-tokens.json`.
- `credentialSecrets({ excludeTempTokens = false })` extracts live `entry.token` values matching `SECRET_SHAPE` from `TEMP_TOKENS_PATH` so every generic tool output (`run_cmd`, file reads, task logs, etc.) redacts any accidentally echoed temporary token to `[redacted]`, without redacting the 64-hex token ID hashes.
- `scripts/provider-registry.js` passes `{ excludeTempTokens: true }` to `redactResult(...)` **exclusively** for `name === 'temp_token'`, preserving `temp_token` mint/reveal responses while keeping all other tools scrubbed.

## 3. Code & Test Inventory (6 Modified Files)

| File | Change Summary |
|---|---|
| `scripts/userdata.js` | Exports `TEMP_TOKENS_PATH` (`<USER_DIR>/temp-tokens.json`). |
| `scripts/oauth.js` | Adds `TEMP_USE_SAVE_THROTTLE_MS`, `saveTempTokens()`, `loadTempTokens()` at boot, batched persistence on hard-roll / revoke-all, throttled persistence in `noteTempTokenUse()`, and expiry plaintext scrubbing on read/auth. |
| `scripts/roots.js` | Adds `TEMP_TOKENS_PATH` to `CREDENTIAL_FILES`; extracts only `entry.token` secrets in `credentialSecrets({ excludeTempTokens })`; forwards `options` from `redactResult(result, options)`. |
| `scripts/provider-registry.js` | Passes `{ excludeTempTokens: true }` to `redactResult` only for tool `temp_token`. |
| `scripts/config-page.js` | Updates `#tempKickoffNote` help text to remove `"or AkiMCP restarts"` (now `"until it is revoked or expires"`). |
| `test/temp-token.test.js` | Adds isolated subprocess restart-persistence suite verifying `0600` permissions, revoked secret scrubbing, boot-time pruning of past-retention entries, boot-time plaintext scrubbing of freshly expired entries, survival of live token + `lastAgent` + reveal secret across restart, persisted `retired` status, and `roots.refuseCredentialArgs` blocking. |

## 4. Verification & Known Follow-Ups

- **Automated verification:** `node test/temp-token.test.js` (isolated temp `AKI_MCP_DATA_DIR`, zero writes to live `~/.aki/mcpsv/`).
- **Operational notes for future work in `aki-mcp-sv`:**
  - `temp-tokens.json` is now part of `CREDENTIAL_FILES`; the cache added to `credentialSecrets()` (`docs/plan/done/core-io-concurrency-hardening.md` P2) keys on every credential file, `TEMP_TOKENS_PATH` included, by size, inode and nanosecond mtime and ctime, and keeps one slot per `excludeTempTokens` value.
  - Hard-rolling the main access token (`rotateAccessToken({ revokeRefresh: true })`) intentionally revokes and scrubs all persisted temporary tokens.
