# First-time user onboarding & ingress UX audit (`@akinet/akimcp` `4.6.0`)

Status: amended 2026-12-26

## 1. Start time

2026-12-21 (revised same day after owner Q1 business correction and 8-round `/akithink` deep self-run on Q1–Q3).

## 2. Initial purpose

Audit `@akinet/akimcp` (`4.6.0`) from the perspective of a brand-new user on a fresh machine (Linux, macOS, Windows) who wants to install AkiMCP, connect a first AI (local IDE or web AI), and understand how AkiMCP connects into the AIObox ecosystem (`aiobox.app` desktop + paid managed tunnel `aiobox.app/tunnels/`) without hitting psychological or technical dead-ends.

## 3. Strategy

- Static source audit of `README.md`, `bin/akimcp.js`, `scripts/start.js`, `scripts/cli-flags.js`, `scripts/config-page.js`, `scripts/panel.js`, `scripts/userdata.js`, `scripts/open-browser.js`, `scripts/aiobox-guide.js`.
- Cross-check against historical architecture & boundary contracts:
  - `docs/plan/done/local-first-mcp-architecture.md` (§ 1.2 & § 3.1 Lượt 6 — ingress is an optional satellite reverse proxy, never a boot blocker)
  - `docs/plan/done/cloudflare-tunnel-ingress.md` & `docs/plan/done/standalone-newbie-ux-followups.md`
  - `docs/plan/done/IMPORTANT-akimcp-aiobox-contract.md` (reverse-frozen runtime contract `R-1`–`R-4`, `RA-1`)
  - AIObox ecosystem boundary & monetization SSoT (`BR-9 F1`–`F7`; `aiobox.app/tunnels/` is a **paid second Energy income stream**, separate from AIObox desktop time charge — only *submitting a request* during manual-review beta uses 0 Energy; Energy price not set yet by owner).
- Evaluation frameworks: `METHOD-ux-psych.md` (`ux.B3` friction ledger, `ux.A1`/`A2`/`B1`/`B2`), `METHOD-proportionality.md` (`proportion.A1`–`A4`), `RULE-biz.md` (`biz.A1`/`B1`/`C3`), `METHOD-deep-think.md` (`think.A2`, 8-round deep self-run with anti-Goodhart guard).

## 4. Checklist

- [x] Audit CLI boot, flags, browser auto-open, and `cloudflared` error handling (`bin/akimcp.js`, `scripts/start.js`, `scripts/open-browser.js`).
- [x] Audit Web Panel Section 0 (ingress tabs) and Section 1 (connectors & funnel strip) (`scripts/config-page.js`, `scripts/panel.js`, `scripts/aiobox-guide.js`).
- [x] Audit `README.md` Quickstart vs Web Panel vs `akimcp.top/install/` alignment.
- [x] Verify historical `local-first-mcp-architecture.md` doctrine and `R-1`–`R-4` / `BR-9 F1`–`F7` contracts.
- [x] Run 8-round `/akithink` deep analysis to self-decide Q1 (`tab-aiobox` paid funnel), Q2 (`cloudflared` failure resilience), and Q3/Q4 (JSON-only default & release split).
- Not run: Phase 0 clean-room fresh-machine walkthroughs (Linux + Cloudflare, macOS/Win no-domain, Local IDE) to measure real TTFTC before implementation; its box is in `docs/plan/done/first-time-user-onboarding-ux.md` § Phase 0.

## 5. Result

### 5.1 Friction Ledger (`ux.B3`, Severity-Ranked)

| ID | Severity | Surface | Observed Friction (User View) | Root Cause in `4.6.0` |
|---|---|---|---|---|
| **F1** | **Blocker** | `scripts/start.js:147-169` | Saving a Cloudflare Tunnel in Panel Section 0 then restarting without `cloudflared` on `PATH` (or with a revoked/broken cred or offline network) triggers `shutdown(1)` — killing local MCP (`127.0.0.1:9999`) **and** the Web Panel. User is locked out of the exact UI needed to clear or fix the tunnel ("self-bricking") and must manually delete `~/.aki/mcpsv/ingress.json`. | Contradicts `local-first-mcp-architecture.md` § 1.2 (which decided ingress is an optional satellite, never a boot blocker). Also `POST /api/ingress/cloudflared` (`panel.js:583`) never checks if `cloudflared` is installed before telling the user to restart. |
| **F2** | **Severe** | `scripts/config-page.js:283-293` | Panel recommends Cloudflare Tunnel but gives zero inline commands to create `cred.json` (only links out to GitHub README). Newcomers routinely grab a Cloudflare Zero Trust **Dashboard Token** instead of a `cloudflared tunnel create` **Credentials JSON** (`TunnelID`), then hit a confusing validation error. | Copy assumes prior `cloudflared` CLI familiarity; never distinguishes Credentials JSON (`cloudflared tunnel create`) from Dashboard Token. |
| **F3** | **Severe** | `scripts/config-page.js:295-310` | `tab-aiobox` (*Hosted domain*) still ships a legacy Facebook Messenger `$1–$24` picker listing `akitao.com`, `akinet.me`, `aiobox.app`, `akimcp.top`, and `akimcp.cfd (EXPIRED AUG 13 2027)`. Fragments the commercial funnel, leaks internal domain inventory, hardcodes stale USD prices in npm, alienates non-Facebook/global users, and contradicts AIObox's Energy-based Stable Address intake at `https://aiobox.app/tunnels/`. | Pre-AIObox manual Messenger UI never migrated to `aiobox.app/tunnels/` or centralized in `scripts/aiobox-guide.js` (`BR-9 F1`). |
| **F4** | **Severe** | `scripts/config-page.js` vs `akimcp.top/install/` | Cross-surface framing conflict: Panel Section 0 pushes Cloudflare Tunnel as *"recommended"*, while `akimcp.top/install/` teaches only Tailscale Funnel and never documents the 3-command Cloudflare setup or AIObox Managed Stable Address. | Web docs and Panel evolved separately without a shared 3-path human mental model (Try free: Tailscale · Zero-setup steady: Paid AIObox Managed · DIY steady: Own Cloudflare). |
| **F5** | **Material** | `bin/akimcp.js`, `scripts/start.js:184-208`, `README.md` | First-time Linux/SSH/WSL users get a dense wall of terminal logs (OAuth Client ID/Secret/Passphrase + update bars + browser-open error on headless Linux) with no single plain-English "Next step" banner. Local IDE users (who need 0 tunnel) aren't triaged apart from Web AI users in the first 5 seconds. | Boot output was appended feature-by-feature without first-5-second hierarchy (`ux.A1`). |
| **F6** | **Material** | `scripts/config-page.js:315-336` | No 30-second "Verify it works" prompt/check after connecting a first AI; users don't know whether their connection succeeded until they invent a test prompt. | Connector tabs end at copy-config without a smoke-test prompt. |
| **F7** | **Minor / Guardrail** | `scripts/aiobox-guide.js` | `BR-9 F6` (`test/rule-context.test.js:112`) **forbids naming specific OSes** (`Mac|macOS|Windows|Linux`) in `aki-mcp-sv`'s AIObox pitch until public downloads exist. Funnel copy in `aki-mcp-sv` MUST stay OS-agnostic (`"a desktop app"`), while honest per-OS beta availability belongs strictly on `akimcp.top` web pages. | Guardrail locked here so implementation never breaks `test/rule-context.test.js:112`. |

### 5.2 Deep-Think 8-Round Trace (`METHOD-deep-think.md` § A2, Fixed `k = 8`)

All 8 rounds ran across genuinely distinct analytical lenses (1: Business/Goal hierarchy · 2: First-principles user mental model · 3: Adversarial pre-mortem & `proportion.A1`–`A4` · 4: Historical precedent & frozen contracts `R-1`–`R-4`/`BR-9` · 5: Commercial funnel psychology & trust · 6: Cross-OS reality Linux/Win/Mac · 7: Solo-owner ops/maintenance burden · 8: Synthesis & falsifiable reopen triggers).

#### Decision Q1 — `tab-aiobox` (*Hosted domain*) & Paid AIObox Managed Tunnel Funnel

1. **R1 (Biz hierarchy, `biz.A1`/`B1`):** AkiMCP is free MIT OSS whose commercial mission in the ecosystem is feeding revenue into AIObox's two Energy streams: AIObox Desktop (time charge) and **AIObox Managed Stable Address (`aiobox.app/tunnels/`, paid in Energy — separate income stream)**. Leaving a legacy Messenger `$1–$24` picker in `tab-aiobox` breaks the commercial funnel.
2. **R2 (Human/buyer psychology, `ux.B2`/`biz.C3`):** Calling `aiobox.app/tunnels/` "free" just because *submitting a request* costs 0 Energy is a bait-and-switch that destroys trust when billing activates. Honest commercial framing (**Paid managed service · AIObox Energy · request costs 0 Energy during beta review**) builds trust and pre-qualifies real buyers who prefer paying over buying a domain and running Cloudflare CLI.
3. **R3 (Adversarial pre-mortem & `proportion.A1`–`A4`):** *Attack:* Linking from Panel/web could flood the solo owner's manual Phase 2 approval queue. *Sizing:* Reach is public/local; motive flips cleanly when labeled **Paid (AIObox Energy)** right next to the two **Free** self-managed options (Tailscale Funnel, Own Cloudflare) — freeloaders self-select into free paths while genuine willingness-to-pay users submit requests, directly feeding demand telemetry. Blast radius is zero because Phase 2 is human-gated.
4. **R4 (Contracts `BR-9 F1`–`F7`):** `tab-aiobox` (`config-page.js:295`) is ALREADY an allowed `BR-9 F2` funnel surface (no new surface invented). To comply with `BR-9 F1`/`F5`/`F6`: move all `tab-aiobox` copy into a new `AIOBOX_TUNNEL` export in `scripts/aiobox-guide.js`, use a static link only (`https://aiobox.app/tunnels/?from=akimcp-panel-tunnel`, zero network calls), and name zero OSes. Record a PR-time checklist item to sync `BR-9 F1/F2` line numbers in AIObox's boundary doc when code is implemented (zero AIObox touch during docs-only phase).
5. **R5 (End-to-end UX loop):** AIObox Phase 1/2 returns a standard Cloudflare `cred.json` (`AccountTag`, `TunnelSecret`, `TunnelID`, `Endpoint`). End `tab-aiobox` with one explicit return cue: *"Already received your `cred.json` from AIObox? Upload it in the Cloudflare Tunnel tab."* — closing the loop with zero duplicate forms.
6. **R6 (Global/Cross-OS reality):** Facebook Messenger alienates global/non-Facebook devs; hardcoded USD `$1–$24` prices in npm packages drift forever against server-side Energy pricing; `akimcp.cfd EXPIRED AUG 13 2027` destroys credibility. Retiring the picker removes all three defects at once.
7. **R7 (Solo-owner ops):** One intake surface (`aiobox.app/tunnels/`) means the owner can set final Energy price (R2), change zones, or flip Phase 2 → Phase 3 automated billing server-side with **zero `aki-mcp-sv` npm releases**.
8. **R8 (Verdict & reopen trigger):** **DECIDED — Replace legacy Messenger `$1–$24` picker in `tab-aiobox` with a clean `AIOBOX_TUNNEL` card (in `scripts/aiobox-guide.js`) linking to `https://aiobox.app/tunnels/?from=akimcp-panel-tunnel`, framed honestly as a paid AIObox Energy managed tunnel (0 Energy to submit a request during manual-review beta; no hardcoded price in npm) + return cue to upload received `cred.json`.** *Reopen if* owner explicitly wants a separate VIP custom-domain Messenger concierge alongside `aiobox.app/tunnels/`.

#### Decision Q2 — `cloudflared` Failure Handling on Saved `ingress.json` vs Explicit `--tunnel` CLI

1. **R1 (User outcome, `ux.B1`):** Killing local MCP + Web Panel via `shutdown(1)` when a saved `ingress.json` fails to launch `cloudflared` locks the user out of the exact UI they need to fix or clear the tunnel, and breaks local IDEs offline.
2. **R2 (First principles — explicit intent vs persisted state):** Explicit CLI `--tunnel <cred.json> --origin <url>` expresses immediate operator/script intent → **fail-loud `shutdown(1)`** is right (never hide broken automation). Persisted Panel pick (`ingress.json`) on normal `akimcp` / `npm start` / AIObox launch treats ingress as an optional attachment → **degrade loudly to Local-only + Panel recovery banner**.
3. **R3 (Adversarial pre-mortem & `proportion.A1`–`A4`):** *Attack:* Silent degradation could mislead users into thinking their public URL is live. *Mitigation:* Never degrade silently — set `origin = null, ingress = null` on gatekeeper and `instance.json`, log an explicit terminal warning, and show an amber Section 0 recovery banner in Panel with exact error + 1-click *"Clear saved tunnel (stay Local-only)"* (`POST /api/ingress/clear`). *Sizing:* Degraded mode reduces reach to `127.0.0.1` loopback (lower blast radius, zero secret exposure).
4. **R4 (Historical precedent & frozen AIObox contract `R-1`–`R-4`, `RA-1`):**
   - `docs/plan/done/local-first-mcp-architecture.md` (§ 1.2 & § 3.1 Lượt 6) ALREADY decided in `2.1.0`: *"Ingress là vệ tinh tùy chọn... Nếu `cloudflared` chết hoặc rớt mạng, tiến trình chính của `akimcp` vẫn chạy bình thường."* Current `start.js:161-167` is a residual regression.
   - Frozen AIObox contract (`R-1`–`R-4`, `RA-1`): AIObox spawns `akimcp --no-browser --port 9999` (no `--tunnel`), reads `instance.json` (`{ pid, panelPort, gatePort, token, origin, ingress, startedAt }`) for live state, and calls `POST /api/ingress/clear`. Setting `origin: null, ingress: null` in `instance.json` while **strictly preserving `pid` and original `startedAt`** keeps `R-1`–`R-4` and `RA-1` 100% intact (zero AIObox change needed) AND prevents AIObox from crashing out when a user's tunnel fails.
5. **R5 (Commercial funnel impact):** A newcomer who receives an AIObox Managed Tunnel `cred.json` and uploads it before installing `cloudflared` must see *"Local MCP is running — install `cloudflared` (1 command) to activate your public address"*, never a dead Node crash.
6. **R6 (Cross-OS reality):** `cloudflared` is never bundled with npm across Linux/macOS/Windows, making `ENOENT` the #1 failure mode. Adding a non-blocking `cloudflaredInstalled` check to `POST /api/ingress/cloudflared` catches missing binaries **at save time** before the user even restarts.
7. **R7 (Solo-owner ops):** Small, contained change (~25 lines in `start.js` + banner in `config-page.js` + non-blocking PATH check in `panel.js` + unit tests). Deliberately **no auto-restart supervisor loop** (`cloudflared` already reconnects transient drops; only fatal auth/config/binary failures exit).
8. **R8 (Verdict & reopen trigger):** **DECIDED — Keep explicit `--tunnel` CLI fail-loud (`shutdown(1)`); make saved `ingress.json` boot or mid-session `cloudflared` exit degrade loudly to Local-only + amber Panel recovery banner (`origin: null, ingress: null` in `instance.json`, strictly preserving `pid` + original `startedAt`), plus non-blocking `cloudflared` check on `POST /api/ingress/cloudflared`.** *Reopen auto-restart backoff only if* field reports show `cloudflared` exiting on routine OS sleep/wake.

#### Decision Q3 & Q4 — Cloudflare Credentials JSON-Only Default & Release Split

- **Q3 (Credentials JSON vs Dashboard Token):** **DECIDED — Stay Credentials JSON-only** in Phase 1/2. AIObox Managed Tunnel (`aiobox.app/tunnels/`) already delivers Credentials JSON `cred.json` directly, and `cred.json` keeps port binding pinned cleanly to `gatePort` without Dashboard port-mismatch traps. Fix the real confusion with an inline 3-command guide + explicit *"Use Credentials JSON from `cloudflared tunnel create`, not a Zero Trust Dashboard token"* note. *Reopen if* Phase 0 walkthroughs show >30% drop-off at `cloudflared tunnel create`.
- **Q4 (Release split):** **DECIDED — Phase 1 (clarity, `tab-aiobox` unification, inline Cloudflare guide, 30s verify cue) ships first as `4.6.1`/`4.7.0`; Phase 2 (Local-only degraded boot, save-time `cloudflared` check, headless banner) ships in `4.7.0` after Phase 0 walkthroughs confirm baseline TTFTC.**

### 5.3 Verification & Corroborating Links

- Code audited in `aki-mcp-sv` `4.6.0`: `bin/akimcp.js`, `scripts/start.js:100-222`, `scripts/cli-flags.js`, `scripts/config-page.js:265-335`, `scripts/panel.js:358-388,582-595`, `scripts/aiobox-guide.js`, `README.md`.
- Historical & contract docs checked: `docs/plan/done/local-first-mcp-architecture.md`, `docs/plan/done/cloudflare-tunnel-ingress.md`, `docs/plan/done/standalone-newbie-ux-followups.md`, `docs/plan/done/IMPORTANT-akimcp-aiobox-contract.md`, AIObox `positioning.md`, `tunnel-self-registration.md`, `akimcp-boundary.md` (`BR-9 F1`–`F7`, `R-1`–`R-4`).
- Clean-room fresh-machine walkthroughs remain unverified (`Phase 0`) until executed on fresh Linux/macOS/Windows environments.

## 6. Decision

- **Action:** All strategic questions (Q1–Q4) are resolved via 8-round `/akithink` and sequenced into [`docs/plan/done/first-time-user-onboarding-ux.md`](../plan/done/first-time-user-onboarding-ux.md) (Phase 0 walkthroughs → Phase 1 high-ROI clarity & funnel unification → Phase 2 Local-only resilience & first-run ergonomics). Zero `aiobox` repo files or runtime contracts are touched by this docs phase; implementation PR for Phase 1 `tab-aiobox` carries a single line-number sync note for `BR-9 F1/F2`.
- **Cross-references:**
  - Execution plan: [`docs/plan/done/first-time-user-onboarding-ux.md`](../plan/done/first-time-user-onboarding-ux.md)
  - Companion web research & plan: `akimcp.top` `docs/research/newcomer-onboarding-and-aiobox-funnel.md` & `docs/plan/newcomer-onboarding-and-aiobox-funnel.md`

## Amendments

- 2026-12-26 · § 4, § 5.3: the fresh-machine walkthroughs are replaced by a trace of the first run, from install to first tool call, through the code of 4.7.0, Tailscale's source and documents, and Node.js's documents. No time-to-first-tool-call was measured, and nobody ran it on a fresh macOS or Windows computer. What the trace found:

| Where a newcomer stops in 4.7.0 | What was done |
|---|---|
| The tailnet has not allowed Funnel yet: AkiMCP announces `https://<host>` as live although nothing answers there, and the approval link is lost, because Tailscale prints it on stdout and waits while only stderr was kept | Fixed: the state read again after switching Funnel on decides, and both streams are shown |
| Tailscale is stopped or signed out: AkiMCP says it is not installed | Fixed: only a missing command counts as not installed; terminal and panel name the next step from one place. The panel gives no step where the next start would not take Funnel (dev mode, `--tunnel`, `PUBLIC_ORIGIN`, a saved tunnel) |
| Tailscale is installed, but its command is not on the PATH (macOS app, or a terminal opened before the install on Windows) | Fixed: the message says so per system. Rejected: starting the app's own binary by its path, because an isolated test would then reach the real Tailscale of the computer |
| Funnel serves AkiMCP on public port 8443 or 10000: the address is announced without the port | Fixed: the address comes from the Funnel setting itself, and the Re-sync command keeps that port |
| The computer was renamed: the Funnel setting saved under the former name counts as on, so Funnel is never switched on for the present name | Fixed: only a setting of the present name counts |
| Funnel on port 443 serves another program: AkiMCP takes the port over | No change, because a start that switches Funnel on by itself is the documented design and also repairs a setting left by an older port. README says so and names the way to keep both |
| Node.js older than 22.13.0: a stack trace about `node:sqlite` | Fixed: one sentence that says so and where to get the LTS version; `engines` in `package.json` holds the exact versions |
| The panel of a remote computer cannot be opened | Fixed: the `ssh -L` command is printed, and in the README |
| The port is taken; "restart" without how; `PUBLIC_ORIGIN` in a form Windows does not know; a button "Pull & restart" that does not restart | Fixed: texts |
| `npm install -g` refused (`EACCES`, PowerShell's script policy, PATH) | README § If the first run stops |
| Funnel is switched on before AkiMCP holds its port | No action: Funnel is a state Tailscale keeps after AkiMCP ends anyway |
| An app entry made from an `npx` run points into npm's cache, which npm may clear | No action: an assumption nobody has reported |
