# First-Time User Onboarding & Ingress UX Plan (`@akinet/akimcp`)

> Paired research & 8-round `/akithink` decision record: [`docs/research/first-time-user-onboarding-ux.md`](../../research/first-time-user-onboarding-ux.md)
> Status: **Done 2026-12-26 — Phase 1 & Phase 2 released in 4.7.0; the walkthroughs of Phase 0 replaced by a trace of the first run through the code, its fixes in `[Unreleased]`** · Target repo: `aki-mcp-sv`

## Goal

Eliminate first-run psychological and technical friction for brand-new `@akinet/akimcp` users across Linux, macOS, and Windows — restoring Local-First resilience when `cloudflared` fails, aligning Panel Section 0's 3-path ingress mental model with `akimcp.top/install/`, and unifying the commercial `tab-aiobox` funnel cleanly onto AIObox's paid tunnel (`https://aiobox.app/tunnels/`; shipped in 4.7.0 as "Managed Stable Address", named "AIObox Tunnel" in `[Unreleased]`) while keeping standalone AkiMCP 100% complete and OS-agnostic.

## Architecture & Invariant Guardrails

- **Stable core:** Every core change stands on its own for standalone AkiMCP users; AIObox never drives a core change.
- **Reverse-frozen AIObox contract (`R-1`–`R-4`, `RA-1`):** `instance.json` preserves `pid` and original `startedAt` on any live `origin`/`ingress` update; `--no-browser`, `--port`, `SIGINT`/`SIGTERM`, and Panel token auth stay untouched.
- **Funnel boundary (`BR-9 F1`–`F7`):**
  - All AIObox funnel copy in `aki-mcp-sv` lives ONLY in `scripts/aiobox-guide.js` (`F1`).
  - Only the 4 existing funnel surfaces are used (`D7`, Section 8, Section 1 strip, `tab-aiobox` — `F2`).
  - Zero network calls from `aki-mcp-sv` to `aiobox.app` (`F5`).
  - **Never name specific OSes (`Mac|macOS|Windows|Linux`) in `scripts/aiobox-guide.js`** (`F6`, enforced by `test/rule-context.test.js:112`).
  - Standalone AkiMCP alone is always enough (`F7`).

## Resolved Decisions (Self-Decided via 8-Round `/akithink`)

- **Q1 (`F3`) — `tab-aiobox` (*Hosted domain*) funnel:** Retire the legacy Facebook Messenger `$1–$24` picker (and stale `EXPIRED AUG 13 2027` warning). Move copy to `AIOBOX_TUNNEL` in `scripts/aiobox-guide.js` linking to `https://aiobox.app/tunnels/?from=akimcp-panel-tunnel` — honestly framed as a **paid managed service billed in AIObox Energy** (no domain or Cloudflare CLI needed; no hardcoded prices in npm; the 4.7.0 wording that a request uses 0 Energy during beta review is dropped in `[Unreleased]`) + 1-line cue to upload received `cred.json` in the Cloudflare tab.
- **Q2 (`F1`) — `cloudflared` failure behavior:** Explicit `--tunnel <cred.json> --origin <url>` CLI stays fail-loud (`shutdown(1)`). Saved Panel pick (`~/.aki/mcpsv/ingress.json`) degrades loudly to **Local-only + amber Panel recovery banner** on boot failure or mid-session exit, updating `instance.json` to `origin: null, ingress: null` while strictly preserving `pid` and original `startedAt`. Add non-blocking `cloudflaredInstalled` check to `POST /api/ingress/cloudflared`.
- **Q3 (`F2`) — Cloudflare Token vs Credentials JSON:** Stay **Credentials JSON-only** (`cred.json` matches both `cloudflared tunnel create` and AIObox Managed Tunnel output) with inline 3-command guide + explicit *"Not a Zero Trust Dashboard token"* warning.
- **Q4 — Release split:** Ship Phase 1 in `4.6.1`/`4.7.0` (zero architecture risk), Phase 2 in `4.7.0` after Phase 0 clean-room walkthroughs confirm baseline TTFTC.

## Phase 0 — Fresh-Machine Verification (Before Code Implementation)

- [-] Run clean-room walkthroughs for 3 personas (Linux fresh + own Cloudflare domain, macOS/Win no-domain newcomer, Local IDE 60s user), recording measured time-to-first-tool-call (TTFTC) and exact stalls in `docs/research/first-time-user-onboarding-ux.md`. — Not run: the owner decided on 2026-12-25 that a deep reading of the code flow is enough for a computer that is not at hand. The three first runs were traced from install to first tool call instead; the stalls and what was done about each are in the research doc § Amendments. No TTFTC was measured.

## Phase 1 — High-ROI Clarity & Funnel Unification (Zero Architecture Risk)

- [x] `scripts/aiobox-guide.js` + `scripts/config-page.js` `tab-aiobox` (`F3`, `BR-9 F1/F2/F5/F6`):
  - Add `AIOBOX_TUNNEL` copy object in `scripts/aiobox-guide.js` (zero OS names, static link `https://aiobox.app/tunnels/?from=akimcp-panel-tunnel`, honest paid-Energy framing, zero hardcoded prices).
  - Replace the legacy Messenger `$1–$24` domain picker and `EXPIRED AUG 13 2027` option in `tab-aiobox` with the `AIOBOX_TUNNEL` card + return cue (*"Already have a `cred.json` from AIObox? Upload it in the Cloudflare Tunnel tab"*).
  - Remove dead Messenger domain-price JS handlers from `scripts/config-page.js`.
  - Implementation-PR handoff note: update `BR-9 F1/F2` line numbers in AIObox's `docs/arch/akimcp-boundary.md` in the same release window once code lands.
- [x] `scripts/config-page.js` Section 0 (`F2`, `F4`):
  - Align the 3 ingress tab labels & 1-line subtitles with `akimcp.top/install/`'s shared human mental model:
    1. **Tailscale Funnel** — *Try free right now · no domain needed*
    2. **Managed Stable Address (AIObox)** — *Zero setup · paid in AIObox Energy* (`tab-aiobox`)
    3. **Cloudflare Tunnel (Own domain)** — *Best DIY stability · free on Cloudflare* (`tab-owned`)
  - Inside `tab-owned`, add an inline collapsible 3-command Cloudflare guide (`cloudflared tunnel login` → `create` → `route dns`) + explicit callout: *"Upload the Credentials JSON created by `cloudflared tunnel create` — not a Cloudflare Zero Trust Dashboard token."*
- [x] `scripts/config-page.js` Section 1 (`F6`): add a compact 1-line *"Verify it works (30s)"* test prompt under Local and Web connector tabs.
- [x] `README.md` (`F4`, `F5`): structure Quickstart into **60-second Local IDE** first, then **Web / Mobile AI (3 public-address paths matching Panel & `akimcp.top/install/`)**, including the 3-command Cloudflare setup and the Node.js version needed.

## Phase 2 — Local-First Resilience & First-Run Ergonomics

- [x] `scripts/start.js` (`F1`, Q2):
  - Keep explicit `--tunnel` CLI flag fail-loud (`shutdown(1)` with OS-agnostic `cloudflared` download link).
  - On saved `ingress.json` `cloudflared` startup failure (`ENOENT` / bad cred / immediate exit) or mid-session exit: keep local gatekeeper (`127.0.0.1:<gatePort>`) and Web Panel alive, log clear terminal warning, and update `instance.json` to `origin: null, ingress: null` while **strictly preserving `pid` and original `startedAt`** (`R-4`/`RA-1`).
  - Expose live `ingressError` (`{ code, message, savedOrigin }`) to `startPanel()` and `GET /api/state`.
- [x] `scripts/panel.js` & `scripts/config-page.js` (`F1`):
  - In `POST /api/ingress/cloudflared`, run a non-blocking `cloudflared --version` / PATH check and return `cloudflaredInstalled: boolean` so the Panel warns immediately if `cloudflared` isn't installed yet before restart.
  - Render an amber Section 0 recovery banner whenever `ingressError` is active, showing exact reason + 1-click **"Clear saved tunnel (stay Local-only)"** button calling `POST /api/ingress/clear`.
- [x] `scripts/start.js` (`F5`): add a one-line boot summary at the end of startup, `[start] Ready · …` (Local URL, Web URL or "Local-only", Panel URL — especially clear when `openBrowser` fails on headless/SSH Linux).

## Verification (When Executing)

- [x] Automated tests (`npm test`: 294/294 pass, including `test/ingress-resilience.test.js` & `test/rule-context.test.js`):
  - `test/rule-context.test.js` & `test/surface-no-aiobox.test.js` pass (`BR-9 F1`–`F7`, specifically `F6` no OS names in `aiobox-guide.js` and `F5` zero network calls).
  - New unit tests for Q2: (a) explicit `--tunnel` with missing `cloudflared` still exits non-zero; (b) saved `ingress.json` with missing `cloudflared` stays alive on `127.0.0.1`, sets `origin: null, ingress: null` in `instance.json`, preserves `pid` + original `startedAt`, and surfaces `ingressError` in `GET /api/state`.
  - Unit test for `POST /api/ingress/cloudflared` returning `cloudflaredInstalled` flag without blocking save.
- [-] Fresh-profile manual check on Linux (desktop + `--no-browser` headless), macOS, and Windows. — Not done by hand, for the reason given in Phase 0. Run instead, each with a home folder of its own: the start beside a stand-in `tailscale` in three states (`test/ingress-resilience.test.js`), and `akimcp --version` on Node.js 20.19.0, 22.12.0 and 22.14.0.

## Reopen Triggers (Behavioral Signals — `docs.B1`, `ux.C4`)

- Reopen Q3 (Cloudflare Dashboard Token mode) if user reports show >30% drop-off at `cloudflared tunnel create` even after Phase 1 inline guidance ships.
- Reopen auto-restart/backoff for `cloudflared` only if field reports show routine OS sleep/wake exits requiring manual restarts.
- Reopen Q1 only if owner wants a separate custom-domain concierge alongside `aiobox.app/tunnels/`.
