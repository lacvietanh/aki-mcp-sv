// Preloaded by `npm test` (node --test --import) and imported first by every test file, so a bare `node test/<name>.test.js` is isolated the same way: every test process, and every child it spawns, gets its own HOME, data dir and temp dir, removed on exit even when the test fails or calls process.exit, and drops inherited AKI_*/AKIMCP_*/MCP_*/GIT_* overrides, the server's run-mode variables (GATEKEEPER_PORT, PANEL_PORT, PUBLIC_ORIGIN, NODE_ENV) and CLAUDE_CONFIG_DIR (a shell started by a running AkiMCP carries AKI_MCP_DATA_DIR=<the real data dir>) — so no test reads or writes the owner's real ~/.aki, ~/.claude, ~/.gitconfig or /tmp, or reaches the internet. A test builds every path it writes or deletes from tempRoot, home, dataDir or its own mkdtemp, never from os.homedir() or an environment variable. Under `npm test` a test file whose first import is not this one is refused, so a new file cannot forget it (docs/plan/done/test-bare-run-isolation.md).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const tempRoot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'akimcp-test-')));
export const home = path.join(tempRoot, 'home');
export const dataDir = path.join(home, '.aki', 'mcpsv');
fs.mkdirSync(home);
for (const key of Object.keys(process.env)) if (/^(AKI_|AKIMCP_|MCP_|GIT_|GATEKEEPER_PORT$|PANEL_PORT$|PUBLIC_ORIGIN$|NODE_ENV$|CLAUDE_CONFIG_DIR$|POSTMAN_ACCESS_TOKEN$)/.test(key)) delete process.env[key];
delete process.env.XDG_CONFIG_HOME;
Object.assign(process.env, { AKI_MCP_DATA_DIR: dataDir, GIT_CONFIG_GLOBAL: path.join(home, '.gitconfig'), GIT_CONFIG_NOSYSTEM: '1', GIT_ALLOW_PROTOCOL: 'file', HOME: home, USERPROFILE: home, APPDATA: path.join(home, 'AppData', 'Roaming'), LOCALAPPDATA: path.join(home, 'AppData', 'Local'), TMPDIR: tempRoot, TMP: tempRoot, TEMP: tempRoot });
// A child that is not Node never loads the block below; a proxy on a closed loopback port fails its outbound HTTP.
for (const name of ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY']) process.env[name] = process.env[name.toLowerCase()] = 'http://127.0.0.1:9';
process.env.NO_PROXY = process.env.no_proxy = 'localhost,127.0.0.1,::1';
if (os.homedir() !== home || os.tmpdir() !== tempRoot) throw new Error(`test isolation did not take: home ${os.homedir()}, temp ${os.tmpdir()}`);
process.on('exit', () => fs.rmSync(tempRoot, { recursive: true, force: true }));
for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143]]) process.on(signal, () => process.exit(code));

// Serialized into the module below, so it may use only its parameters.
function refuseOutsideLoopback(dns, net, syncBuiltinESMExports) {
  const loopback = (host) => /^(?:(?:[\w-]+\.)*localhost|127\.\d+\.\d+\.\d+|::1|::ffff:127\.\d+\.\d+\.\d+|::ffff:7f[\da-f]{2}:[\da-f]{1,4})\.?$/i.test(host);
  const refusal = (host) => Object.assign(new Error(`no internet in tests: ${host}`), { code: 'ENOTFOUND' });
  const promised = [dns.promises, dns.promises.Resolver.prototype];
  for (const owner of [dns, dns.Resolver.prototype, ...promised]) {
    for (const name of Object.getOwnPropertyNames(owner).filter((key) => /^(lookup|resolve|reverse)/.test(key))) {
      const real = owner[name];
      owner[name] = function (host, ...rest) {
        if (loopback(host)) return real.call(this, host, ...rest);
        if (promised.includes(owner)) return Promise.reject(refusal(host));
        process.nextTick(rest.at(-1), refusal(host));
      };
    }
  }
  // net.connect, http and tls all end here; a pipe or unix-socket path has no host.
  const connect = net.Socket.prototype.connect;
  net.Socket.prototype.connect = function (...args) {
    const [first, second] = Array.isArray(args[0]) ? args[0] : args;
    const options = first !== null && typeof first === 'object' ? first : null;
    const pipe = options ? Boolean(options.path) : typeof first === 'string' && !(Number(first) >= 0);
    const host = options ? options.host : second;
    if (pipe || typeof host !== 'string' || !host || loopback(host)) return connect.apply(this, args);
    this.connecting = true;
    process.nextTick(() => this.destroy(refusal(host)));
    return this;
  };
  syncBuiltinESMExports();
}

const BLOCK = `import dns from 'node:dns';
import net from 'node:net';
import { syncBuiltinESMExports } from 'node:module';
(${refuseOutsideLoopback})(dns, net, syncBuiltinESMExports);`;
const loopbackOnly = `data:text/javascript,${encodeURIComponent(BLOCK)}`;
await import(loopbackOnly);
process.env.NODE_OPTIONS = `${process.env.NODE_OPTIONS ?? ''} --import ${loopbackOnly}`.trim();

const entry = process.argv[1] ?? '';
if (/\.test\.c?js$/.test(entry) && fs.existsSync(entry)) {
  const firstImport = fs.readFileSync(entry, 'utf8').split('\n').find((line) => /^\s*import\b|\brequire\(/.test(line)) ?? '';
  if (!firstImport.includes('setup.js')) throw new Error(`${entry}: its first import must be test/setup.js, so running it alone is isolated too`);
}
