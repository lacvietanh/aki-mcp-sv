// Funnel state, read one way for everyone. `AllowFunnel` is keyed by the public port (443), never by the local
// port being proxied, so matching the gatekeeper port against that key silently never matches — the proxy
// target under `Web` is the only place the local port appears.
import { execFile } from 'node:child_process';

// A failed call keeps both streams: `tailscale funnel` prints its approval link on stdout and then waits for the approval, past any timeout.
const run = (args) =>
  new Promise((resolve) =>
    execFile('tailscale', args, { timeout: 8000, windowsHide: true }, (err, stdout, stderr) =>
      resolve({ ok: !err, missing: err?.code === 'ENOENT', out: err ? [stdout, stderr].filter(Boolean).join('\n') || err.message : stdout }),
    ),
  );

async function query(args) {
  const { ok, missing, out } = await run(args);
  if (!ok) return { missing, data: null };
  try {
    return { missing, data: JSON.parse(out) };
  } catch {
    return { missing, data: null };
  }
}

export async function funnelStatus(gatePort) {
  const { missing, data: status } = await query(['status', '--json']);
  if (!status) return { installed: !missing, running: false, host: null, funnel: false };

  const name = (status.Self?.DNSName || '').replace(/\.$/, '') || null;
  const running = status.BackendState === 'Running';
  const { data } = await query(['funnel', 'status', '--json']);
  // A Funnel started without `--bg` has a config of its own under `Foreground`, one per terminal session. A setting saved under a former name of the computer answers nobody.
  const served = [data, ...Object.values(data?.Foreground ?? {})].flatMap((config) =>
    Object.entries(config?.Web ?? {})
      .filter(
        ([target, cfg]) =>
          config.AllowFunnel?.[target] &&
          (!name || target.startsWith(`${name}:`)) &&
          Object.values(cfg.Handlers ?? {}).some((h) => h.Proxy?.endsWith(`:${gatePort}`)),
      )
      .map(([target]) => target.replace(/:443$/, '')),
  );
  // Funnel also answers on 8443 and 10000; there the port belongs to the address.
  const address = served.find((target) => !target.includes(':')) ?? served[0];
  return { installed: true, running, host: address ?? name, funnel: Boolean(address) };
}

// Tailscale can be installed while its command is not on the PATH of this process (https://tailscale.com/docs/reference/tailscale-cli).
const COMMAND_HIDDEN = {
  darwin: '. If the app is installed, turn on CLI integration in its Settings; the App Store version has no such setting, the one from that page has',
  win32: '. If it is installed, start AkiMCP from a new terminal: one opened before the install does not find the command',
};

// What the user still has to do before Funnel serves this port; null once it does.
export function funnelNextStep({ installed, running, host, funnel }, gatePort) {
  if (!installed) return `The "tailscale" command was not found. Install Tailscale from https://tailscale.com/download and sign in${COMMAND_HIDDEN[process.platform] ?? ''}`;
  if (!running || !host) return 'Tailscale is not running or not signed in. Run "tailscale up" in a terminal and do what it says';
  if (!funnel) return `Tailscale Funnel is not on for port ${gatePort}. Run "tailscale funnel --bg ${gatePort}" in a terminal and do what it says; the first time it gives a link to approve`;
  return null;
}

export const enableFunnel = (gatePort) => run(['funnel', '--bg', String(gatePort)]);

export const bringUp = () => run(['up']);
