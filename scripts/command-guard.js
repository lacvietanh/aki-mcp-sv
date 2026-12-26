// The command guard: refuses commands and code that would destroy what cannot be brought back, and blocks code-loading env vars on Safe/Balanced (docs/feat/security.md § Command guard).
import os from 'node:os';
import path from 'node:path';
import { NAMES_DELETE } from './code-calls.js';
import { EACH_ENTRY, OWN_FOLDER, UNKNOWN, patternTest } from './code-values.js';
import { envName, expandsWildcards, nativePath } from './command-forms.js';
import { FIND_REMOVES, findStarts, gitCall, splitFind, stem, walk } from './command-text.js';
import { atHome, expandPattern } from './shell-text.js';
import { entriesOnlyIn, isBuildOutput, isTemporary, judge, placesOf, unsavedWorkReader } from './protected-places.js';
import { readSettings, readSettingsChecked, writeSettings } from './allowlist.js';
import { getRoots } from './roots.js';
import { logSecurity } from './security-log.js';
import { SETTINGS_PATH } from './userdata.js';

export const GUARD_RULES = [
  { id: 'protected-folder', title: 'Protected folders', protects: 'Stops commands, and the project scripts they start, that delete a drive, your home folder, an allowed folder, a repository, a folder older than a day outside any repository, or any folder listed below. Inside a repository, commands (not project scripts) also cannot delete a folder with unsaved Git changes, unless it is build output or was made in the last day.' },
  { id: 'uncommitted-work', title: 'Uncommitted Git work', protects: 'Stops Git commands that discard unsaved changes across a whole repository (reset --hard, clean -f, checkout/restore ., switch -f, stash clear/drop).' },
  { id: 'published', title: 'Published code and releases', protects: 'Stops commands that rewrite or delete remote branches and tags, or publish and delete packages or releases (git push --force/--delete/--mirror, npm publish, gh release delete).' },
  { id: 'stored-data', title: 'Databases and Docker volumes', protects: 'Stops commands that delete databases, Docker volumes, Kubernetes namespaces, or Cloudflare D1/R2/KV stores.' },
  { id: 'whole-computer', title: 'System, disk and Git config', protects: 'Stops disk-erasing, power, privilege-escalation, and git-config commands (mkfs, dd, diskutil erase, sudo, shutdown, killall, git -c/config).' },
];
export const GUARD_IDS = GUARD_RULES.map((r) => r.id);
const GUARD_ID_SET = new Set(GUARD_IDS);

const protectedFolder = (typed) => path.normalize(nativePath(typed.trim()));

export function loadGuardSettings(settings = readSettings()) {
  const guard = settings?.shell?.guard;
  const hasGuardOff = Array.isArray(guard?.off);
  const legacyOff = !hasGuardOff && (settings?.shell?.allowlist?.denyGuards === false || settings?.shell?.denyGuards === false);
  const off = legacyOff
    ? [...GUARD_IDS]
    : hasGuardOff
      ? [...new Set(guard.off.filter((id) => typeof id === 'string' && GUARD_ID_SET.has(id)))]
      : [];
  const protect = Array.isArray(guard?.protect)
    ? [...new Set(guard.protect.filter((p) => typeof p === 'string' && p.trim() && path.isAbsolute(p.trim())).map(protectedFolder))]
    : [];
  return { off, protect, legacyOff };
}

export function validateGuardSettings(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('command guard settings must be a JSON object');
  const rawOff = input.off ?? [];
  if (!Array.isArray(rawOff) || !rawOff.every((id) => typeof id === 'string')) throw new Error('off must be a list of rule ids');
  const off = [...new Set(rawOff.filter((id) => GUARD_ID_SET.has(id)))];
  const rawProtect = input.protect ?? [];
  if (!Array.isArray(rawProtect)) throw new Error('protect must be a list of folders');
  const bad = rawProtect.findIndex((p) => typeof p !== 'string' || !path.isAbsolute(p.trim()));
  if (bad >= 0) throw new Error(`protected folders must be absolute paths: row ${bad + 1} is "${rawProtect[bad]}". Write the whole path, such as ${path.join(os.homedir(), 'Documents')}`);
  const protect = [...new Set(rawProtect.map(protectedFolder))];
  return { off, protect };
}

export function saveGuardSettings(input) {
  const next = validateGuardSettings(input);
  const { settings, error } = readSettingsChecked();
  if (error) throw new Error(`${SETTINGS_PATH} cannot be read (${error}). Nothing was saved, because saving would overwrite your folders and allowlist. Fix the file, or delete it to start from the defaults`);
  settings.shell = { ...settings.shell, guard: next };
  if (settings.shell.allowlist && typeof settings.shell.allowlist === 'object') delete settings.shell.allowlist.denyGuards;
  delete settings.shell.denyGuards;
  writeSettings(settings);
  return loadGuardSettings(settings);
}

// Env variables that load or launch code behind an otherwise-allowed binary on Safe/Balanced (Full already allows free code).
const CODE_LOADING_ENV = new Set([
  'PATH', 'LD_PRELOAD', 'LD_LIBRARY_PATH', 'LD_AUDIT',
  'BASH_ENV', 'ENV', 'ZDOTDIR', 'IFS', 'PROMPT_COMMAND', 'SHELL',
  'GIT_SSH', 'GIT_SSH_COMMAND', 'GIT_EXEC_PATH', 'GIT_EXTERNAL_DIFF', 'GIT_ASKPASS', 'GIT_EDITOR', 'GIT_PAGER',
  'GIT_CONFIG_PARAMETERS', 'GIT_CONFIG_COUNT', 'GIT_CONFIG_GLOBAL', 'GIT_CONFIG_SYSTEM', 'GIT_TEMPLATE_DIR',
  'SSH_ASKPASS', 'CORE_EDITOR', 'EDITOR', 'VISUAL', 'PAGER',
  'PYTHONSTARTUP', 'PYTHONPATH', 'PYTHONHOME', 'PERL5OPT', 'PERL5LIB', 'RUBYOPT', 'RUBYLIB',
  'NODE_PATH',
]);
const CODE_LOADING_ENV_NAME = /^(?:DYLD_|BASH_FUNC_|GIT_CONFIG_KEY_|GIT_CONFIG_VALUE_|npm_config_(?:script_shell|node_options|userconfig|globalconfig)$)/i;
const SAFE_NODE_OPTION = /^(?:--max-old-space-size=\d+|--max-semi-space-size=\d+|--dns-result-order=(?:ipv4first|verbatim|ipv6first)|--no-warnings|--no-deprecation)$/;

export function checkSafeEnvAssignments(assignments, preset) {
  if (preset === 'full' || !assignments?.length) return;
  for (const pair of assignments) {
    const eq = pair.indexOf('=');
    const name = eq < 0 ? pair : pair.slice(0, eq);
    const key = envName(name);
    const value = eq < 0 ? '' : pair.slice(eq + 1);
    if (key === 'NODE_OPTIONS') {
      const tokens = value.trim() ? value.trim().split(/\s+/) : [];
      if (tokens.some((t) => !SAFE_NODE_OPTION.test(t))) {
        throw new Error(`env ${name} can load or run code outside the ${preset} preset. Nothing ran. Keep NODE_OPTIONS to memory/warning flags (such as --max-old-space-size=4096), or switch to Full in the control panel, section 6.`);
      }
      continue;
    }
    if (CODE_LOADING_ENV.has(key) || CODE_LOADING_ENV_NAME.test(name)) {
      throw new Error(`env ${name} can make a command load or run arbitrary code outside the ${preset} preset. Nothing ran. Drop ${name} from the command, or switch to Full in the control panel, section 6.`);
    }
  }
}

const shortFlag = (args, letters) => args.some((a) => /^-[^-]/.test(a) && [...letters].some((l) => a.includes(l)));
const beforeDashes = (args) => (args.includes('--') ? args.slice(0, args.indexOf('--')) : args);
const operands = (args) => {
  const cut = args.indexOf('--');
  return [...beforeDashes(args).filter((a) => !a.startsWith('-')), ...(cut < 0 ? [] : args.slice(cut + 1))];
};
const withoutValuesOf = (flag, args) => args.filter((_, i) => !flag.test(args[i - 1] ?? ''));

// Which rows of protected-places.js refuse each delete kind.
const ROWS = { folder: [0, 1, 3, 4, 6, 8], inside: [0, 1, 3, 8], mirror: [0, 1, 3, 6], file: [1], rights: [1] };
// Names Git keeps its history under; a search that can match one can destroy the repository it runs in.
const GIT_NAMES = ['.git', 'HEAD', 'config', 'index', 'packed-refs', 'objects', 'refs', 'pack-1.pack', 'pack-1.idx'];
const SYSTEM_FOLDERS = ['/usr', '/etc', '/bin', '/sbin', '/System', '/Library'];
const isSystemFolder = (p) => {
  const q = p.replace(/\/+\*?$/, '') || '/';
  return q === '/' || q === '/var' || SYSTEM_FOLDERS.some((s) => q === s || q.startsWith(`${s}/`));
};
const isFarRoot = (p, home) => {
  const q = path.posix.normalize(`${p}/`).slice(0, -1);
  return q === '' || q === home || /^(?:~|\$\{?HOME\}?|\/[^/]*|\/(?:home|Users)\/[^/]+)$/.test(q);
};

const REMOTE_PATH = /^(?:[^/:]{2,}:{1,2}|rsync:\/\/[^/]+\/)(.*)$/;
const removal = (args) => {
  const flags = beforeDashes(args);
  const named = operands(args);
  const recursive = shortFlag(flags, 'rR') || flags.some((a) => /^--r/.test(a));
  if (flags.some((a) => a.startsWith('--no-preserve-root'))) return [{ target: '/', as: 'folder' }];
  if (!named.length && (recursive || shortFlag(flags, 'f') || flags.includes('--force'))) return [{ target: null, as: 'folder' }];
  return named.map((target) => ({ target, as: recursive ? 'folder' : 'file' }));
};
const rights = (args) => (shortFlag(beforeDashes(args), 'R') || args.includes('--recursive') ? operands(args).slice(1).map((target) => ({ target, as: 'rights' })) : []);

// The names a `find` is limited to when it reaches its delete, or null when something without a name can get there too.
function namesSearched(before) {
  const starts = findStarts(before);
  const tests = before.filter((_, i) => !starts.some(({ at, end }) => i >= at && i <= end));
  if (tests.some((a, i) => /^(?:!|-not)$/.test(a) && tests[i + 1] === '(')) return null;
  const branches = [[]];
  for (const a of tests) if (/^(?:-o|-or|,)$/.test(a)) branches.push([]); else if (!/^[()]$/.test(a)) branches.at(-1).push(a);
  // Without brackets only the last `-o` branch leads to the delete.
  const leading = tests.includes('(') ? branches : branches.slice(-1);
  const names = leading.map((branch) => branch.flatMap((a, i) => (/^-i?name$/.test(a) && !/^(?:!|-not)$/.test(branch[i - 1]) ? [branch[i + 1] ?? ''] : [])));
  return names.every((list) => list.length) ? names.flat() : null;
}

const DELETES = {
  rm: removal,
  rimraf: (args) => operands(args).map((target) => ({ target, as: 'folder' })),
  unlink: (args) => operands(args).map((target) => ({ target, as: 'file' })),
  chmod: rights,
  chown: rights,
  find(args) {
    const { from, tests } = splitFind(args);
    const roots = from.filter((a) => !a.startsWith('-'));
    const removals = findStarts(tests).filter(({ argv }) => FIND_REMOVES.test(stem(argv[0] ?? '')));
    const acts = [...removals.map(({ at }) => at), ...tests.flatMap((a, i) => (a === '-delete' ? [i] : []))];
    if (!acts.length) return [];
    const names = acts.flatMap((at) => namesSearched(tests.slice(0, at)) ?? [null]);
    const isNamed = names.every((n) => n !== null && !GIT_NAMES.some((git) => patternTest(n).test(git)));
    const takesFolders = removals.some(({ argv: [bin, ...rest] }) => removal(rest).some(({ as }) => as === 'folder') || stem(bin) === 'rimraf');
    if (isNamed && names.every((n) => isBuildOutput(n) || (!takesFolders && !/[*?[]/.test(n)))) return [];
    return (roots.length ? roots : ['.']).map((target) => ({ target, as: isNamed ? 'inside' : 'folder', isSearch: true }));
  },
  mv(args) {
    const flag = args.findIndex((a) => /^(?:-t|--target-directory)$/.test(a));
    const named = operands(flag < 0 ? args : args.filter((_, i) => i !== flag && i !== flag + 1));
    const into = flag < 0 ? named.pop() : args[flag + 1];
    return into === undefined ? [] : named.map((target) => ({ target, as: 'folder', into: [into] }));
  },
  rsync(given) {
    const args = withoutValuesOf(/^(?:--(?:exclude|include|filter|exclude-from|include-from|files-from|rsh|rsync-path|log-file|backup-dir|partial-dir|temp-dir|compare-dest|link-dest|copy-dest|chmod|chown|bwlimit|max-size|min-size|max-delete|timeout|port|password-file|out-format|info|suffix)|-[a-zA-Z]*[efBMT])$/, given);
    if (!args.some((a) => /^--del/.test(a)) || shortFlag(args, 'n') || args.includes('--dry-run')) return [];
    const named = operands(args);
    const into = named.pop() ?? '';
    const far = REMOTE_PATH.exec(into);
    if (far) return [{ target: far[1] || '~', as: 'mirror', remote: true }];
    // `dir/` and `.` copy their contents, so several of them share one target.
    const contents = named.filter((source) => /[\\/]\.?$/.test(source) || source === '.');
    return [
      ...(contents.length ? [{ target: into, as: 'mirror', sources: contents }] : []),
      ...named.filter((source) => !contents.includes(source)).map((source) => ({ target: path.join(into, path.basename(source)), as: 'mirror', sources: [source] })),
    ];
  },
};
const deletesOf = ([bin, ...args]) => DELETES[stem(bin)]?.(args) ?? [];

// The words the program works with; expanding what a shell expanded already changes nothing.
function wordsReceived(argv, ctx) {
  const [bin, ...args] = argv;
  if (!expandsWildcards(stem(bin))) return argv;
  // The patterns of a `find` test say more unexpanded.
  const { from, tests } = stem(bin) === 'find' ? splitFind(args) : { from: args, tests: [] };
  return [bin, ...from.flatMap((a) => expandPattern(atHome(a, ctx), ctx)), ...tests];
}

// Everything a command starts and deletes, its own inline code and script files included. Starts nothing.
function readCommand(call, { home, temp, cwd, read, list }) {
  const started = [];
  const found = [];
  const unread = [];
  const hidden = { target: UNKNOWN, as: 'folder', hidden: true };
  const direct = call.map((a) => a.replace(/^(?:~|\$HOME|\$\{HOME\})(?=[\\/]|$)/, home));
  try {
    walk(direct, { home, temp, cwd, ...(read && { read }), ...(list && { list }) }, {
      call: (argv, ctx, given) => {
        started.push({ calls: [given, argv], ctx });
        for (const d of deletesOf(wordsReceived(argv, ctx))) found.push({ ...d, ctx });
      },
      remove: ({ paths, folders }, ctx) => { for (const target of paths) found.push({ target, as: folders ? 'folder' : 'file', ctx }); },
      move: ({ paths, into }, ctx) => { for (const target of paths) found.push({ target, as: 'folder', into, ctx }); },
      hidden: (ctx) => found.push({ ...hidden, ctx }),
      unread: (from) => unread.push(from),
    });
  } catch (e) {
    if (NAMES_DELETE.test(call.join(' '))) found.push({ ...hidden, ctx: { cwd, from: { inline: true } } });
    else unread.push({ inline: false, error: e.message });
  }
  return { started, found, unread };
}

function judgeDeletes(found, { home, places }) {
  const looked = new Map();
  const holdsUnsavedWork = unsavedWorkReader();
  const look = (at, { inside = false, keepUnsaved = false }) => {
    const key = `${inside} ${keepUnsaved} ${at}`;
    if (!looked.has(key)) looked.set(key, judge(at, places, { inside, ...(keepUnsaved && { holdsUnsavedWork }) }));
    return looked.get(key);
  };
  const placeOf = (named, ctx) => {
    const p = nativePath(named, ctx);
    return path.isAbsolute(p) ? p : ctx.cwd === null ? null : path.join(ctx.cwd, p);
  };
  const knownPart = (p) => (p.includes(UNKNOWN) ? p.slice(0, p.indexOf(UNKNOWN)) : null);
  const knownFolder = (p) => { const known = knownPart(p); return known === null ? p : known.slice(0, Math.max(known.lastIndexOf('/'), known.lastIndexOf(path.sep)) + 1); };
  const moved = [];

  return found.map(({ target: named, as, remote, into, sources, ctx, ...d }) => {
    const target = named && ctx.cwd?.includes(OWN_FOLDER) && !path.isAbsolute(named) ? path.join(ctx.cwd, named) : named;
    const out = (verdict, more) => ({ verdict, target, from: ctx.from, ...d, ...more });
    const lookInside = (at) => look(at, { inside: true });
    // A script file of the project may clear what it writes itself, unsaved or not.
    const lookWhole = (at) => look(at, { keepUnsaved: ctx.from.inline && (as === 'folder' || as === 'mirror') });
    if (target === null) return out('refused', { row: 1, at: '(no path)', why: 'empty' });
    const known = knownPart(target);
    if (remote || ctx.remote) {
      if (into) return out('free', { row: 0 });
      if (known !== null) return out(as === 'file' || isBuildOutput(path.basename(target)) || known ? 'free' : 'unreadable');
      return isFarRoot(target, home) ? out('refused', { row: 1, at: target, why: 'far' }) : out('free', { row: 0 });
    }
    if (as === 'rights') {
      if (known !== null) return out('free', { row: 0 });
      if (isSystemFolder(target)) return out('refused', { row: 1, at: target, why: 'system' });
    }
    // An empty name deletes nothing: `rm ''` and rmSync('') both fail.
    if (target === '' || (into && known !== null)) return out('free', { row: 0 });
    if (as !== 'file' && /^\.\.[\\/]?$/.test(target)) return out('refused', { row: 1, at: target, why: 'parent' });
    const isOutput = isBuildOutput(path.basename(target));
    if (known !== null && isOutput) return out('free', { row: 5 });
    // A loop over a folder's entries, or `rm -f dir/*`: the folder is known, and a loop hides which entries it takes.
    const isEach = path.basename(target) === EACH_ENTRY;
    if (!into && (isEach || (as === 'file' && /[\\/]\.$/.test(target)))) {
      const dir = knownFolder(target.slice(0, isEach ? -EACH_ENTRY.length : -1) || './');
      const at = dir ? placeOf(dir, ctx) : null;
      if (at === null) return out('unreadable');
      const whole = lookWhole(at);
      if (whole.free) return out('free', whole);
      const entry = lookInside(at);
      if (entry.free) return as === 'file' ? out('free', entry) : out('unreadable', { ...whole, isSearch: true });
      return out(isEach && whole.row !== 1 && entry.row === 8 ? 'unreadable' : 'refused', { ...whole, isSearch: true });
    }
    const place = knownFolder(target);
    const full = place ? placeOf(place, ctx) : null;
    if (full === null) return as === 'file' || into || isOutput ? out('free', { row: 0 }) : out('unreadable');

    if (into) {
      const ends = into.map((p) => [p, placeOf(knownPart(p) ?? p, ctx)]).filter(([p, at]) => at && !p.startsWith(UNKNOWN)).map(([, at]) => at);
      moved.push({ full, ends: ends.flatMap((at) => [path.resolve(at), path.join(at, path.basename(full))]) });
      if (!ends.some((at) => isTemporary(at, places))) return out('free', { row: 0 });
      const v = lookWhole(full);
      return v.free ? out('free', v) : out('refused', { ...v, isMove: true });
    }

    const starred = known === null && ctx.depth === 1 && /[\\/]\*(?:\.app)?$/i.test(full);
    const v = (known !== null || as === 'inside' ? lookInside : lookWhole)(starred ? path.dirname(full) : full);
    if (starred && v.row !== 1 && !/[\\/]\*\.app$/i.test(full)) return out('free', { row: 0 });
    // Moved here earlier in the same command: what counts is the folder it was.
    const origin = as === 'folder' && moved.find(({ ends }) => ends.some((at) => at === path.resolve(full) || at.startsWith(`${path.resolve(full)}${path.sep}`)));
    if (origin && !lookWhole(origin.full).free) return out('refused', lookWhole(origin.full));
    if (as === 'mirror' && !v.free && [4, 8].includes(v.row)) {
      if (sources.some((source) => REMOTE_PATH.test(source))) return out('free', v);
      const { lost, all } = entriesOnlyIn(full, sources.map((source) => (source.includes(UNKNOWN) ? null : placeOf(source, ctx))), places);
      return lost * 2 > all ? out('refused', { ...v, lost, all }) : out('free', v);
    }
    // `root/$NAME` with an empty NAME is the root itself; in temp folders that costs nothing.
    if (known !== null && as === 'folder' && v.row !== 2 && known === place && !target.slice(known.length).replace(/[\0\\/*]/g, '')) {
      const whole = lookWhole(full);
      if (!whole.free) return out('unreadable', whole);
    }
    if (v.free || !ROWS[as].includes(v.row)) return out('free', v);
    if (known !== null && ![1, 3].includes(v.row)) return as === 'file' ? out('free', v) : out('unreadable', v);
    return out('refused', v);
  });
}

// ---- the four command-shape rules ----

const has = (args, long, letter) => beforeDashes(args).some((a) => a === long) || (letter ? shortFlag(beforeDashes(args), letter) : false);
const everything = (args) => operands(args).some((a) => /^(?:\.\/?|\*|:\/\*?|:\(top\)\.?)$/.test(a));

const UNCOMMITTED = {
  reset: (a) => a.includes('--hard'),
  clean: (given) => {
    const a = withoutValuesOf(/^(?:--exclude|-[a-zA-Z]*e)$/, given);
    return has(a, '--force', 'f') && !has(a, '--dry-run', 'n') && (shortFlag(a, 'dxX') || !operands(a).length || everything(a));
  },
  checkout: (a) => has(a, '--force', 'f') || everything(a),
  restore: (a) => everything(a) && (!has(a, '--staged', 'S') || has(a, '--worktree', 'W')),
  switch: (a) => has(a, '--force', 'f') || a.includes('--discard-changes'),
  stash: (a) => /^(?:clear|drop)$/.test(a[0]),
  rm: (a) => has(a, '--force', 'f') && everything(a) && !a.includes('--cached'),
  worktree: (a) => a[0] === 'remove' && has(a, '--force', 'f'),
};

function matchUncommitted([bin, ...args]) {
  if (stem(bin) !== 'git') return null;
  const { sub, rest } = gitCall(args);
  return Object.hasOwn(UNCOMMITTED, sub ?? '') && UNCOMMITTED[sub](rest) ? `git ${sub}${rest.length ? ` ${rest.join(' ')}` : ''}` : null;
}

function matchPublished([bin, ...args]) {
  const name = stem(bin);
  const words = operands(args);
  if (name === 'git') {
    const { sub, rest } = gitCall(args);
    if (sub === 'push' && (has(rest, '--force', 'f') || has(rest, '--delete', 'd') || rest.includes('--mirror') || operands(rest).some((a) => /^[+:]./.test(a)))) return `git push ${rest.join(' ')}`;
    if (sub === 'filter-branch' || sub === 'filter-repo') return `git ${sub}`;
    return null;
  }
  if (/^(?:npm|pnpm|yarn|bun)$/.test(name) && /^(?:un)?publish$/.test(words[0]) && !args.includes('--dry-run')) return `${name} ${words[0]}`;
  if (name === 'gh' && words[0] === 'release' && words[1] === 'delete') return 'gh release delete';
  return null;
}

const STORED = {
  docker: /^(?:volume (?:rm|remove|prune)\b|(?:system prune|compose .*\bdown)\b)/,
  'docker-compose': /\bdown\b/,
  kubectl: /\bdelete (?:namespaces?|ns)\b/,
  wrangler: /^(?:d1 delete|r2 bucket delete|kv[ :]namespace delete)\b/,
};
function matchStoredData([bin, ...args]) {
  const name = stem(bin);
  const said = operands(args).join(' ');
  if (name === 'dropdb') return 'dropdb';
  if (!STORED[name]?.test(said)) return null;
  const needsVol = /^(?:system|compose)\b/.test(said) || name === 'docker-compose';
  if (needsVol && !(args.includes('--volumes') || (!said.startsWith('system') && shortFlag(args, 'v')))) return null;
  return `${name} ${said}`;
}

const WHOLE_BINS = /^(?:mkfs(?:\..*)?|fdisk|parted|wipefs|shutdown|reboot|halt|poweroff|killall|sudo|su|doas)$/;
function matchGitConfig([bin, ...args]) {
  if (stem(bin) !== 'git') return null;
  const { sub, before } = gitCall(args);
  if (sub === 'config') return 'git config';
  return before.some((a) => /^(?:-c|--config-env)(?:=|$)/.test(a)) ? 'git -c / --config-env' : null;
}
function matchSystem([bin, ...args]) {
  const name = stem(bin);
  if (name === 'dd' && args.some((a) => /^of=(?:\/dev\/|\\\\\.\\)/i.test(a))) return 'dd of=<device>';
  if (name === 'diskutil' && (
    /^(?:erase|reformat|partitionDisk|secureErase|zeroDisk|randomDisk|splitPartition|mergePartitions)/i.test(args[0] ?? '')
    || (/^(?:apfs|ar|appleRAID|cs|coreStorage)$/i.test(args[0] ?? '') && /^(?:delete|erase)/i.test(args[1] ?? ''))
  )) return `diskutil ${args.slice(0, 2).join(' ')}`;
  return WHOLE_BINS.test(name) ? name : null;
}

// `inside`: what is looked for in inline code, where Git config gives nothing that the code cannot do itself. `remote`: also looked for behind `ssh`.
const RULE_CHECKERS = {
  'uncommitted-work': {
    match: matchUncommitted,
    why: 'discards uncommitted Git work',
    next: 'Use git reset --keep <commit>, name specific files, or commit first.',
  },
  published: {
    match: matchPublished,
    why: 'changes published history, packages, or releases',
    next: 'Use git push --force-with-lease, npm pack, or run it in a terminal.',
  },
  'stored-data': {
    match: matchStoredData,
    remote: true,
    why: 'deletes stored databases, volumes, or namespaces',
    next: 'Use the form that keeps stored data, or run it in a terminal.',
  },
  'whole-computer': {
    match: (call) => matchGitConfig(call) ?? matchSystem(call),
    inside: matchSystem,
    why: 'changes system disks, power, privileges, or Git config',
    next: 'The owner can run it in a terminal.',
  },
};

function refuse(what, next, id) {
  return new Error(`${what}. Nothing ran. ${next} [guard: ${id} · the owner can turn this rule off in the control panel, section 6]`);
}

function whereLabel(from) {
  if (!from) return '';
  if (from.file) return `${from.file}${from.line ? `:${from.line}` : ''} `;
  if (from.packed) return 'base64 code ';
  if (from.line) return `inline code line ${from.line} `;
  return '';
}

const PLACES = { home: 'your home folder', drive: 'a drive root', allowed: 'an allowed folder', listed: 'a folder you marked protected', system: 'a system folder', far: 'a remote root or home folder', parent: 'a parent folder', empty: 'an unnamed folder' };
const LIST_FIRST = 'Run the search without the delete to see its list, then delete those files by name.';

function formatDeleteRefusal(hit, now) {
  const where = whereLabel(hit.from);
  const target = hit.at ?? hit.target;
  const setAside = `move_file or mv to "${target}.deleted-${new Date(now).toISOString().slice(0, 10)}"`;
  const unsaved = hit.row === 4 ? 'holds changes Git has no copy of' : '';
  const keepUnsaved = `Rename it instead (${setAside}), or run git status in it and keep what that lists.`;
  if (hit.verdict === 'unreadable') {
    if (hit.isSearch) return refuse(`${where}deletes files in ${target} one by one, and which ones cannot be read before it runs${unsaved && `; that folder ${unsaved}`}`, unsaved ? keepUnsaved : LIST_FIRST, 'protected-folder');
    return refuse(`${where}${hit.hidden ? 'starts a command, or deletes something, that cannot be read before it runs' : 'deletes a folder whose path cannot be read before it runs'}`, "Write the command and the folder's path out, or delete the folder mkdtemp returned.", 'protected-folder');
  }
  if (hit.isMove) return refuse(`${where}moves ${target} into a temporary folder, where it is lost at the next cleanup`, `Rename it beside itself (${setAside}).`, 'protected-folder');
  if (hit.lost) return refuse(`${where}deletes ${hit.lost} of the ${hit.all} entries in ${target}: the source does not hold them`, 'Check that the source is the right folder, and run it without --delete first.', 'protected-folder');
  if (unsaved) return refuse(`${where}deletes ${hit.isSearch ? 'what it finds in ' : ''}${target}, which ${unsaved}`, keepUnsaved, 'protected-folder');
  if (hit.isSearch && hit.row !== 0) return refuse(`${where}deletes what it finds in ${target}${hit.row === 1 && PLACES[hit.why] ? ` (${PLACES[hit.why]})` : ''}`, LIST_FIRST, 'protected-folder');
  if (hit.row === 0) return refuse(`${where}targets ${target} (${hit.why})`, `Rename it instead (${setAside}), or the owner can run it in a terminal.`, 'protected-folder');
  if (hit.row === 1) {
    return refuse(`${where}would affect ${PLACES[hit.why] ?? 'a protected folder'} (${target})`, 'The owner can do this in a terminal.', 'protected-folder');
  }
  if (hit.row === 3) {
    const label = hit.why === 'history' ? 'Git history' : 'a Git repository';
    return refuse(`${where}deletes ${label} (${target})`, `Rename it (${setAside}) or use git worktree remove for a worktree.`, 'protected-folder');
  }
  if (hit.row === 6) {
    return refuse(`${where}deletes ${target}, which holds a repository (${hit.why})`, `Rename it (${setAside}), or remove each repository first.`, 'protected-folder');
  }
  if (hit.why === 'temp') return refuse(`${where}deletes the temporary folder itself (${target}), which running programs use`, 'Delete the folders you made in it by name.', 'protected-folder');
  return refuse(`${where}deletes ${target} (not temp, cache, build output, or inside a repository)`, `Rename it instead (${setAside}).`, 'protected-folder');
}

// Deduped per (file, line) per server start so a noisy test helper writes one line, not hundreds.
const loggedUnread = new Set();
function noteUnread(from, logFn) {
  const key = `${from?.file ?? '(command)'}:${from?.line ?? 0}:${from?.error ?? ''}`;
  if (loggedUnread.has(key)) return;
  loggedUnread.add(key);
  const detail = from?.file ? `${from.file}${from.line ? `:${from.line}` : ''}` : 'command text';
  logFn(`command guard: target not checked (${detail}${from?.error ? `: ${from.error}` : ''})`);
}

/**
 * Checks a parsed command (already allowlisted) against all active guard rules.
 * Throws on refusal; logs script-file unreadable targets once to security.log; returns nothing when allowed.
 */
export function checkCommand(call, {
  cwd = process.cwd(),
  guard = loadGuardSettings(),
  places,
  home = os.homedir(),
  temp = os.tmpdir(),
  now = Date.now(),
  log = logSecurity,
  read,
  list,
} = {}) {
  const off = new Set(guard?.off ?? []);
  const { started, found, unread } = readCommand(call, { home, temp, cwd, read, list });

  for (const [id, spec] of Object.entries(RULE_CHECKERS)) {
    if (off.has(id)) continue;
    for (const { calls, ctx } of started) {
      // A script file or package script is the project's own, and packed text may only be data.
      if (!ctx.from.inline || ctx.from.packed || (ctx.remote && !spec.remote)) continue;
      const match = ctx.depth > 1 && spec.inside ? spec.inside : spec.match;
      const hit = calls.map(match).find(Boolean);
      if (hit) throw refuse(`${whereLabel(ctx.from)}"${hit}" ${spec.why}`, spec.next, id);
    }
  }

  if (off.has('protected-folder')) return;

  const resolvedPlaces = places ?? placesOf({ home, temp, allowed: getRoots(), listed: guard?.protect ?? [], now });
  const deletes = judgeDeletes(found, { home, places: resolvedPlaces });

  const refused = deletes.find((d) => d.verdict === 'refused');
  if (refused) throw formatDeleteRefusal(refused, now);

  const inlineUnread = deletes.find((d) => d.verdict === 'unreadable' && d.from?.inline !== false);
  if (inlineUnread) throw formatDeleteRefusal(inlineUnread, now);

  for (const d of deletes) if (d.verdict === 'unreadable') noteUnread(d.from, log);
  for (const u of unread) noteUnread(u, log);
}
