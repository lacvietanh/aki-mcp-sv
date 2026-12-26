// Single-instance discipline: a second `akimcp` launch reuses the running instance's panel
// instead of racing it for the same ports and dying with a token 403 the user can't decode
// (docs/plan/done/2.0.0-improve.md follow-up). The lock file records enough for that second
// launch to find, verify, and — only if it's an older version — replace the running instance.
import { existsSync, readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { USER_DIR } from './userdata.js';
import { pidAlive } from './pid-alive.js';

const LOCK_PATH = path.join(USER_DIR, 'instance.json');

let activePanelPort = null;
export const getActivePanelPort = () => activePanelPort;
export const setActivePanelPort = (port) => {
  activePanelPort = port;
};

export function readLock() {
  if (!existsSync(LOCK_PATH)) return null;
  try {
    return JSON.parse(readFileSync(LOCK_PATH, 'utf8'));
  } catch {
    return null;
  }
}

// The file only says where to look: it outlives a crash or a power cut, and its pid may be another program by then. An instance runs when its panel takes the token it wrote and refuses another; a stranger on that port may answer every address.
export async function runningInstance(timeoutMs = 5000) {
  const lock = readLock();
  if (!lock?.panelPort || !lock.token) return null;
  const url = `http://127.0.0.1:${lock.panelPort}/?t=${lock.token}`;
  const opens = async (address) => {
    const res = await fetch(address, { signal: AbortSignal.timeout(timeoutMs) });
    await res.body?.cancel();
    return res.ok;
  };
  try {
    return (await opens(url)) && !(await opens(`${url}-not`)) ? { ...lock, url } : null;
  } catch {
    return null;
  }
}

// AIObox reads panelPort/token/origin from here (contract: docs/plan/done/IMPORTANT-akimcp-aiobox-contract.md); origin is the serving ingress, ingress.json only the panel's saved pick.
export function writeLock({ pid, panelPort, gatePort, token, version, origin = null, ingress = null, startedAt = new Date().toISOString() }) {
  writeFileSync(LOCK_PATH, JSON.stringify({ pid, panelPort, gatePort, token, version, origin, ingress, startedAt }), { mode: 0o600 });
}

// Of two launches at once, the one that loses the port must not erase the record of the one that won.
export function clearLock() {
  if (readLock()?.pid !== process.pid) return;
  try { unlinkSync(LOCK_PATH); } catch {}
}

// SIGTERM first so the old instance tears down its own children (cloudflared, Postman daemon) cleanly; SIGKILL only if it doesn't exit within the grace period.
export async function killAndWait(pid, graceMs = 3000) {
  try { process.kill(pid, 'SIGTERM'); } catch { return; }
  const start = Date.now();
  while (pidAlive(pid)) {
    if (Date.now() - start > graceMs) {
      try { process.kill(pid, 'SIGKILL'); } catch {}
      break;
    }
    await new Promise((r) => setTimeout(r, 100));
  }
}
