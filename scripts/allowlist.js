// The shell allowlist, in one place: the MCP server enforces it and the panel shows it as the starting point a user edits. Two copies would let the panel display a set the server does not actually apply.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SETTINGS_PATH } from './userdata.js';

export const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

export const PRESET_NAMES = ['safe', 'balanced', 'full'];

export const PRESET_META = {
  safe: {
    label: 'Safe',
    caption: 'Read-only inspection default; no write or code-execution primitive.',
  },
  balanced: {
    label: 'Balanced',
    caption: 'Local file ops, git add/commit/fetch, GET-only curl, sed without -i, script-path node/python3.',
  },
  full: {
    label: 'Full',
    caption: 'All normal dev/ops tools + interpreters; seatbelt blocks irreversible commands, not a sandbox.',
  },
};

export function resolvePresetName(name) {
  return typeof name === 'string' && PRESET_NAMES.includes(name) ? name : 'safe';
}

// Entry forms:
//   1. bare string          -> null (any subcommand / argument, subject to deny seatbelt)
//   2. [bin, ...subs]       -> string[] (args[0] must be one of subs)
//   3. { bin, flags, ... }  -> normalized flag-rule object (flag-aware / script-path-only)
export function isFlagRule(v) {
  return (
    isPlainObject(v) &&
    Array.isArray(v.flags) &&
    v.flags.every((f) => typeof f === 'string') &&
    (v.positional === undefined || typeof v.positional === 'boolean') &&
    (v.leadingOnly === undefined || typeof v.leadingOnly === 'boolean') &&
    (v.requirePositional === undefined || typeof v.requirePositional === 'boolean') &&
    (v.standaloneFlags === undefined || (Array.isArray(v.standaloneFlags) && v.standaloneFlags.every((f) => typeof f === 'string')))
  );
}

export function normalizeFlagRule(rule) {
  const out = {
    flags: [...rule.flags],
    positional: rule.positional !== false,
  };
  if (rule.leadingOnly) out.leadingOnly = true;
  if (rule.requirePositional) out.requirePositional = true;
  if (Array.isArray(rule.standaloneFlags) && rule.standaloneFlags.length) {
    out.standaloneFlags = [...rule.standaloneFlags];
  }
  return out;
}

// find/sort/fd excluded from Safe on purpose: their flags escape read-only (find -exec/-delete, sort -o, fd -x) and the args[0] gate can't restrain a flag; aki__find_path/aki__search_content cover read-only lookup.
// Unix tools work as-is on macOS/Linux, and on Windows once Git for Windows is installed (find-on-path.js adds its usr\bin to PATH).
const SAFE_GIT_SUBS = [
  'status', 'log', 'diff', 'show', 'branch', 'remote', 'blame', 'check-ignore',
  'ls-files', 'rev-parse', 'tag', 'ls-remote', 'describe', 'shortlog', 'merge-base',
];

const UNIX_DEFAULT = [
  'ls', 'cat', 'pwd', 'grep', 'head', 'tail', 'wc', 'file', 'stat', 'tree', 'ps', 'df', 'du',
  'whoami', 'uname', 'uniq', 'cut', 'diff', 'jq',
  'basename', 'dirname', 'realpath', 'which', 'date', 'strings', 'uptime', 'pgrep',
  ['lsof', '-i'],
  ['npm', 'list', 'ls', 'outdated', 'test', 'run'], ['npx', 'vitest'], ['pip', 'freeze', 'list'], ['node', '-v'],
  // fetch excluded in Safe — writes local refs, not read-only; ls-remote kept but shell-mcp.js requires zero extra args (its ext:: transport can smuggle code execution via a repository/URL argument).
  ['git', ...SAFE_GIT_SUBS],
];

// Per-OS extras, selected as data by platform (never a business-logic branch). open/sips/ffmpeg are macOS media helpers — not read-only, unlike the rest of the set.
const MAC_EXTRA = ['vm_stat', ['sysctl', '-n'], ['top', '-l'], ['diskutil', 'list', 'info'], 'ifconfig', ['netstat', '-an'], 'sw_vers', 'system_profiler', 'sips', 'open', 'ffmpeg'];
const LINUX_EXTRA = ['free', ['top', '-b'], 'nproc', 'lsblk', ['ip', 'addr'], ['ss', '-tuln']];
// Executables only: run_cmd starts a binary without a shell, so a PowerShell cmdlet (Get-Process) cannot run and has no place here.
const WIN_EXTRA = ['where', 'findstr', 'tasklist', 'hostname', 'systeminfo'];

const platformExtra = (platform) =>
  platform === 'win32' ? WIN_EXTRA : platform === 'darwin' ? MAC_EXTRA : LINUX_EXTRA;

const BALANCED_SHARED = [
  'mkdir', 'touch', 'cp', 'mv', 'rm', 'ln', 'chmod', 'tee', 'unzip',
  'rg', 'base64', 'shasum', 'sha256sum', 'md5sum', 'diff',
  {
    bin: 'sed',
    flags: ['-n', '-e', '-E', '-r', '--quiet', '--silent', '--expression', '--regexp-extended'],
    positional: true,
  },
  {
    bin: 'curl',
    flags: [
      '-s', '-S', '-L', '-I', '-i', '-v', '-f', '-k', '-m', '--max-time',
      '-H', '--header', '-A', '--user-agent', '--compressed', '--connect-timeout',
      '-w', '--write-out', '--head', '--silent', '--show-error', '--location', '--fail',
    ],
    positional: true,
  },
  {
    bin: 'tar',
    flags: ['-c', '-x', '-t', '-z', '-j', '-J', '-v', '-f', '-C', '--exclude'],
    positional: true,
  },
  {
    bin: 'zip',
    flags: ['-r', '-q', '-9', '-1', '-j', '-x', '-u', '-d', '-sf'],
    positional: true,
  },
  ['git', ...SAFE_GIT_SUBS, 'add', 'commit', 'restore', 'mv', 'rm', 'switch', 'fetch', 'stash'],
  ['npm', 'run', 'test', 'ci', 'install', 'list', 'ls', 'outdated', 'view', 'pack'],
  ['pnpm', 'run', 'test', 'ci', 'install', 'list', 'ls', 'outdated', 'view', 'pack'],
  ['yarn', 'run', 'test', 'install', 'list', 'info', 'pack'],
  {
    bin: 'node',
    flags: ['--check', '--test'],
    standaloneFlags: ['-v', '--version'],
    positional: true,
    leadingOnly: true,
    requirePositional: true,
  },
  {
    bin: 'python3',
    flags: [],
    standaloneFlags: ['-V', '--version'],
    positional: true,
    leadingOnly: true,
    requirePositional: true,
  },
  {
    bin: 'pytest',
    flags: ['-q', '-v', '-x', '-s', '-k', '--maxfail', '--tb', '--version'],
    positional: true,
  },
];

const FULL_SHARED = [
  'git', 'curl', 'sed', 'tar', 'zip', 'node', 'python3', 'pytest', 'npx',
  'npm', 'pnpm', 'yarn', 'pip', 'pip3',
  'ssh', 'scp', 'rsync', 'docker', 'kubectl', 'make', 'gh', 'wrangler', 'firebase', 'awk', 'find',
];

const fullPlatformExtra = (platform) =>
  platform === 'darwin' ? ['brew', 'osascript'] : platform === 'linux' ? ['apt-get', 'brew'] : [];

// One entry list -> { bin: null | string[] | FlagRule } map. The null (any subcommand) is produced here once, never hand-authored.
export function toMap(entries) {
  const out = {};
  for (const e of entries) {
    if (typeof e === 'string' && e) {
      out[e] = null;
    } else if (Array.isArray(e) && typeof e[0] === 'string' && e[0]) {
      out[e[0]] = e.slice(1);
    } else if (isPlainObject(e) && typeof e.bin === 'string' && e.bin && isFlagRule(e)) {
      out[e.bin] = normalizeFlagRule(e);
    }
  }
  return out;
}

export function buildPresets(platform = process.platform) {
  const safeEntries = [...UNIX_DEFAULT, ...platformExtra(platform)];
  const balancedEntries = [...safeEntries, ...BALANCED_SHARED];
  const fullEntries = [...balancedEntries, ...FULL_SHARED, ...fullPlatformExtra(platform)];
  return {
    safe: toMap(safeEntries),
    balanced: toMap(balancedEntries),
    full: toMap(fullEntries),
  };
}

export const PRESETS = buildPresets(process.platform);
export const DEFAULT_ALLOWLIST = PRESETS.safe;

const sameStrArr = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => x === b[i]);

export function sameEntryRule(a, b) {
  if (a === null || b === null) return a === b;
  if (Array.isArray(a) || Array.isArray(b)) return sameStrArr(a, b);
  if (isFlagRule(a) && isFlagRule(b)) {
    const na = normalizeFlagRule(a);
    const nb = normalizeFlagRule(b);
    return (
      sameStrArr(na.flags, nb.flags) &&
      na.positional === nb.positional &&
      Boolean(na.leadingOnly) === Boolean(nb.leadingOnly) &&
      Boolean(na.requirePositional) === Boolean(nb.requirePositional) &&
      sameStrArr(na.standaloneFlags || [], nb.standaloneFlags || [])
    );
  }
  return false;
}

export function entryFromRule(bin, rule) {
  if (rule === null) return bin;
  if (Array.isArray(rule)) return [bin, ...rule];
  if (isFlagRule(rule)) return { bin, ...normalizeFlagRule(rule) };
  return bin;
}

// Diff against the chosen preset base so a deleted default lands in `revoked`, not silently back to default.
// When preset === 'safe', omits `preset` unless requested by callers that store it; Wait: keeping `preset` only when !== 'safe' keeps Safe byte-compatible with v3 while Balanced/Full fail closed to Safe on older servers.
export function toStored(effective, preset = 'safe', prevStored = null) {
  const resolvedPreset = resolvePresetName(preset);
  const base = PRESETS[resolvedPreset];
  const added = Object.entries(effective)
    .filter(([bin]) => bin !== 'env')
    .filter(([bin, rule]) => !(bin in base) || !sameEntryRule(rule, base[bin]))
    .map(([bin, rule]) => entryFromRule(bin, rule));
  const revoked = Object.keys(base).filter((bin) => !(bin in effective));
  const out = resolvedPreset === 'safe' ? { added, revoked } : { preset: resolvedPreset, added, revoked };
  if (isPlainObject(prevStored) && typeof prevStored.denyGuards === 'boolean') {
    out.denyGuards = prevStored.denyGuards;
  }
  return out;
}

// Settings are read on every request, so one broken file would otherwise print the same warning each time.
const warnedErrors = new Set();
function settingsError(message) {
  if (!warnedErrors.has(message)) {
    warnedErrors.add(message);
    process.stderr.write(`[allowlist] ignoring malformed ${SETTINGS_PATH}: ${message}\n`);
  }
  return { settings: {}, error: message };
}

// A missing file is a fresh install, not an error; anything else unreadable is reported so a caller can refuse to overwrite it.
export function readSettingsChecked() {
  let settings;
  try {
    settings = JSON.parse(fs.readFileSync(SETTINGS_PATH, 'utf8'));
  } catch (e) {
    return e.code === 'ENOENT' ? { settings: {}, error: null } : settingsError(e.message);
  }
  return isPlainObject(settings) ? { settings, error: null } : settingsError('setting.json is not a JSON object');
}

export function readSettings() {
  return readSettingsChecked().settings;
}

// Atomic (temp file + rename) so a reader never sees a half-written setting.json, which readSettings would treat as empty.
export function writeSettings(settings) {
  fs.mkdirSync(path.dirname(SETTINGS_PATH), { recursive: true });
  const tmp = `${SETTINGS_PATH}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmp, `${JSON.stringify(settings, null, 2)}\n`);
  fs.renameSync(tmp, SETTINGS_PATH);
}

// Normalizes stored shapes to { preset, overrides, revoked }:
//   v3+ { preset?, added:[entries], revoked, denyGuards? }
//   v2  { overrides:{bin:null|array}, revoked }
//   v1  flat map { bin: null|array }
function normalizeOverrideMap(raw) {
  const out = {};
  if (!isPlainObject(raw)) return out;
  for (const [bin, val] of Object.entries(raw)) {
    if (!bin) continue;
    if (val === null || val === true) out[bin] = null;
    else if (Array.isArray(val) && val.every((s) => typeof s === 'string')) out[bin] = val;
    else if (isFlagRule(val)) out[bin] = normalizeFlagRule(val);
  }
  return out;
}

export function normalizeStored(stored) {
  if (!isPlainObject(stored)) return { preset: 'safe', overrides: {}, revoked: [] };
  const preset = resolvePresetName(stored.preset);
  if (Array.isArray(stored.added)) {
    return {
      preset,
      overrides: toMap(stored.added),
      revoked: Array.isArray(stored.revoked) ? stored.revoked.filter((x) => typeof x === 'string') : [],
    };
  }
  if (isPlainObject(stored.overrides) || Array.isArray(stored.revoked)) {
    return {
      preset,
      overrides: normalizeOverrideMap(stored.overrides),
      revoked: Array.isArray(stored.revoked) ? stored.revoked.filter((x) => typeof x === 'string') : [],
    };
  }
  const flat = { ...stored };
  delete flat.preset;
  delete flat.denyGuards;
  return { preset, overrides: normalizeOverrideMap(flat), revoked: [] };
}

export function loadAllowlistState() {
  const settings = readSettings();
  const stored = settings.shell?.allowlist;
  const denyGuards = !(settings.shell?.allowlist?.denyGuards === false || settings.shell?.denyGuards === false);
  if (!stored || typeof stored !== 'object') {
    return {
      preset: 'safe',
      base: DEFAULT_ALLOWLIST,
      overrides: {},
      revoked: [],
      effective: { ...DEFAULT_ALLOWLIST },
      edited: false,
      denyGuards,
    };
  }
  const { preset, overrides, revoked } = normalizeStored(stored);
  const base = PRESETS[preset];
  const effective = { ...base, ...overrides };
  for (const bin of revoked) delete effective[bin];
  const edited =
    Object.keys(effective).length !== Object.keys(base).length ||
    Object.entries(effective).some(([bin, rule]) => !(bin in base) || !sameEntryRule(rule, base[bin]));
  return { preset, base, overrides, revoked, effective, edited, denyGuards };
}

export function loadAllowlist() {
  return loadAllowlistState().effective;
}

export function isDenyGuardsEnabled() {
  return loadAllowlistState().denyGuards;
}

// The folder SSoT twin of loadAllowlist(): setting.json is authoritative, read fresh on every call (roots.js:getRoots()) so a folder add/remove is live on the next tool call, the same way an allowlist edit already is.
// An empty return (no `folders` key yet, e.g. a fresh install) is not "no restriction" — it signals the caller to fall back to its own safe default; roots.js owns that fallback, not this function.
export function loadFolders() {
  const stored = readSettings().folders;
  if (!Array.isArray(stored)) return [];
  const resolved = stored.filter((p) => typeof p === 'string' && p.trim()).map((p) => path.resolve(p));
  return [...new Set(resolved)];
}

// Second, directory-scoped trust mechanism alongside the name allowlist: any executable/script under these zones runs without a per-file entry, so installed Aki skills work on every machine with no settings edit. Zones are installer-owned (rule corpus + skills), and the file tools refuse to write into them (roots.js:resolveRealWritable), so write + run can never chain into code execution.
const DEFAULT_ALLOWLIST_DIRS = ['~/.claude/skills', '~/.aki/akidevrule'];
const expandTilde = (p) => (p === '~' ? os.homedir() : /^~[/\\]/.test(p) ? path.join(os.homedir(), p.slice(2)) : p);

export function loadAllowlistDirs() {
  const dirs = readSettings().shell?.allowlistDirs;
  const list = Array.isArray(dirs) ? dirs : DEFAULT_ALLOWLIST_DIRS;
  return list.filter((d) => typeof d === 'string' && d.trim()).map((d) => path.resolve(expandTilde(d.trim())));
}
