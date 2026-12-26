// A chat's session file (ss): aki__akidevrule_context mints its path, the chat passes it back, and this module names, checks and ages it (docs/plan/done/ss-session-file.md D2-D5, D9-D12). Nothing here creates a file or a folder.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomInt } from 'node:crypto';
import { USER_DIR } from './userdata.js';
import { getRoots, containedIn } from './roots.js';

export const SS_DIR = path.resolve(USER_DIR, 'ss');
// D10: an ss this far behind an acting call is named in that call's result.
const SS_STALE_MS = 15 * 60_000;
// v2 D4, v2 P9: an /akiflow council room, <home>/.aki/agent-council/<project>/<YYYY.MM.DD-HHMM>-<slug>/, whose seat file <room>/<seat>.md is that chat's session file.
const COUNCIL_DIR = path.join(os.homedir(), '.aki', 'agent-council');
const ROOM_NAME = /^\d{4}\.\d{2}\.\d{2}-\d{4}-[a-z0-9-]+$/;
const SEAT_NAME = /^[a-z0-9-]+\.md$/;
// D2, D4, v2 D7: <YYYY.MM.DD-HHMM>-<label of at most LABEL_MAX>, plus a 3-character collision suffix.
const LABEL_MAX = 24;
const SS_NAME = new RegExp(`^\\d{4}\\.\\d{2}\\.\\d{2}-\\d{4}-[a-z0-9-]{1,${LABEL_MAX + 3}}\\.md$`);
const PROJECT_NAME = /^[A-Za-z0-9._-]+$/;
const AKI_DEV_SYNC_PROJECT = path.join('.akidevsync', 'project.json');

const random2 = () => randomInt(36 * 36).toString(36).padStart(2, '0');
const two = (n) => String(n).padStart(2, '0');
const sanitizeProject = (name) => (/^\.*$/.test(name) ? '_' : name.replace(/[^A-Za-z0-9._-]/g, '-'));

// ss-project-folder D1, D2: the nearest git working tree or Aki Dev Sync project at or under the root, else the working folder as Claude Code keys it, `_` only without a path.
export function projectKey(workingPath, workingRoot) {
  if (!workingPath) return '_';
  const real = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };
  const here = real(workingPath);
  const stop = workingRoot ? real(workingRoot) : null;
  for (let dir = here; stop; dir = path.dirname(dir)) {
    const rel = path.relative(stop, dir);
    if (rel.startsWith('..') || path.isAbsolute(rel)) break;
    const folder = gitWorkingTree(dir) ?? (fs.existsSync(path.join(dir, AKI_DEV_SYNC_PROJECT)) ? dir : null);
    if (folder) return sanitizeProject(path.basename(folder));
    if (rel === '') break;
  }
  return sanitizeProject(fs.statSync(here, { throwIfNoEntry: false })?.isFile() ? path.dirname(here) : here);
}

// A linked worktree's `.git` file names <repo>/.git/worktrees/<n>, whose `commondir` leads back to <repo>/.git; a submodule's has none, so it names itself.
function gitWorkingTree(dir) {
  const dotGit = path.join(dir, '.git');
  if (!fs.existsSync(dotGit)) return null;
  if (fs.statSync(dotGit).isDirectory()) return dir;
  try {
    const gitDir = path.resolve(dir, /^gitdir: (.+)$/m.exec(fs.readFileSync(dotGit, 'utf8'))[1].trim());
    const common = path.resolve(gitDir, fs.readFileSync(path.join(gitDir, 'commondir'), 'utf8').trim());
    return path.basename(common) === '.git' ? path.dirname(common) : dir;
  } catch {
    return dir;
  }
}

// D4, v2 D7: folded to ASCII and lowercased; spaces and underscores become `-`, other symbols drop (`P37·W8` → `p37w8`), at most LABEL_MAX characters, cut at the last whole word.
export function sanitizeLabel(label) {
  if (typeof label !== 'string') return '';
  return cutAtWord(label.normalize('NFKD').replace(/\p{M}/gu, '').replace(/[đĐ]/g, 'd').toLowerCase()
    .replace(/[\s_]+/g, '-').replace(/[^a-z0-9-]/g, '').replace(/-+/g, '-').replace(/^-|-$/g, ''));
}

function cutAtWord(label) {
  const head = label.slice(0, LABEL_MAX);
  if (label.length === head.length || label[LABEL_MAX] === '-') return head;
  const wordEnd = head.lastIndexOf('-');
  return wordEnd > 0 ? head.slice(0, wordEnd) : head;
}

// Minting writes no file yet, so this sole minting process (CLAUDE.md § Runtime, OAuth & session lifecycle) tracks handed-out paths to avoid same-minute collisions.
const minted = new Set();

// D2, D4: the local clock the owner reads; a name already taken or already minted gets 2 random base36 characters more.
export function mintSessionPath({ project, label, now = new Date(), dir = SS_DIR }) {
  const stamp = `${now.getFullYear()}.${two(now.getMonth() + 1)}.${two(now.getDate())}-${two(now.getHours())}${two(now.getMinutes())}`;
  const base = `${stamp}-${sanitizeLabel(label) || random2()}`;
  let file = path.join(dir, project, `${base}.md`);
  while (fs.existsSync(file) || minted.has(file)) file = path.join(dir, project, `${base}-${random2()}.md`);
  minted.add(file);
  return file;
}

// D5: the absolute ss path when p is one (directly under <data dir>/ss/<project>/, an ss name, no `..`), else null. pathApi lets a test check Windows paths on any OS.
export function acceptSessionPath(p, { dir = SS_DIR, pathApi = path } = {}) {
  if (typeof p !== 'string' || !pathApi.isAbsolute(p) || p.split(/[\\/]/).includes('..')) return null;
  const file = pathApi.resolve(p);
  const project = pathApi.basename(pathApi.dirname(file));
  const parent = pathApi.dirname(pathApi.dirname(file));
  const root = pathApi.resolve(dir);
  const sameDir = pathApi.sep === '\\' ? parent.toLowerCase() === root.toLowerCase() : parent === root;
  return sameDir && PROJECT_NAME.test(project) && !/^\.+$/.test(project) && SS_NAME.test(pathApi.basename(file)) ? file : null;
}

// v2 P9: the room a path sits in when it is inside a council room, else null.
function councilRoomOf(p, { dir = COUNCIL_DIR, pathApi = path } = {}) {
  if (typeof p !== 'string' || !pathApi.isAbsolute(p) || p.split(/[\\/]/).includes('..')) return null;
  const rel = pathApi.relative(pathApi.resolve(dir), pathApi.resolve(p));
  const [project, room] = rel.split(/[\\/]/);
  if (!room || rel.startsWith('..') || pathApi.isAbsolute(rel) || !PROJECT_NAME.test(project) || !ROOM_NAME.test(room)) return null;
  return pathApi.join(pathApi.resolve(dir), project, room);
}

// v2 D4, v2 P9: the absolute seat file when p is one (directly inside a council room), else null.
export function acceptSeatPath(p, { dir = COUNCIL_DIR, pathApi = path } = {}) {
  const room = councilRoomOf(p, { dir, pathApi });
  const file = room && pathApi.resolve(p);
  return file && pathApi.dirname(file) === room && SEAT_NAME.test(pathApi.basename(file)) ? file : null;
}

// The file a chat passes as ss=: its ss, or its seat file in a council session.
export const acceptChatFile = (p) => acceptSessionPath(p) ?? acceptSeatPath(p);

// v2 D1, D2: the frontmatter keys and headings a new ss is expected to carry.
const SHAPE_KEYS = ['status', 'repo', 'chat', 'started', 'parent', 'successor', 'room', 'plan', 'transcript'];
const SHAPE_HEADINGS = ['Now', 'Asked', 'Next', 'Decisions', 'Open', 'Files', 'Log'];
const SHAPE_LINE = /^ss file written: .* · shape(?: (ok)|: missing ([^·]+?))(?: · .*)?$/m;
// Past this an ss is cut short on some web clients, so the write line says so (pinned note task-1797164670766 (b)).
const SS_SIZE_WARN = 35 * 1024;
// An Open bullet that says nothing is open, or is ticked off (`[x]`, a `DONE` marker, not a word such as "Done criteria"), is not an open item.
const CLOSED_ITEM = /^(?:\[x\]|done(?:\s*$|\s*[(:—–-])|\(none\)$|none$|không có$|—$|-$)/i;
const ASKED_PLACEHOLDER = /^(?:none|\(none\)|n\/a|na|không có|[-*—–]+)$/i;
const BULLET = /^\s*[-*]\s+(.*\S)\s*$/;
const WORD_CHAR = /[\p{L}\p{N}_]/u;

// v2 D6: what an ss lacks of the frontmatter keys and headings, as written (`status`, `## Now`); empty when it has them all. A v1 file is reported, never refused.
export function shapeOf(text) {
  const lines = String(text).replace(/\r\n/g, '\n').split('\n');
  const close = lines[0] === '---' ? lines.indexOf('---', 1) : -1;
  const keys = new Set(lines.slice(1, close < 0 ? 1 : close).map((l) => /^([a-z]+):/.exec(l)?.[1]));
  const heads = new Set(lines.map((l) => /^## (.*\S)\s*$/.exec(l)?.[1]));
  return [...SHAPE_KEYS.filter((k) => !keys.has(k)), ...SHAPE_HEADINGS.filter((h) => !heads.has(h)).map((h) => `## ${h}`)];
}

// The frontmatter value of `parent`, or null when there is none (`null`, `~`, empty).
function parentOf(text) {
  const lines = String(text).replace(/\r\n/g, '\n').split('\n');
  const close = lines[0] === '---' ? lines.indexOf('---', 1) : -1;
  const raw = lines.slice(1, close < 0 ? 1 : close).map((l) => /^parent:\s*(.*?)\s*$/.exec(l)?.[1]).find((v) => v !== undefined);
  const value = raw?.replace(/^(['"])(.*)\1$/, '$2');
  return value && !/^(?:null|~|none|-)$/i.test(value) ? value : null;
}

// The open bullets under `## Open`, without their marker and checkbox.
function openItems(text) {
  const items = [];
  let inOpen = false;
  for (const line of String(text).replace(/\r\n/g, '\n').split('\n')) {
    const head = /^## (.*\S)\s*$/.exec(line)?.[1];
    if (head !== undefined) { inOpen = head === 'Open'; continue; }
    const item = inOpen && BULLET.exec(line)?.[1];
    if (!item || CLOSED_ITEM.test(item)) continue;
    items.push(item.replace(/^\[ \]\s*/, ''));
  }
  return items;
}

// True when the item stands in the bullet as whole words, so `ship` is not carried by `shipped`.
function namesItem(bullet, item) {
  for (let at = bullet.indexOf(item); at >= 0; at = bullet.indexOf(item, at + 1)) {
    const before = bullet[at - 1];
    const after = bullet[at + item.length];
    if (!(before && WORD_CHAR.test(before)) && !(after && WORD_CHAR.test(after))) return true;
  }
  return false;
}

// The parent's open items no bullet of this file names: reads the parent, never writes it, and names one it cannot read.
function parentNote(text) {
  const parent = parentOf(text);
  if (!parent) return null;
  const file = acceptChatFile(parent);
  if (!file) return 'parent is not an ss path';
  let parentText;
  try {
    parentText = fs.readFileSync(file, 'utf8');
  } catch (e) {
    return e.code === 'ENOENT' ? 'parent missing' : 'parent unreadable';
  }
  const bullets = String(text).replace(/\r\n/g, '\n').split('\n').map((line) => BULLET.exec(line)?.[1]).filter(Boolean);
  const dropped = openItems(parentText).filter((item) => !bullets.some((bullet) => namesItem(bullet, item))).length;
  return dropped ? `parent open: ${dropped} item(s) not in this ss` : null;
}

// True when `## Asked` contains at least one non-empty, non-placeholder line before the next `## ` heading.
function hasAskedContent(text) {
  let inAsked = false;
  for (const line of String(text).replace(/\r\n/g, '\n').split('\n')) {
    const head = /^## (.*\S)\s*$/.exec(line)?.[1];
    if (head !== undefined) {
      if (inAsked) break;
      inAsked = head === 'Asked';
      continue;
    }
    if (!inAsked) continue;
    const body = line.trim().replace(/^(?:[-*]|\d+\.)\s*/, '').trim();
    if (body && !ASKED_PLACEHOLDER.test(body)) return true;
  }
  return false;
}

// v2 D6: write-time facts on the file just written (shape, then optional asked-empty, >35 KB size, and dropped parent open items).
export function shapeNote(text) {
  const missing = shapeOf(text);
  const notes = [missing.length ? `shape: missing ${missing.join(', ')}` : 'shape ok'];
  if (!missing.includes('## Asked') && !hasAskedContent(text)) notes.push('asked empty');
  const bytes = Buffer.byteLength(String(text), 'utf8');
  if (bytes > SS_SIZE_WARN) notes.push(`size: ${(bytes / 1024).toFixed(1)} KB (> 35 KB — move old log to the side folder)`);
  const parent = parentNote(text);
  if (parent) notes.push(parent);
  return notes.join(' · ');
}

// v2 D6: the call log's `ssShape`, read back from that same result line (no file read): `ok`, how many pieces were missing, or undefined when the result carries no shape.
export function shapeFromResult(text) {
  const m = typeof text === 'string' ? SHAPE_LINE.exec(text) : null;
  return m ? (m[1] ? 'ok' : m[2].split(', ').length) : undefined;
}

// D11: whole minutes since the file was last written, -1 when it does not exist, null when it cannot be read (the tool call it trails has already run).
export function ssAgeMinutes(file, now = Date.now()) {
  let stat;
  try { stat = fs.statSync(file, { throwIfNoEntry: false }); } catch { return null; }
  return stat ? Math.max(0, Math.floor((now - stat.mtimeMs) / 60_000)) : -1;
}

// D10: the line an acting call that names its ss ends with, or null while the file is current. A fact about a file, never an order (F6).
export function staleLine(ss, now = Date.now()) {
  const file = acceptChatFile(ss);
  if (!file) return 'ss: not an ss path, ignored';
  const age = ssAgeMinutes(file, now);
  if (age === null) return null;
  if (age < 0) return `ss: ${file} · not created yet`;
  return age * 60_000 >= SS_STALE_MS ? `ss: ${file} · last written ${age} min ago` : null;
}

// D5: the ss a context call returns: the ss or seat file passed in (kept, or moved: ss-project-folder D3), none in a council room (v2 P9), else a new one; `unavailable` per F8.
export function sessionFor({ ss, label, workingPath, workingRoot, now = new Date() }) {
  if (!getRoots().some((root) => containedIn(SS_DIR, root))) {
    return { path: null, state: 'unavailable', line: `ss: unavailable · ${path.resolve(USER_DIR)} is outside the allowed folders; add it under Folders in the panel` };
  }
  const given = typeof ss === 'string' && ss !== '';
  const kept = given ? acceptChatFile(ss) : null;
  const project = projectKey(workingPath, workingRoot);
  if (kept) return keep(kept, project);
  const room = councilRoomOf(workingPath);
  if (room) return { path: null, state: 'council', line: `ss: none minted · ${room} is a council room; its seat file is this chat's ss` };
  const file = mintSessionPath({ project, label, now });
  if (given) return { path: file, state: 'ignored', line: `ss: ${file} · new (the ss given was ignored: not an ss path)` };
  return { path: file, state: 'new', line: `ss: ${file} · new · ${folderNote(file)}` };
}

const folderNote = (file) => `folder ${fs.existsSync(path.dirname(file)) ? 'ready' : 'missing'}`;

// ss-project-folder D3: an ss not created yet is no session yet, so it follows the project of a later working path, with its minute and label.
function keep(file, project) {
  const from = path.basename(path.dirname(file));
  const created = fs.existsSync(file);
  if (created || project === '_' || project === from || !acceptSessionPath(file)) return { path: file, state: 'kept', line: `ss: ${file} · kept${created ? '' : ' · not created yet'}` };
  const [, y, mo, d, h, mi, label] = /^(\d{4})\.(\d{2})\.(\d{2})-(\d{2})(\d{2})-(.+)\.md$/.exec(path.basename(file));
  const moved = mintSessionPath({ project, label, now: new Date(+y, mo - 1, +d, +h, +mi) });
  return { path: moved, state: 'moved', line: `ss: ${moved} · moved from ${from}, not created yet · ${folderNote(moved)}` };
}
