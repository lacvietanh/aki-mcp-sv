// Which folders a delete may not take: the 8-row table in docs/feat/security.md § Command guard, first match wins. Looks at disk identity, times and folder lists, and asks `git status` for row 4; changes nothing.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { nativePath } from './command-forms.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const SCAN_CAP = 2000;
const GIT_TIMEOUT_MS = 5000;

const CACHES = { darwin: ['.cache', 'Library/Caches'], win32: ['.cache'] };
const TEMPS = { win32: ['~/AppData/Local/Temp'] };
const APP_DIRS = { darwin: ['/Applications', '~/Applications'] };
const BARE_ENTRIES = ['HEAD', 'objects', 'refs'];
const BUILD_OUTPUT = new Set([
  'node_modules', 'dist', 'build', 'target', 'coverage',
  '.venv', 'venv', '__pycache__', '.pytest_cache', '.mypy_cache', '.ruff_cache', '.tox',
  '.next', '.nuxt', '.output', '.svelte-kit', '.turbo', '.parcel-cache',
]);

const underHome = (home) => (dir) => (dir.startsWith('~/') ? path.join(home, dir.slice(2)) : dir);

export const isBuildOutput = (name) => BUILD_OUTPUT.has(String(name || '').toLowerCase());

export const DISK = {
  lstat: (p) => fs.lstatSync(p, { bigint: true, throwIfNoEntry: false }),
  realpath: (p) => fs.realpathSync.native(p),
  readdir: (p) => fs.readdirSync(p, { withFileTypes: true }),
};

export function placesOf({
  home = os.homedir(),
  platform = process.platform,
  temp = os.tmpdir(),
  temps = [temp, ...(TEMPS[platform] ?? ['/tmp', '/var/tmp']).map(underHome(home))],
  caches = (CACHES[platform] ?? ['.cache']).map((c) => path.join(home, c)),
  appDirs = (APP_DIRS[platform] ?? []).map(underHome(home)),
  allowed = [],
  listed = [],
  now = Date.now(),
  disk = DISK,
} = {}) {
  return { home, platform, temps, caches, appDirs, allowed, listed, now, disk };
}

const isGone = (e) => e.code === 'ENOENT' || e.code === 'ENOTDIR';
const parents = (p) => {
  const out = [p];
  for (let up = path.dirname(p); up !== p; up = path.dirname(p)) out.push(p = up);
  return out;
};

// Follow links on the way, never a link that is itself the target unless the path goes through it (`link/`, `link/.`).
function realTarget(target, { disk, platform, temps: [temp] }) {
  const normalized = nativePath(target, { platform, temp });
  const whole = /[\\/]\.{0,2}$/.test(normalized) || path.dirname(normalized) === normalized;
  try {
    return whole ? disk.realpath(normalized) : path.join(disk.realpath(path.dirname(normalized)), path.basename(normalized));
  } catch (e) {
    if (isGone(e)) return path.resolve(normalized);
    throw e;
  }
}

// Compare folders by disk identity (device + inode) so case, links and macOS firmlinks resolve to the same folder.
function identity(p, disk) {
  const st = disk.lstat(p);
  return st ? `${st.dev}:${st.ino}` : p.toLowerCase();
}

function lineage(p, disk) {
  let real = p;
  try { real = disk.realpath(p); } catch { /* absent: compared by path */ }
  return parents(real).map((q) => identity(q, disk));
}

// 'project': working tree/worktree/submodule with `.git`; 'history': bare repository.
const repositoryAt = (dir, disk) => (disk.lstat(path.join(dir, '.git')) ? 'project' : BARE_ENTRIES.every((n) => disk.lstat(path.join(dir, n))) ? 'history' : null);

export function holdsRepository(dir, disk, { freeOnCap = false } = {}) {
  const waiting = [dir];
  for (let looked = 0; waiting.length; looked += 1) {
    if (looked >= SCAN_CAP) return freeOnCap ? null : 'too many folders to look through';
    const at = waiting.shift();
    const entries = disk.readdir(at);
    const names = new Set(entries.map((e) => e.name));
    if (names.has('.git') || BARE_ENTRIES.every((n) => names.has(n))) return at;
    for (const entry of entries) {
      if (entry.isDirectory() && !isBuildOutput(entry.name)) waiting.push(path.join(at, entry.name));
    }
  }
  return null;
}

const isNew = (st, now) => [st.birthtimeMs, st.mtimeMs].every((t) => {
  const ms = Number(t);
  return Number.isFinite(ms) && ms > 0 && now - ms >= 0 && now - ms < DAY_MS;
});

const madeToday = (at, st, entries, { disk, now }) => isNew(st, now) && entries.every((e) => {
  const s = disk.lstat(path.join(at, e.name));
  return !s || isNew(s, now);
});

// Tells whether a folder holds changed or untracked files. Staged ones can be brought back from the index; ignored ones are not looked for. `core.fsmonitor` can name a program of the repository's own.
// One reader serves one command, whose folders share its time: the server answers nobody while git runs.
export function unsavedWorkReader(ms = GIT_TIMEOUT_MS) {
  const until = Date.now() + ms;
  return (dir) => {
    const left = until - Date.now();
    if (left <= 0) throw new Error('git status failed: out of time');
    return holdsUnsavedWork(dir, left);
  };
}

function holdsUnsavedWork(dir, timeout) {
  try {
    return execFileSync('git', ['--no-optional-locks', '-c', 'core.fsmonitor=false', '-C', dir, 'status', '--porcelain', '--untracked-files=normal', '--', '.'], { encoding: 'utf8', timeout, windowsHide: true, maxBuffer: 10 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] })
      .split('\n').some((line) => /^.[^ D]/.test(line));
  } catch (e) {
    throw new Error(`git status failed: ${e.stderr?.trim().split('\n')[0] || (e.code ?? `exit code ${e.status}`)}`);
  }
}

// Single named app bundle directly inside /Applications or ~/Applications (macOS only; patterns are judged as the parent folder).
function isInstalledAppBundle(at, places) {
  if (!places.appDirs?.length || !at.toLowerCase().endsWith('.app')) return false;
  const parentId = identity(path.dirname(at), places.disk);
  return places.appDirs.some((d) => identity(d, places.disk) === parentId);
}

const isBelow = (line, dirs, disk) => dirs.some((d) => line.includes(lineage(d, disk)[0]));

// A folder the computer or the owner clears without asking: temp or a cache, itself or anything in it, existing or not.
export function isTemporary(target, places) {
  const { disk } = places;
  try {
    let at = path.resolve(nativePath(target, { platform: places.platform, temp: places.temps[0] }));
    while (!disk.lstat(at) && path.dirname(at) !== at) at = path.dirname(at);
    return isBelow(lineage(at, disk), [...places.temps, ...places.caches], disk);
  } catch {
    return true; // cannot be looked at: judged as the stricter case
  }
}

// How many entries of `dir` are in none of `sources`; all of them when a source is unknown or cannot be read.
export function entriesOnlyIn(dir, sources, { disk }) {
  const held = disk.readdir(dir).map((e) => e.name);
  let kept = new Set();
  try { kept = new Set(sources.flatMap((source) => disk.readdir(source).map((e) => e.name))); } catch { /* nothing is known to stay */ }
  return { lost: held.filter((name) => !kept.has(name)).length, all: held.length };
}

const free = (row) => ({ free: true, row });
const kept = (row, at, why) => ({ free: false, row, at, why });

/**
 * Judges a delete target against the 8-row precedence table (first match wins).
 * `inside`: the delete takes something inside the folder rather than the folder itself.
 * `holdsUnsavedWork`: asked about a folder in a repository, which is protected while it holds work Git has no copy of.
 */
export function judge(target, places, { inside = false, holdsUnsavedWork = () => false } = {}) {
  const { disk } = places;
  try {
    const at = realTarget(target, places);
    // `at` already resolved ancestor symlinks and followed a trailing `/` or `/.`; keep a bare symlink's own identity so `rm <link>` removes only the link.
    const line = parents(at).map((q) => identity(q, disk));
    const own = line[0];

    // Row 1 (owner-listed): listed folder, every ancestor containing it, and everything below it (single files too).
    for (const dir of places.listed) {
      const listed = lineage(dir, disk);
      if (line.includes(listed[0])) return kept(1, at, 'listed');
      if (listed.includes(own) && !inside) return kept(1, at, 'listed');
    }

    const st = disk.lstat(at);
    // Row 1 (built-in): top of a drive, home, allowed folders, or any ancestor containing one.
    if (!inside) {
      const up = path.dirname(at);
      if (up === at) return kept(1, at, 'drive');
      for (const [why, dir] of [['home', places.home], ...places.allowed.map((d) => ['allowed', d])]) {
        if (lineage(dir, disk).includes(own)) return kept(1, at, why);
      }
      if (st?.isDirectory() && disk.lstat(up)?.dev !== st.dev) return kept(1, at, 'drive');
    }

    // Row 2: temp (entries inside temp only, never /tmp itself) and system cache folders.
    if (isBelow(line.slice(inside ? 0 : 1), places.temps, disk) || isBelow(line, places.caches, disk)) return free(2);

    // Non-directory targets (single files, symlinks, missing paths) are free after Row 1.
    if (!st?.isDirectory()) return free(0);

    if (!inside && isBelow([own], places.temps, disk)) return kept(8, at, 'temp');

    // Row 3: a repository (worktree/submodule/bare) or `.git` and everything inside it, regardless of age.
    if (at.split(path.sep).some((n) => n.toLowerCase() === '.git')) return kept(3, at, 'history');
    if (!inside && repositoryAt(at, disk)) return kept(3, at, 'project');

    // Row 5 (before Row 4's nested-repo scan so build output and single macOS app bundles never scan).
    if (!inside && (isBuildOutput(path.basename(at)) || isInstalledAppBundle(at, places))) return free(5);

    // Empty folders lose nothing.
    const entries = inside ? [] : disk.readdir(at);
    if (!inside && !entries.length) return free(0);

    // Row 4: inside a repository (home itself being one does not count) and holding no nested repository (cap is free only here).
    const aboveHome = lineage(places.home, disk);
    for (const dir of parents(at).slice(inside ? 0 : 1)) {
      if (aboveHome.includes(identity(dir, disk))) break;
      const kind = repositoryAt(dir, disk);
      if (kind) {
        if (kind === 'history') return kept(3, at, 'history');
        if (inside) return free(4);
        const nested = holdsRepository(at, disk, { freeOnCap: true });
        if (nested) return kept(6, at, nested);
        const isOutput = path.relative(dir, at).split(path.sep).some(isBuildOutput);
        return !isOutput && !madeToday(at, st, entries, places) && holdsUnsavedWork(at) ? kept(4, at, 'unsaved') : free(4);
      }
    }

    if (inside) return kept(8, at, 'inside');

    // Row 6: folder outside any repository that holds a repository (cap treated as holding one).
    const repository = holdsRepository(at, disk, { freeOnCap: false });
    if (repository) return kept(6, at, repository);

    // Row 7: folder and every direct entry created AND modified within 24 hours.
    if (madeToday(at, st, entries, places)) return free(7);

    // Row 8: everything else, at any depth.
    return kept(8, at, 'old');
  } catch (e) {
    return kept(0, target, `it could not be looked at: ${e.code ?? e.message}`);
  }
}
