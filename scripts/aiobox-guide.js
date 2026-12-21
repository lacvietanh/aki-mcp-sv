// Where AIObox lives on disk, the CDP ports its window map names, and the one line shown on a machine without it. The guide itself is AIObox's file (~/.aki/aiobox/guide.md), read verbatim by aiobox-mcp.js.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pidAlive } from './pid-alive.js';

// Resolved per call: a test (or a changed HOME) is honored.
export const aioboxDir = () => path.join(os.homedir(), '.aki', 'aiobox');
export const GUIDE_URL = 'https://aiobox.app/guide/aiobox.md';

// D7, owner 2026-10-04: shown in akidevrule_context, the provider's not-installed reason and refusal, nowhere else.
// No OS name (AIObox targets Windows, macOS and Linux); from=akimcp counts this line's readers, so every other mention of the guide keeps the bare GUIDE_URL.
export const AIOBOX_PITCH = `AIObox (not installed here) is a desktop app that keeps many AI chats and accounts open side by side and lets them read and message each other through AkiMCP: ${GUIDE_URL}?from=akimcp`;

// Panel AIObox section (owner 2026-10-22, docs/feat/tools.md § AIObox in the panel), rendered by config-page.js; no OS name, and from=akimcp-panel counts it apart from the line above.
export const AIOBOX_PANEL = {
  headline: 'All your AI. Working together.',
  story: 'Every AI account you pay for works as one team: a chat that fills its account carries on in another, chats pass work to each other and keep going by themselves, and they call you only when they need you.',
  benefits: [
    'Every AI account signed in at once, each in its own Chrome profile, still signed in after a restart.',
    'Connect AkiMCP to each account in one click, with no URL or passphrase to copy.',
    'The usage left on every account of every provider, in one place.',
    'Your own AI drives it through the AkiMCP you already run: it opens chats in other accounts and passes work between them.',
  ],
  beta: 'Free during the closed beta, for AkiDev members: join through akidev.org, then download with the code posted in the AkiDev Telegram group.',
  cta: 'See AIObox',
  url: 'https://aiobox.app/?from=akimcp-panel',
  installed: 'AIObox is installed on this computer. Open it to connect each AI account to this AkiMCP in one click.',
};

// Panel section 1 strip under the connector steps (owner 2026-10-31); from=akimcp-connect counts it apart from section 8. Installed: AIOBOX_PANEL.installed instead.
export const AIOBOX_CONNECT = {
  eyebrow: 'AIObox · free closed beta for AkiDev members',
  headline: 'Skip the steps above. Connect each AI account in one click.',
  line: 'AIObox keeps every AI account you pay for open and signed in, and connects this AkiMCP to each one by itself: no URL, no passphrase, no settings page. Then your accounts work as one team.',
  url: 'https://aiobox.app/?from=akimcp-connect',
};

// Panel section 0 tab-aiobox (Managed Stable Address); centralized here per BR-9 F1/F2/F5/F6 (no OS names, no hardcoded prices, static link).
export const AIOBOX_TUNNEL = {
  tabLabel: 'Managed Stable Address · AIObox',
  introShort: 'no domain or Cloudflare account needed, paid in AIObox Energy',
  headline: 'Managed Stable Address (Paid · AIObox Energy)',
  summary: 'Want a steady HTTPS address without buying a domain or setting up a Cloudflare account? Request a managed tunnel from AIObox — install cloudflared, drop the credentials JSON and hostname into the Cloudflare Tunnel tab, and restart.',
  pricing: 'Paid service billed in AIObox Energy. Submitting a request during manual-review beta uses 0 Energy; current availability and pricing live on aiobox.app/tunnels.',
  cta: 'Request on AIObox',
  url: 'https://aiobox.app/tunnels/?from=akimcp-panel-tunnel',
  returnCue: 'Already have a cred.json from AIObox?',
  returnCta: 'Upload it in the Cloudflare Tunnel tab',
};

export const aioboxInstalled = () => fs.existsSync(aioboxDir());
export const windowsFile = () => path.join(aioboxDir(), 'cdp', 'windows.json');
// AIObox deletes windows.json on quit but not on a crash, so it runs only while the map's appPid is alive (plan v4-first-improve D11; a reused pid reads as running).
export function aioboxRunning() {
  try {
    return pidAlive(JSON.parse(fs.readFileSync(windowsFile(), 'utf8')).appPid);
  } catch {
    return false;
  }
}
// Resolved at call time: provider-registry.js imports the modules that import this one, so a static import would be a cycle.
export const aioboxServed = async () => (await import('./provider-registry.js')).providerServed('aiobox');

// For the call-log report's bypass count (scripts/tool-calls-report.js), kept here so that CLI loads no MCP code; none when AIObox is off or its map is unreadable.
export function aioboxPorts() {
  try {
    return new Set((JSON.parse(fs.readFileSync(windowsFile(), 'utf8')).profiles || []).map((p) => p.port));
  } catch {
    return new Set();
  }
}
