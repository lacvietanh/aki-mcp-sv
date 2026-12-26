#!/usr/bin/env node
// Loopback-only, never behind the Funnel: it writes config and runs commands. Token-gated so no other browser page can POST to it.
import http from 'node:http';
import { execFile, execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, renameSync, mkdirSync, existsSync, unlinkSync, realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { renderPanel, localMcpUrl, httpBearerEntry, stdioEntry, claudeCodeLines, CODEX_TABLE, codexBlock } from './config-page.js';
import { runTempTokenOp } from './temp-token-proxy.js';
import { IDENTITY, IDENTITY_PROBLEM, quoteValue, appliedKeys } from './mcp-name.js';
import { RESTART, previewReply, saveIdentity, resetIdentity } from './identity-panel.js';
import { getOrIssueAccessToken, rotateAccessToken, rotatePassphrase, loadOrCreatePassphrase, listClients, removeClient } from './oauth.js';
import { readUserCallbacks, addUserCallback, removeUserCallback, listRefused } from './oauth-callbacks.js';
import { logSecurity, readSecurityLog } from './security-log.js';
import { LOG_DEFAULTS, loadLogSettings, normalizeLogSettings } from './tool-call-log.js';
import { listCallers } from './callers.js';
import { loadAllowlistState, loadAllowlistDirs, readSettings, writeSettings, PRESETS, PRESET_NAMES, PRESET_META, isFlagRule, normalizeFlagRule, resolvePresetName, toStored } from './allowlist.js';
import { GUARD_RULES, loadGuardSettings, saveGuardSettings } from './command-guard.js';
import { getRoots, containedIn } from './roots.js';
import { funnelStatus, funnelNextStep } from './tailscale.js';
import { SETTINGS_PATH, USER_DIR, INGRESS_CONFIG_PATH, CLOUDFLARED_CRED_PATH, readIngressConfig, gatePort } from './userdata.js';
import { getActivePanelPort, setActivePanelPort } from './instance-lock.js';

export { getActivePanelPort };
import { readBody, json, serveStatic, serveFontAwesome } from './http.js';
import { failures, readLimits, validateLimits, LIMIT_DEFAULTS } from './rate-limit.js';
import { getLocalVersions, cmpSemver, writeStatusFile, getRuleStatus, RULE_DIR, RULE_SOURCE_FILE, RULE_CLONE_DIR, RULE_REPO_URL } from './update-check.js';
import { getDaemonStatus, launchPostmanDaemon, killPostmanDaemon, requestNewWindow } from './postman/postman-mcp.js';
import { listProviders, setEnabled, redetect } from './provider-registry.js';
import { fileURLToPath } from 'node:url';
import { launchShim } from './find-on-path.js';

const IS_WIN = process.platform === 'win32';
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const writeJsonAtomic = (file, data) => writeTextAtomic(file, `${JSON.stringify(data, null, 2)}\n`);

// Always 0600: some of these files hold the live bearer token and the rename replaces the target's mode. realpath writes through a dotfile manager's symlink, keeping the link.
function writeTextAtomic(file, text) {
  mkdirSync(path.dirname(file), { recursive: true });
  const target = existsSync(file) ? realpathSync(file) : file;
  const tmp = `${target}.tmp-${process.pid}-${Date.now()}`;
  writeFileSync(tmp, text, { mode: 0o600 });
  renameSync(tmp, target);
}

function runClaude(args, cwd) {
  const launch = launchShim('claude', args);
  return new Promise((resolve) => {
    execFile(launch.file, launch.args, { timeout: 20_000, windowsHide: true, cwd, ...launch.options }, (error, stdout, stderr) => {
      resolve({ ok: !error, out: `${stdout || ''}${stderr || ''}`.trim(), code: error?.code });
    });
  });
}
const LOOPBACK_HOSTS = ['127.0.0.1', 'localhost', '[::1]'];
const STDIO_JS = path.join(REPO_ROOT, 'scripts', 'stdio.js');
const CLIENT = { claude: 'Claude Code', codex: 'Codex', cursor: 'Cursor', agy: 'AGY' };

// D11, the one test every client goes through: an entry is ours when it reaches an MCP endpoint on this computer or runs this checkout's stdio.js; anything else the owner put there.
function isOurs(entry) {
  if (Array.isArray(entry?.args) && entry.args.includes(STDIO_JS)) return true;
  try {
    const url = new URL(entry?.url);
    return url.protocol === 'http:' && LOOPBACK_HOSTS.includes(url.hostname) && url.pathname === '/mcp';
  } catch {
    return false;
  }
}

const entryTarget = (entry) => entry.url ?? ([entry.command, ...(entry.args ?? [])].filter(Boolean).join(' ') || 'a target AkiMCP could not read');
const keptNote = (where, key, entry) => `Kept ${key} in ${where}: it points at ${entryTarget(entry)}, not at this AkiMCP.`;

function requireValidIdentity() {
  if (IDENTITY_PROBLEM) throw new Error(`Apply stopped: ${IDENTITY_PROBLEM.field} ${quoteValue(IDENTITY_PROBLEM.value)} in setting.json is not valid, so AkiMCP is serving the default names. Fix it above or press Reset to AkiMCP, then Apply again.`);
}

function refuseForeign(client, entry) {
  if (entry && !isOurs(entry)) throw new Error(`Apply stopped: ${client} already has a server named ${IDENTITY.key} that points at ${entryTarget(entry)}, not at this AkiMCP. Pick another Server ID, or remove that entry in ${client} yourself.`);
}

const otherKeys = () => appliedKeys().filter((key) => key !== IDENTITY.key);

// Older Server IDs this client still holds: `gone` are ours and are removed, `notes` report the ones kept because they point elsewhere.
function sortOldKeys(client, entryOf) {
  const held = otherKeys().map((key) => [key, entryOf(key)]).filter(([, entry]) => entry);
  return { gone: held.filter(([, entry]) => isOurs(entry)).map(([key]) => key), notes: held.filter(([, entry]) => !isOurs(entry)).map(([key, entry]) => keptNote(client, key, entry)) };
}

const oldNote = ({ gone, notes }) => (gone.length ? ` Removed ${gone.join(', ')} (older Server ID${gone.length > 1 ? 's' : ''} of this AkiMCP).` : '') + notes.map((note) => ` ${note}`).join('');

// Only after a client was written: a refused or failed Apply leaves the remembered keys as they were.
function recordAppliedKey() {
  const settings = readSettings();
  const keys = appliedKeys(settings);
  if (keys.includes(IDENTITY.key)) return;
  settings.applied = { ...settings.applied, keys: [...keys, IDENTITY.key] };
  writeSettings(settings);
}

const claudeConfigFile = () => path.join(process.env.CLAUDE_CONFIG_DIR || os.homedir(), '.claude.json');
function readClaudeConfig() {
  try {
    return JSON.parse(readFileSync(claudeConfigFile(), 'utf8')) ?? {};
  } catch {
    return {};
  }
}
// Local scope beats user scope, and the pre-3.1 snippet (no -s) wrote one, so older Server IDs are swept inside the projects that hold them.
function localEntries(config) {
  const found = Object.entries(config.projects ?? {})
    .filter(([dir]) => existsSync(dir))
    .flatMap(([dir, project]) => otherKeys().filter((key) => project?.mcpServers?.[key]).map((key) => ({ dir, key, entry: project.mcpServers[key] })));
  return { ours: found.filter(({ entry }) => isOurs(entry)), notes: found.filter(({ entry }) => !isOurs(entry)).map(({ dir, key, entry }) => keptNote(`${CLIENT.claude}, project ${dir}`, key, entry)) };
}
// Remove-then-add, for the reason on claudeCodeLines in config-page.js.
async function applyClaudeCode() {
  requireValidIdentity();
  const config = readClaudeConfig();
  refuseForeign(CLIENT.claude, config.mcpServers?.[IDENTITY.key]);
  const url = localMcpUrl();
  const token = getOrIssueAccessToken();
  const byHand = `Run these two lines in a terminal instead:\n${claudeCodeLines(url, token)}`;
  const probe = await runClaude(['--version']);
  if (!probe.ok && probe.code === 'ENOENT') return { ok: false, message: `claude is not on PATH. ${byHand}` };
  const old = sortOldKeys(CLIENT.claude, (key) => config.mcpServers?.[key]);
  for (const key of [IDENTITY.key, ...old.gone]) await runClaude(['mcp', 'remove', key, '-s', 'user']); // an absent entry is not an error
  const added = await runClaude(['mcp', 'add', '--transport', 'http', '-s', 'user', IDENTITY.key, url, '--header', `Authorization: Bearer ${token}`]);
  if (!added.ok) return { ok: false, message: `claude mcp add failed: ${added.out || 'unknown error'}\n${byHand}` };
  const local = localEntries(config);
  const failed = [];
  for (const { dir, key } of local.ours) if (!(await runClaude(['mcp', 'remove', key, '-s', 'local'], dir)).ok) failed.push(`${key} in ${dir}`);
  const removed = local.ours.length - failed.length;
  const projects = new Set(local.ours.map(({ dir }) => dir)).size;
  const localNote = (removed ? ` Also removed ${removed} older entr${removed > 1 ? 'ies' : 'y'} kept inside ${projects} project${projects > 1 ? 's' : ''}.` : '')
    + (failed.length ? ` Could not remove: ${failed.join(', ')}. Run "claude mcp remove <key> -s local" inside each project.` : '')
    + local.notes.map((note) => ` ${note}`).join('');
  recordAppliedKey();
  return { ok: true, message: `Applied — ${IDENTITY.key} now carries the current token in user scope.${oldNote(old)}${localNote} Restart the session or run /mcp in Claude Code.` };
}

// A Codex table = header (bare or quoted key, trailing comment ok) + every `.sub` table: a leftover subtable duplicates the inline http_headers key; a second same-name table is invalid TOML.
const TOML_HEADER = /^\s*(\[\[?)\s*((?:[\w.\- ]|"[^"]*"|'[^']*')+?)\s*\]\]?\s*(?:#.*)?$/;
const tableName = (line) => {
  const header = TOML_HEADER.exec(line);
  return header?.[1] === '[' ? header[2].replace(/\s*\.\s*/g, '.').replace(/["']/g, '') : undefined;
};
const isTableHeader = (line) => TOML_HEADER.test(line);
function withoutTomlTable(text, header) {
  const name = header.slice(1, -1);
  const owned = (line) => { const found = tableName(line); return found === name || Boolean(found?.startsWith(`${name}.`)); };
  const kept = [];
  let at = -1;
  let dropping = false;
  for (const line of text.split('\n')) {
    if (isTableHeader(line)) dropping = owned(line);
    if (!dropping) kept.push(line);
    else if (at < 0) at = kept.length;
  }
  return { kept, at };
}
const splitAround = (kept, at) => [kept.slice(0, at).join('\n').replace(/\n*$/, ''), kept.slice(at).join('\n').replace(/^\n*/, '')];
function replaceTomlTable(text, header, block) {
  const { kept, at } = withoutTomlTable(text, header);
  if (at < 0) return `${text.replace(/\n*$/, '')}\n\n${block}\n`;
  const [before, after] = splitAround(kept, at);
  return `${before ? before + '\n\n' : ''}${block}\n${after ? '\n' + after : ''}`;
}
function removeTomlTable(text, header) {
  const { kept, at } = withoutTomlTable(text, header);
  if (at < 0) return text;
  const rest = splitAround(kept, at).filter(Boolean).join('\n\n').replace(/\n*$/, '');
  return rest ? `${rest}\n` : '';
}
// The exact table's `url` only: a Codex stdio table has none, so it reads as foreign, the safe direction.
function tomlEntry(text, key) {
  let inside = false;
  let found;
  for (const line of text.split('\n')) {
    if (isTableHeader(line)) {
      inside = tableName(line) === `mcp_servers.${key}`;
      if (inside) found = {};
      continue;
    }
    const url = inside && /^\s*url\s*=\s*(?:"([^"]*)"|'([^']*)')/.exec(line);
    if (url) found.url = url[1] ?? url[2];
  }
  return found;
}
function applyCodex() {
  requireValidIdentity();
  const file = path.join(os.homedir(), '.codex', 'config.toml');
  const block = codexBlock(localMcpUrl(), getOrIssueAccessToken());
  let existing = '';
  if (existsSync(file)) {
    existing = readFileSync(file, 'utf8');
    if (existing.includes('\u0000')) throw new Error(`${file} looks corrupt (null byte) — fix or remove it, then retry`);
  }
  refuseForeign(CLIENT.codex, tomlEntry(existing, IDENTITY.key));
  const old = sortOldKeys(CLIENT.codex, (key) => tomlEntry(existing, key));
  const cleaned = old.gone.reduce((text, key) => removeTomlTable(text, `[mcp_servers.${key}]`), existing);
  writeTextAtomic(file, replaceTomlTable(cleaned, CODEX_TABLE, block));
  recordAppliedKey();
  return { ok: true, message: `Applied — ${CODEX_TABLE} in ~/.codex/config.toml now carries the current token (other tables untouched).${oldNote(old)} Restart Codex.` };
}

// Cursor (D10): merge the Server ID's entry into ~/.cursor/mcp.json; other servers untouched. Unparsable file stops with the path named.
function applyCursor() {
  requireValidIdentity();
  const file = path.join(os.homedir(), '.cursor', 'mcp.json');
  let config = {};
  if (existsSync(file)) {
    try {
      config = JSON.parse(readFileSync(file, 'utf8')) || {};
    } catch {
      throw new Error(`${file} is not valid JSON — fix or remove it, then retry`);
    }
  }
  config.mcpServers = config.mcpServers || {};
  refuseForeign(CLIENT.cursor, config.mcpServers[IDENTITY.key]);
  const old = sortOldKeys(CLIENT.cursor, (key) => config.mcpServers[key]);
  for (const key of old.gone) delete config.mcpServers[key];
  config.mcpServers[IDENTITY.key] = httpBearerEntry(localMcpUrl(), getOrIssueAccessToken());
  writeJsonAtomic(file, config);
  recordAppliedKey();
  return { ok: true, message: `Applied — ${IDENTITY.key} in ~/.cursor/mcp.json now carries the current token.${oldNote(old)} Reload Cursor.` };
}

function readJsonOrThrow(file) {
  if (!existsSync(file)) return {};
  try {
    return JSON.parse(readFileSync(file, 'utf8')) || {};
  } catch {
    throw new Error(`${file} is not valid JSON — fix or remove it, then retry`);
  }
}
// Servers go to mcp_config.json, permissions to settings.json — docs/ref/fact-agy-mcp-config.md § CLI-1, CLI-3, CLI-4. Both files are read before either is written.
function applyAgy() {
  requireValidIdentity();
  const mcpConfigPath = path.join(os.homedir(), '.gemini', 'config', 'mcp_config.json');
  const settingsPath = path.join(os.homedir(), '.gemini', 'antigravity-cli', 'settings.json');
  const mcpConfig = readJsonOrThrow(mcpConfigPath);
  const settings = readJsonOrThrow(settingsPath);
  mcpConfig.mcpServers = mcpConfig.mcpServers || {};
  refuseForeign(CLIENT.agy, mcpConfig.mcpServers[IDENTITY.key]);
  const old = sortOldKeys(CLIENT.agy, (key) => mcpConfig.mcpServers[key]);
  for (const key of old.gone) delete mcpConfig.mcpServers[key];
  mcpConfig.mcpServers[IDENTITY.key] = stdioEntry(STDIO_JS);
  // A previous (wrong) version wrote the server under settings.json mcpServers; agy does not read it there.
  if (isOurs(settings.mcpServers?.[IDENTITY.key])) delete settings.mcpServers[IDENTITY.key];
  const retired = new Set(old.gone.map((key) => `mcp(${key}/*)`));
  settings.permissions = settings.permissions || { allow: [], deny: [] };
  settings.permissions.allow = [...new Set([...(settings.permissions.allow || []).filter((rule) => !retired.has(rule)), `mcp(${IDENTITY.key}/*)`])];
  writeJsonAtomic(mcpConfigPath, mcpConfig);
  writeJsonAtomic(settingsPath, settings);
  recordAppliedKey();
  return { ok: true, message: `Applied — ${IDENTITY.key} (stdio) → ~/.gemini/config/mcp_config.json + pre-allow → antigravity-cli/settings.json.${oldNote(old)} Restart agy to pick it up.` };
}

// Every setting.json write goes through writeSettings (atomic): a partial file reads back as empty, which means defaults, i.e. a wider folder list or allowlist than the owner saved.
function setFolders(paths) {
  const settings = readSettings();
  settings.folders = paths;
  writeSettings(settings);
}

function setRateLimit(limits) {
  const settings = readSettings();
  settings.rateLimit = limits;
  writeSettings(settings);
}

// Whatever lands here becomes the gate shell-mcp checks, and a wrong type reads as "no restriction", not as an error.
function validateAllowlist(allowlist) {
  if (!allowlist || typeof allowlist !== 'object' || Array.isArray(allowlist)) throw new Error('allowlist must be a JSON object');
  const normalized = {};
  for (const [bin, subs] of Object.entries(allowlist)) {
    if (!bin || typeof bin !== 'string') throw new Error('command name must be a non-empty string');
    if (subs === null || (Array.isArray(subs) && subs.every((s) => typeof s === 'string'))) {
      normalized[bin] = subs;
    } else if (isFlagRule(subs)) {
      normalized[bin] = normalizeFlagRule(subs);
    } else {
      throw new Error(`"${bin}": must be null (any subcommand), an array of strings, or a valid flag rule`);
    }
  }
  return normalized;
}

function validatePaths(paths) {
  if (!Array.isArray(paths) || !paths.every((p) => typeof p === 'string' && path.isAbsolute(p))) {
    throw new Error('folder list must be absolute paths');
  }
  if (!paths.length) throw new Error('an empty list cuts off all of Claude\'s file access; add at least one folder');
  return paths.map((p) => path.normalize(p));
}

function setShellAllowlist(allowlist, preset) {
  const settings = readSettings();
  const prevStored = settings.shell?.allowlist;
  const activePreset = preset !== undefined ? resolvePresetName(preset) : resolvePresetName(prevStored?.preset);
  settings.shell = { ...settings.shell, allowlist: toStored(allowlist, activePreset, prevStored) };
  writeSettings(settings);
  return loadAllowlistState();
}

function switchShellAllowlistPreset(rawPreset) {
  if (typeof rawPreset !== 'string' || !PRESET_NAMES.includes(rawPreset)) {
    throw new Error(`preset must be one of: ${PRESET_NAMES.join(', ')}`);
  }
  const prev = loadAllowlistState();
  const previous = { preset: prev.preset, allowlist: prev.effective };
  const nextBase = PRESETS[rawPreset];
  const nextEffective = { ...nextBase };
  let customKept = 0;
  for (const [bin, rule] of Object.entries(prev.overrides)) {
    if (bin === 'env') continue;
    if (!(bin in prev.base) && !(bin in nextBase)) {
      nextEffective[bin] = rule;
      customKept += 1;
    }
  }
  const added = Object.keys(nextEffective).filter((b) => !(b in prev.effective)).length;
  const removed = Object.keys(prev.effective).filter((b) => !(b in nextEffective)).length;
  const nextState = setShellAllowlist(nextEffective, rawPreset);
  const label = PRESET_META[rawPreset]?.label || rawPreset;
  const keptNote = customKept > 0 ? ` · ${customKept} custom kept` : '';
  return {
    ok: true,
    preset: nextState.preset,
    edited: nextState.edited,
    added,
    removed,
    customKept,
    effective: nextState.effective,
    previous,
    message: `${label} applied · +${added} −${removed}${keptNote}`,
  };
}

// A zone is read-only to the file tools (roots.js refuseTrustedZone), so one holding the data dir would lock setting.json and every ss file out of them.
function validateTrustedDirs(dirs) {
  if (!Array.isArray(dirs) || !dirs.every((d) => typeof d === 'string' && path.isAbsolute(d))) {
    throw new Error('trusted directories must be absolute paths');
  }
  const normalized = dirs.map((p) => path.normalize(p));
  const real = (p) => { try { return realpathSync(p); } catch { return path.resolve(p); } };
  const dataDir = real(USER_DIR);
  const over = normalized.find((d) => containedIn(dataDir, real(d)));
  if (over) throw new Error(`${over} holds akimcp's data dir ${USER_DIR} (setting.json, ss files), which the file tools could then no longer write; pick a narrower directory`);
  return normalized;
}

function setTrustedDirs(dirs) {
  const settings = readSettings();
  settings.shell = { ...settings.shell, allowlistDirs: dirs };
  writeSettings(settings);
}

// Mirrors the same TunnelID check start.js does at boot (spawnCloudflared), so a bad file is caught here instead of silently tearing down the stack on next `npm start`.
function validateCloudflaredCred(credContent) {
  let parsed;
  try {
    parsed = JSON.parse(credContent);
  } catch {
    throw new Error('not valid JSON — upload the cloudflared credentials file as-is');
  }
  if (!parsed.TunnelID) throw new Error('no TunnelID field — this does not look like a cloudflared credentials JSON');
  return credContent;
}

function validateIngressOrigin(origin) {
  const trimmed = (origin || '').trim().replace(/\/+$/, '');
  if (!/^https?:\/\/.+/.test(trimmed)) throw new Error('origin must be a full URL, e.g. https://your-host');
  return trimmed;
}

// Browser file inputs cannot hand back an OS path, so the content is persisted here and referenced by path instead.
function saveCloudflaredIngress(credContent, origin) {
  const cred = validateCloudflaredCred(credContent);
  const saved = { mode: 'cloudflared', credPath: CLOUDFLARED_CRED_PATH, origin: validateIngressOrigin(origin) };
  writeFileSync(CLOUDFLARED_CRED_PATH, cred, { mode: 0o600 });
  // Only the saved pick: Funnel never lands here, so AIObox takes the running origin from instance.json (docs/plan/done/IMPORTANT-akimcp-aiobox-contract.md).
  writeFileSync(INGRESS_CONFIG_PATH, `${JSON.stringify(saved, null, 2)}\n`);
  return saved;
}

// Clears only the pointer, not the persisted cred file — a re-save can reuse it without a re-upload.
function clearSavedIngress() {
  if (existsSync(INGRESS_CONFIG_PATH)) unlinkSync(INGRESS_CONFIG_PATH);
}

export function isCloudflaredInstalled() {
  try {
    execFileSync('cloudflared', ['--version'], { timeout: 2000, stdio: 'ignore', windowsHide: true });
    return true;
  } catch {
    return false;
  }
}

function run(command, args, cwd) {
  return new Promise((resolve, reject) => {
    execFile(command, args, { cwd, timeout: 180_000, maxBuffer: 1024 * 1024, windowsHide: true }, (err, stdout, stderr) =>
      err ? reject(new Error(stderr || err.message)) : resolve(stdout || stderr || '(no output)'),
    );
  });
}

// Three states, one button: already cloned locally, cloned by us before, or never seen on this machine.
async function installRules() {
  const recorded = existsSync(RULE_SOURCE_FILE) ? readFileSync(RULE_SOURCE_FILE, 'utf8').trim() : null;
  let repo = recorded && existsSync(path.join(recorded, 'install.sh')) ? recorded : null;

  if (!repo) {
    if (existsSync(path.join(RULE_CLONE_DIR, '.git'))) {
      await run('git', ['-C', RULE_CLONE_DIR, 'pull', '--ff-only']);
    } else {
      mkdirSync(path.dirname(RULE_CLONE_DIR), { recursive: true });
      await run('git', ['clone', '--depth', '1', RULE_REPO_URL, RULE_CLONE_DIR]);
    }
    repo = RULE_CLONE_DIR;
  }
  // Windows uses install.ps1: a bare `bash.exe` resolves to the WSL launcher and fails with "execvpe(/bin/bash) failed" when no distro is installed.
  let cmd, args;
  if (IS_WIN) {
    if (existsSync(path.join(repo, 'install.ps1'))) {
      cmd = 'powershell';
      args = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(repo, 'install.ps1')];
    } else {
      throw new Error('this akidevrule clone has no install.ps1 for Windows — pull the latest akidevrule and retry');
    }
  } else {
    cmd = 'bash';
    args = [path.join(repo, 'install.sh')];
  }
  try {
    const log = await run(cmd, args, repo);
    return `${log.trim().split('\n').pop()} (source: ${repo})`;
  } catch (e) {
    if (IS_WIN && /ENOENT|not found|not recognized|execvpe|\/bin\/bash|WSL/i.test(e.message)) {
      throw new Error('Windows install failed — could not run install.ps1 (do not use WSL bash): ' + e.message);
    }
    throw e;
  }
}

// Pull only on a clean tree (a pull over local edits can conflict or lose work), checked at click-time since the tree can change after page-load.
async function pullUpdate() {
  if (!existsSync(path.join(REPO_ROOT, '.git'))) {
    throw new Error('installed via npm: run `npm i -g @akinet/akimcp` in your terminal to update');
  }
  const dirty = (await run('git', ['-C', REPO_ROOT, 'status', '--porcelain'])).trim();
  if (dirty && dirty !== '(no output)') {
    throw new Error('working tree has uncommitted changes — commit or stash them first, then pull');
  }
  await run('git', ['-C', REPO_ROOT, 'pull', '--ff-only']);
  return `pulled the latest code. To load it, ${RESTART}`;
}

// A rule install updates the on-disk corpus but not the boot-time updateInfo; recompute current from disk, else a reload shows a stale "update available" banner.
function refreshLocalVersions(updateInfo) {
  const local = getLocalVersions();
  updateInfo.mcp.current = local.mcp;
  updateInfo.mcp.updateAvailable = cmpSemver(local.mcp, updateInfo.mcp.latest) < 0;
  // Rebuild the whole rule branch (installed/unreleasedOnly/state), not just current, so a post-install reload flips "not installed" -> "installed" and clears the update badge — same source as boot.
  updateInfo.rule = getRuleStatus(updateInfo.rule?.latest ?? null);
  writeStatusFile(updateInfo);
}

function buildGuardState() {
  const state = loadGuardSettings();
  return {
    rules: GUARD_RULES,
    off: state.off,
    protect: state.protect.map((p) => ({ path: p, exists: existsSync(p) })),
    legacyOff: state.legacyOff,
  };
}

export const ROUTES = {
  'GET /api/state': async (body, ctx) => {
    const allowState = loadAllowlistState();
    return {
      // Same call shell/find_path/search_content enforce with (roots.js:getRoots()), so the list can never show a set that isn't the live one.
      paths: getRoots(),
      preset: allowState.preset,
      allowlistEdited: allowState.edited,
      allowlist: allowState.effective,
      trustedDirs: loadAllowlistDirs(),
      guard: buildGuardState(),
      ingressConfig: readIngressConfig(),
      ingressError: ctx?.getIngressState?.()?.ingressError ?? null,
    };
  },
  // Every step ends in a restart, so it is given only where the next start would take Funnel: start.js › ingressMode.
  'GET /api/tailscale': async (_body, ctx) => {
    const status = await funnelStatus(gatePort());
    const next = funnelNextStep(status, gatePort());
    const inUse = ctx.getIngressState().ingress === 'funnel';
    if (inUse && !next) return { ...status, needsAction: false, message: `ready: ${status.host}` };
    if (ctx.isDev) return { ...status, needsAction: false, message: 'not in use: dev mode leaves Tailscale Funnel to the main AkiMCP' };
    if (ctx.explicitIngress || readIngressConfig()) return { ...status, needsAction: false, message: 'not in use: AkiMCP is set to another public address, which comes first' };
    return { ...status, needsAction: true, message: next ? `${next}. Then ${RESTART}` : `Funnel is on for ${status.host}. To use it, ${RESTART}` };
  },
  // Same function aki__postman_status calls (scripts/postman/postman-mcp.js) — one status shape, two readers.
  'GET /api/postman-status': async () => getDaemonStatus(),
  // Spawn-or-recognize lives in launchPostmanDaemon (scripts/postman/postman-mcp.js), so N clicks behave like one.
  'POST /api/postman-launch': async () => launchPostmanDaemon(),
  // Quit returns the real post-kill status (running/pid), never a placeholder "stopping…".
  'POST /api/postman-quit': async () => killPostmanDaemon(),
  // New window shown only while running — asks the already-running daemon to fire the same mediator trigger its own injected panel button uses (requestNewWindow, scripts/postman/postman-mcp.js).
  'POST /api/postman-new-window': async () => requestNewWindow(),
  // The panel's instance token is not a /mcp access token (401), hence stdio. Idempotent: merges, never clobbers other entries.
  'POST /api/agy-apply-mcp': async () => applyAgy(),
  // One-click Apply with the live token, so Roll token is a re-click (docs/plan/done/audit-tool-drift-oct25.md D10, F9, F10); idempotent: a second Apply replaces the entry.
  'POST /api/claude-code-apply': async () => applyClaudeCode(),
  'POST /api/codex-apply': async () => applyCodex(),
  'POST /api/cursor-apply': async () => applyCursor(),
  // Read-only: what resolveIdentity makes of the draft being typed (docs/plan/done/v4-custom-name.md § P6).
  'POST /api/identity-preview': async (body) => previewReply(body),
  'POST /api/identity': async (body) => saveIdentity(body),
  'POST /api/identity-reset': async () => resetIdentity(),
  // No hub restart: setFolders writes setting.json, and roots.js reads it fresh per call — a save takes effect on the next shell/find_path/search_content call, same as the allowlist.
  'POST /api/paths': async (body) => {
    setFolders(validatePaths(body.paths));
    return { ok: true, message: 'saved — shell, find, and search pick this up on their next call' };
  },
  'POST /api/allowlist': async (body) => {
    const nextPreset = body?.preset !== undefined ? body.preset : undefined;
    if (nextPreset !== undefined && (typeof nextPreset !== 'string' || !PRESET_NAMES.includes(nextPreset))) {
      throw new Error(`preset must be one of: ${PRESET_NAMES.join(', ')}`);
    }
    const nextState = setShellAllowlist(validateAllowlist(body?.allowlist), nextPreset);
    return { ok: true, preset: nextState.preset, allowlistEdited: nextState.edited, message: `saved allowlist to ${SETTINGS_PATH}` };
  },
  'POST /api/allowlist/preset': async (body) => switchShellAllowlistPreset(body?.preset),
  // No hub restart: shell-mcp reads allowlistDirs fresh per command (checkPermission → preallowedByDir), so a save takes effect on the next run_cmd.
  'POST /api/trusted-dirs': async (body) => {
    setTrustedDirs(validateTrustedDirs(body.dirs));
    return { ok: true, message: `saved trusted directories to ${SETTINGS_PATH}` };
  },
  // No hub restart: command-guard reads shell.guard fresh per command (checkPermission → checkCommand).
  'POST /api/command-guard': async (body) => {
    saveGuardSettings(body);
    return { ok: true, guard: buildGuardState(), message: 'saved — applies from the next command' };
  },
  // Same registry the tools server mounts from (provider-registry.js), in this process: a switch enables/disables the tools on the live shared server, and clients see it on their next tools/list.
  'GET /api/providers': async () => listProviders(),
  'POST /api/providers': async (body) => {
    if (body.redetect === true) return redetect();
    setEnabled(body.id, body.enabled);
    return listProviders();
  },
  'GET /api/log': async () => ({ settings: loadLogSettings(), defaults: LOG_DEFAULTS }),
  'POST /api/log': async (body) => {
    const settings = readSettings();
    settings.log = normalizeLogSettings(body.log, { strict: true });
    writeSettings(settings);
    return { ok: true, message: 'saved — the next logged call uses it; past lines keep their shape' };
  },
  // AIObox reads clients[] and callers[] here with x-panel-token (docs/plan/done/IMPORTANT-akimcp-aiobox-contract.md).
  'GET /api/security': async () => ({ limits: readLimits(), defaults: LIMIT_DEFAULTS, blocked: failures.blockedList(), clients: listClients(), callers: listCallers(), log: readSecurityLog() }),
  // AIObox's connect and readiness read the bearer token here with x-panel-token instead of tokens.json, so that file's format stays free (docs/plan/done/akimcp-aiobox-boundary-plan.md § 4 I4).
  'GET /api/access-token': async () => ({ accessToken: getOrIssueAccessToken() }),
  // List stays secret-free; mint/reveal send no-store (IMPORTANT-akimcp-aiobox-contract.md).
  'POST /api/temp-token': async (body, ctx) => runTempTokenOp({ op: 'mint', name: body?.name, noSelfRevoke: body?.noSelfRevoke, mode: 'in-process', getOrigin: () => ctx.origin ?? null }),
  'GET /api/temp-tokens': async () => runTempTokenOp({ op: 'list', mode: 'in-process' }),
  'POST /api/temp-token/rename': async (body) => runTempTokenOp({ op: 'rename', id: body?.id, name: body?.name, target: body?.target, newName: body?.newName, by: 'from the panel', mode: 'in-process' }),
  'POST /api/temp-token/reveal': async (body, ctx) => runTempTokenOp({ op: 'reveal', id: body?.id, name: body?.name, target: body?.target, mode: 'in-process', getOrigin: () => ctx.origin ?? null }),
  'POST /api/temp-token/extend': async (body) => runTempTokenOp({ op: 'extend', id: body?.id, name: body?.name, target: body?.target, minutes: body?.minutes, by: 'from the panel', mode: 'in-process' }),
  'POST /api/temp-token/revoke': async (body) => runTempTokenOp({ op: 'revoke', id: body?.id, name: body?.name, target: body?.target, all: body?.all === true, by: 'from the panel', mode: 'in-process' }),
  // Only roll === true rolls: a removed client still holds the shared token, so cutting it rolls it for every Bearer holder. AIObox calls this (docs/plan/done/IMPORTANT-akimcp-aiobox-contract.md).
  'POST /api/clients/remove': async (body) => {
    const outcome = removeClient(typeof body.clientId === 'string' ? body.clientId : '');
    if (body.roll !== true) return { ok: true, message: outcome };
    rotateAccessToken({ revokeRefresh: false });
    return { ok: true, message: `${outcome} and rolled the access token. Signed-in OAuth connectors renew on their next request (ClickUp may need one reconnect); Bearer clients (Buda, local Claude Code, Codex and Cursor) need the new token: click Apply again or re-paste.` };
  },
  // No restart: /register and /authorize read setting.json on every request, so an added or removed address applies to the next sign-in.
  // AIObox reads and manages refused OAuth callbacks via these three routes (docs/plan/done/IMPORTANT-akimcp-aiobox-contract.md).
  'GET /api/oauth-callbacks': async () => ({ ...readUserCallbacks(), refused: listRefused() }),
  'POST /api/oauth-callbacks/add': async (body) => {
    const { host, added } = addUserCallback(body);
    return { ok: true, message: added ? `added: an AI can now sign in through ${host}, so connect it again` : `${host} is already in your list` };
  },
  'POST /api/oauth-callbacks/remove': async (body) => {
    const { host } = removeUserCallback(body);
    return { ok: true, message: `removed: new sign-ins through ${host} stop now` };
  },
  'POST /api/rate-limit': async (body) => {
    setRateLimit(validateLimits(body.limits));
    logSecurity('connection limits saved');
    return { ok: true, message: 'saved — applies from the next request' };
  },
  'POST /api/rate-limit/release': async (body) => {
    const key = typeof body.key === 'string' ? body.key : undefined;
    failures.release(key);
    logSecurity(key ? `released ${key.slice(0, 64)}` : 'released every blocked caller');
    return { ok: true, message: body.key ? 'released' : 'everyone released' };
  },
  'POST /api/install-rules': async (body, ctx) => {
    const message = await installRules();
    refreshLocalVersions(ctx.updateInfo);
    return { ok: true, message };
  },
  // The page reloads after this so every server-rendered snippet carries the new token; the token itself is never returned.
  'POST /api/roll-token': async (body) => {
    rotateAccessToken({ revokeRefresh: body.hard === true });
    // D10: Applied Bearer clients now hold a stale token; all three are named because the panel does not track which were used (lighter than a state file).
    const reapply = 're-click Apply on the Claude Code, Codex and Cursor tabs (or re-paste their snippets)';
    return { ok: true, message: body.hard === true ? `rolled — every client must re-authorize; ${reapply}` : `rolled — ${reapply}` };
  },
  'POST /api/roll-passphrase': async () => {
    rotatePassphrase();
    return { ok: true, message: 'rolled — the old passphrase no longer authorizes; connected AIs keep working' };
  },
  // No refresh: a repo pull only lands on disk; the process keeps the old version until restart, so the banner stays as a restart reminder and clears on the next boot.
  'POST /api/pull-update': async () => ({ ok: true, message: await pullUpdate() }),
  // Ingress is decided at start.js boot, not live-switchable — saving here never restarts anything, only records the pick for the next `npm start`.
  'POST /api/ingress/cloudflared': async (body, ctx) => {
    const saved = saveCloudflaredIngress(body.credContent, body.origin);
    ctx?.onSaveIngress?.();
    const cloudflaredInstalled = isCloudflaredInstalled();
    const message = cloudflaredInstalled
      ? 'saved — restart akimcp to use this ingress'
      : 'saved — install cloudflared before restarting akimcp (https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/)';
    return { ok: true, cloudflaredInstalled, message, saved };
  },
  'POST /api/ingress/clear': async (_body, ctx) => {
    clearSavedIngress();
    ctx?.onClearIngress?.();
    return { ok: true, message: 'cleared — restart akimcp to use Tailscale Funnel or stay Local-only', saved: null };
  },
};

const NO_STORE_ROUTES = new Set(['GET /api/access-token', 'POST /api/temp-token', 'POST /api/temp-token/reveal']);

export function startPanel({ port, token, origin, ingress, client, passphrase, updateInfo, isDev = false, explicitIngress = false, onFatal, getIngressState, onSaveIngress, onClearIngress }) {
  const currentIngress = () => (getIngressState ? getIngressState() : { origin, ingress, ingressError: null });
  const server = http.createServer(async (req, res) => {
    const [urlPath, query] = (req.url || '').split('?');
    const route = `${req.method} ${urlPath}`;

    if (route === 'GET /') {
      if (new URLSearchParams(query).get('t') !== token) {
        res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
        return res.end('wrong token — open the URL printed in your terminal');
      }
      const live = currentIngress();
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(renderPanel({ origin: live.origin, ingress: live.ingress, ingressError: live.ingressError, client, passphrase: loadOrCreatePassphrase(), token, accessToken: getOrIssueAccessToken(), repoRoot: REPO_ROOT, rulesDir: RULE_DIR, userDir: USER_DIR, updateInfo, savedIngress: readIngressConfig(), isDev }));
    }

    if (req.method === 'GET' && (await serveStatic(res, urlPath) || await serveFontAwesome(res, urlPath))) return;

    const handler = ROUTES[route];
    if (!handler) return json(res, 404, { error: 'not found' });
    if (req.headers['x-panel-token'] !== token) return json(res, 403, { error: 'wrong panel token: reload the panel from the URL printed in the terminal' });

    const headers = NO_STORE_ROUTES.has(route) ? { 'Cache-Control': 'no-store' } : undefined;
    try {
      const live = currentIngress();
      json(res, 200, await handler(JSON.parse((await readBody(req)) || '{}'), { updateInfo, isDev, explicitIngress, origin: live.origin, getIngressState: currentIngress, onSaveIngress, onClearIngress }), headers);
    } catch (e) {
      json(res, 400, { error: e.message }, headers);
    }
  });

  // Unlike the gatekeeper (mapped to a fixed port by Tailscale/cloudflared ingress), nothing external pins the panel's port, so stepping past a conflict is safe.
  const MAX_PORT_ATTEMPTS = 20;
  let attempt = 0;
  server.on('error', (e) => {
    if (e.code === 'EADDRINUSE' && attempt < MAX_PORT_ATTEMPTS) {
      attempt++;
      server.listen(port + attempt, '127.0.0.1');
      return;
    }
    console.error(`[panel] failed to listen on :${port + attempt}: ${e.message}`);
    onFatal?.();
  });
  server.on('listening', () => {
    server.actualPort = server.address().port;
    setActivePanelPort(server.actualPort);
    console.log(`[panel] http://127.0.0.1:${server.actualPort}/?t=${token}`);
  });
  server.on('close', () => {
    if (getActivePanelPort() === server.actualPort) setActivePanelPort(null);
  });
  server.listen(port, '127.0.0.1');
  return server;
}
