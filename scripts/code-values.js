// What an expression in JavaScript, Python, AppleScript or awk text can be, read from the text alone (docs/feat/security.md § Command guard). Runs nothing.
import path from 'node:path';
import { tempNames } from './command-forms.js';

export const UNKNOWN = '\0'; // part of a value known only at run time
export const UNKNOWN_ARGS = '\0*'; // arguments whose number and text are known only at run time
export const OWN_FOLDER = `own-${UNKNOWN}`; // last name of a folder the same code creates
export const EACH_ENTRY = `${UNKNOWN}each`; // last name of a path that stands for every entry of a folder, one after another
// A folder that can be worked in although its name is not known: one the same code creates counts.
export const isKnownFolder = (v) => !v.replaceAll(OWN_FOLDER, '').includes(UNKNOWN);
const MAX_VALUES = 64;
const MAX_BINDINGS_BACK = 50;
const MAX_CALL_SEARCHES = 200;
const MAX_NESTING = 60;

const LINE_COMMENT = { js: '//', py: '#', awk: '#', osa: '--' };
const REGEX_AFTER_WORD = /(?:^|[^\w$.])(?:return|typeof|case|in|of|delete|void|throw|new|do|else|instanceof|yield|await)$/;
const blank = (s) => s.replace(/[^\n]/g, ' ');

// Two copies of the text, same length: `text` without comments, `mask` also without string and regex interiors. Structure is found in the mask, values are read from the text.
export function sourceOf(lang, raw) {
  const text = [];
  const mask = [];
  let copied = 0;
  const put = (a, b, shown, structure) => {
    text.push(raw.slice(copied, a), shown);
    mask.push(raw.slice(copied, a), structure);
    copied = b;
  };
  const hideComment = (a, b) => put(a, b, blank(raw.slice(a, b)), blank(raw.slice(a, b)));
  const hideString = (a, b) => put(a, b, raw.slice(a, b), blank(raw.slice(a, b)));
  const until = (i, stop) => {
    while (i < raw.length && !stop(i)) i += raw[i] === '\\' ? 2 : 1;
    return Math.min(i, raw.length);
  };
  const holes = [];
  let depth = 0;
  let last = -1;
  const template = (i) => {
    const e = until(i, (j) => raw[j] === '`' || raw.startsWith('${', j));
    hideString(i, e);
    if (raw[e] !== '$') return e + 1;
    holes.push(depth);
    return e + 2;
  };
  const regexEnd = (i) => {
    const operand = last >= 0 && /[\w$)\]}"'`]/.test(raw[last]) && !REGEX_AFTER_WORD.test(raw.slice(Math.max(0, last - 11), last + 1));
    if (operand) return -1;
    let set = false;
    for (let j = i + 1; j < raw.length && raw[j] !== '\n'; j += 1) {
      if (raw[j] === '\\') j += 1;
      else if (raw[j] === '[') set = true;
      else if (raw[j] === ']') set = false;
      else if (raw[j] === '/' && !set) return j;
    }
    return -1;
  };
  for (let i = 0; i < raw.length;) {
    const c = raw[i];
    if (/\s/.test(c)) { i += 1; continue; }
    if (raw.startsWith(LINE_COMMENT[lang], i)) {
      const e = raw.indexOf('\n', i);
      hideComment(i, e < 0 ? raw.length : e);
      i = copied;
      continue;
    }
    if (lang === 'js' && raw.startsWith('/*', i)) {
      const e = raw.indexOf('*/', i + 2);
      hideComment(i, e < 0 ? raw.length : e + 2);
      i = copied;
      continue;
    }
    const from = i;
    if (c === '`' && lang === 'js') {
      i = template(i + 1);
    } else if (c === '"' || (c === "'" && (lang === 'js' || lang === 'py'))) {
      const q = lang === 'py' && raw.startsWith(c.repeat(3), i) ? c.repeat(3) : c;
      const oneLine = q.length === 1 && (lang === 'js' || lang === 'py');
      const e = until(i + q.length, (j) => raw.startsWith(q, j) || (oneLine && raw[j] === '\n'));
      hideString(i + q.length, e);
      i = raw.startsWith(q, e) ? e + q.length : e;
    } else if (c === '/' && (lang === 'js' || lang === 'awk') && regexEnd(i) > 0) {
      const e = regexEnd(i) + 1;
      put(i, e, raw.slice(i, e), `"${' '.repeat(e - i - 2)}"`);
      i = e;
    } else if (c === '}' && holes.at(-1) === depth) {
      holes.pop();
      i = template(i + 1);
    } else {
      if ('([{'.includes(c)) depth += 1; else if (')]}'.includes(c)) depth -= 1;
      i += 1;
    }
    last = Math.max(from, i - 1);
  }
  put(raw.length, raw.length, '', '');
  return withBrackets({ lang, text: text.join(''), mask: mask.join('') });
}

function withBrackets(s) {
  const size = s.mask.length;
  s.close = new Int32Array(size).fill(size);
  s.open = new Int32Array(size).fill(-1);
  s.within = new Int32Array(size).fill(-1);
  const waiting = [];
  for (let i = 0; i < size; i += 1) {
    s.within[i] = waiting.at(-1) ?? -1;
    if ('([{'.includes(s.mask[i])) waiting.push(i);
    else if (')]}'.includes(s.mask[i]) && waiting.length) { const o = waiting.pop(); s.close[o] = i; s.open[i] = o; }
  }
  // Where the statement around each position ends: the next separator at the same depth.
  s.end = new Int32Array(size + 1).fill(size);
  for (let i = size - 1; i >= 0; i -= 1) s.end[i] = ';\n,)]}'.includes(s.mask[i]) ? i : '([{'.includes(s.mask[i]) ? s.end[Math.min(s.close[i] + 1, size)] : s.end[i + 1];
  return s;
}

// ---- expressions: a range [a, b) of one source ----

const isSpace = (c) => c === ' ' || c === '\n' || c === '\t' || c === '\r';
export function range(s, a = 0, b = s.mask.length) {
  while (a < b && isSpace(s.text[a])) a += 1;
  while (b > a && isSpace(s.text[b - 1])) b -= 1;
  return { s, a, b };
}
export const textOf = (e) => e.s.text.slice(e.a, e.b);
const maskOf = (e) => e.s.mask.slice(e.a, e.b);
export const isEmpty = (e) => e.a >= e.b;

function split(e, seps) {
  const out = [];
  let from = e.a;
  for (let i = e.a; i < e.b; i += 1) {
    if ('([{'.includes(e.s.mask[i])) { i = e.s.close[i]; continue; }
    const sep = seps.find((x) => e.s.mask.startsWith(x, i));
    if (sep) { out.push(range(e.s, from, i)); i += sep.length - 1; from = i + 1; }
  }
  return [...out, range(e.s, Math.min(from, e.b), e.b)];
}

export const statement = (s, from) => range(s, from, s.end[Math.min(from, s.mask.length)]);

export const argsOf = (s, open) => split(range(s, open + 1, s.close[open]), [',']).filter((e) => !isEmpty(e));
export const skipSpace = (s, i) => { while (isSpace(s.mask[i])) i += 1; return i; };

// Where the value that ends just before `end` starts: `a.b(c)[d]` in front of `.name`.
export function receiverStart(s, end) {
  let i = end;
  for (;;) {
    if (i > 0 && ')]'.includes(s.mask[i - 1]) && s.open[i - 1] >= 0) i = s.open[i - 1];
    else if (i > 0 && /[\w$.]/.test(s.mask[i - 1])) i -= 1;
    else if (i > 0 && /["'`]/.test(s.mask[i - 1]) && (i === end || s.text[i - 1] === '/')) { const q = s.mask.lastIndexOf(s.mask[i - 1], i - 2); if (q < 0) return i; i = q; } else return i;
  }
}

export const keyword = (e) => /^([A-Za-z_]\w*)\s*=(?!=)\s*/.exec(maskOf(e));
export const withoutKeyword = (e) => { const k = keyword(e); return k ? range(e.s, e.a + k[0].length, e.b) : e; };

const every = (lists, join) => {
  let all = null;
  for (const list of lists) {
    all = all === null ? list : all.flatMap((a) => list.map((v) => join(a, v)));
    if (all.length > MAX_VALUES) return [UNKNOWN];
  }
  return all?.length ? all : [UNKNOWN];
};
const joinPath = (a, b) => (path.isAbsolute(b) ? b : a === UNKNOWN && b !== EACH_ENTRY ? UNKNOWN : `${a.replace(/[\\/]$/, '')}/${b}`);
const parentOf = (v, times = 1) => { for (let i = 0; i < times; i += 1) v = v === UNKNOWN ? v : path.dirname(v); return v; };

const ESCAPES = { n: '\n', t: '\t', r: '\r', '\n': '' };
const unescaped = (s) => s.replace(/\\(?:x([0-9a-fA-F]{2})|u([0-9a-fA-F]{4})|([\s\S]))/g, (all, x, u, c) => (x || u ? String.fromCharCode(parseInt(x ?? u, 16)) : ESCAPES[c] ?? (/["'`\\/$]/.test(c) ? c : all)));

const OS_CALL = String.raw`(?:[\w$]+\.|require\(['"](?:node:)?os['"]\)\.)*`;
const HOME_EXPR = new RegExp(String.raw`^(?:process\.env(?:\.(?:HOME|USERPROFILE)|\[['"](?:HOME|USERPROFILE)['"]\])|${OS_CALL}homedir\(\)|${OS_CALL}userInfo\(\)\.homedir|(?:[\w.]*\.)?Path\.home\(\)|(?:os\.)?environ(?:\[['"](?:HOME|USERPROFILE)['"]\]|\.get\(['"](?:HOME|USERPROFILE)['"].*\))|(?:os\.)?getenv\(['"](?:HOME|USERPROFILE)['"].*\)|(?:pwd\.)?getpwuid\(.*\)\.pw_dir)$`);
const TEMP_EXPR = new RegExp(String.raw`^(?:${OS_CALL}tmpdir\(\)|(?:tempfile\.)?gettempdir\(\)|process\.env\.(?:${tempNames().join('|')})|os\.environ\[['"](?:${tempNames().join('|')})['"]\])$`);
const CWD_EXPR = /^(?:process\.cwd\(\)|os\.getcwd\(\)|(?:[\w.]*\.)?Path\.cwd\(\)|(?:[\w.]*\.)?Path\(\))$/;
const HERE_FILE = /^(?:__filename|__file__|import\.meta\.(?:filename|url|path))$/;
const HERE_FOLDER = /^(?:__dirname|import\.meta\.(?:dirname|dir))$/;
const MAKES_FOLDER = /^(?:mkdtemp(?:Sync|Disposable\w*)?|TemporaryDirectory)$/;
const SAME_VALUE = /^(?:resolve|absolute|expanduser|as_posix|toString|decode|trim|r?strip|realpath|normalize)$/;
const JOINS = /^(?:joinpath|resolve|Path|PurePath|PosixPath|normpath|normalize|abspath|realpath(?:Sync)?|fspath|fileURLToPath|str|String)$/;
const ANY_BASE = /^(?:realpathSync|fileURLToPath|abspath|normpath|fspath)$/;
const PATH_MODULE = /^(?:(?:os\.)?path(?:\.(?:posix|win32))?|posixpath|ntpath|pathlib|url|os|require\(['"](?:node:)?(?:path|url)['"]\))$/;
const PATH_IMPORT = /(?:import\s+(?:\*\s+as\s+)?|(?:(?:const|let|var)\s+|,\s*))([\w$]+)\s*(?:from\s*|=\s*(?:await\s+import|require)\s*\(\s*)["'](?:node:)?(?:path|url|os)(?:\/\w+)?["']|\b(?:os\.path|pathlib|os)\s+as\s+(\w+)/g;
const LISTS_NAMES = /^(?:listdir|scandir|readdir(?:Sync)?|iterdir)$/;
const UNPACKS = { b64decode: 'base64', standard_b64decode: 'base64', urlsafe_b64decode: 'base64', decodebytes: 'base64', atob: 'base64', fromhex: 'hex', unhexlify: 'hex' };
const ENCODING = /^(?:base64(?:url)?|hex)$/;
const WALKS = /^f?walk$/;
const SAME_LIST = /^(?:list|tuple|sorted|reversed|set|from|filter|sort|slice|concat|toSorted)$/;

const mayBeGit = (pattern) => patternTest(pattern).test('.git');
export const takesEveryName = (pattern) => /^\*[*.]*$/.test(pattern);
const unpacked = (v, encoding) => { const t = Buffer.from(v, encoding).toString('utf8'); return v.includes(UNKNOWN) || t.includes('\ufffd') ? UNKNOWN : t; };
export const patternTest = (pattern) => new RegExp(`^${pattern.replace(/\[[^\]]+\]/g, '?').replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*+/g, '.*').replace(/\?/g, '.')}$`, 'is');

/**
 * Reads one code text. `ctx` holds `home`, `temp`, `cwd`, `from` and `expand(pattern, cwd)`.
 * `valuesOf` gives what an expression can be, `listOf` the items of a list expression or null when it is not one, `cwdAt` the working folder at a position (null when unknown).
 */
export function readerOf(lang, raw, ctx) {
  const s = sourceOf(lang, raw);
  const names = bindingsOf(s);
  const pathModules = new Set([...s.text.matchAll(PATH_IMPORT)].map((m) => m[1] ?? m[2]));
  let callSearches = 0;
  const moves = [...s.mask.matchAll(/\bchdir\s*\(/g)].map((m) => ({ at: m.index, open: m.index + m[0].length - 1 }));

  const cwdAt = (at) => {
    const moved = moves.findLast((m) => m.at < at);
    if (!moved) return ctx.cwd;
    if (moved.cwd === undefined) {
      moved.cwd = null;
      const [to] = argsOf(s, moved.open).slice(0, 1).flatMap((e) => valuesOf(e, moved.at));
      const before = cwdAt(moved.at);
      if (to && isKnownFolder(to) && (before !== null || path.isAbsolute(to))) moved.cwd = path.resolve(before ?? '/', to);
    }
    // A change of folder inside a branch may not have happened.
    return inBranch(moved, at) && moved.cwd !== cwdAt(moved.at) ? null : moved.cwd;
  };

  const indentAt = (i) => { const line = s.mask.lastIndexOf('\n', i - 1) + 1; return /^[ \t]*/.exec(s.mask.slice(line, line + 200))[0].length; };
  const isBehindColon = (i) => PY_BLOCK.test(s.mask.slice(s.mask.lastIndexOf('\n', i - 1) + 1, i));
  const inBranch = (b, at) => (lang === 'py' ? indentAt(b.at) > indentAt(at) || (isBehindColon(b.at) && s.mask.slice(b.at, at).includes('\n')) : s.within[b.at] >= 0 && at > s.close[s.within[b.at]]);
  // The nearest meaning of a name before `at`; a parameter only inside its own function.
  const bindingOf = (name, at) => {
    const all = names.get(name);
    if (!all) return null;
    let low = 0;
    let high = all.length;
    while (low < high) { const mid = (low + high) >> 1; if (all[mid].at < at) low = mid + 1; else high = mid; }
    for (let i = low - 1; i >= 0 && i >= low - MAX_BINDINGS_BACK; i -= 1) if (!all[i].adds && (!all[i].body || at < all[i].body)) return all[i];
    return all.find((b) => b.at >= at && !b.body && !b.adds) ?? null;
  };
  const once = (b, key, read) => {
    if (b[key] === undefined) { b[key] = null; b[key] = read(); }
    return b[key];
  };
  const callsTo = (b, read) => {
    const calls = b.fn && (callSearches += 1) <= MAX_CALL_SEARCHES ? [...s.mask.matchAll(new RegExp(String.raw`(?<![\w$])(?<!\b(?:def|function)\s+)${b.fn.replaceAll('$', '\\$')}\s*\(`, 'g'))].filter((m) => m.index !== b.fnAt) : [];
    if (!calls.length || calls.length > MAX_VALUES) return null;
    return calls.map((m) => {
      const given = argsOf(s, m.index + m[0].length - 1);
      const e = given.find((x) => keyword(x)?.[1] === b.name) ?? given[b.position];
      return e && read(withoutKeyword(e), m.index);
    });
  };

  const valuesOfBinding = (b) => once(b, 'values', () => {
    if (b.list) return listOf(b.list, b.at) ?? [UNKNOWN];
    if (b.expr) return valuesOf(b.expr, b.at);
    return callsTo(b, valuesOf)?.flatMap((v) => v ?? [UNKNOWN]).slice(0, MAX_VALUES) ?? [UNKNOWN];
  }) ?? [UNKNOWN];
  const itemsOfBinding = (b, at) => {
    const items = once(b, 'items', () => (b.expr ? listOf(b.expr, b.at) : b.list ? null : callsTo(b, listOf)?.reduce((all, x) => all && x && [...all, ...x], []) ?? null));
    return items && [...items, ...(names.get(b.name) ?? []).filter((x) => x.adds && x.at > b.at && x.at < at).flatMap((x) => (x.adds === 'items' ? listOf(x.more, x.at) ?? [UNKNOWN_ARGS] : valuesOf(x.more, x.at)))];
  };

  const literalOf = (e, at) => {
    const m = /^([rbfu]{0,2})("""|'''|["'`])/i.exec(textOf(e));
    if (!m || (lang === 'js' && m[1])) return null;
    const [, prefix, q] = m;
    const from = e.a + m[0].length;
    let end = e.s.mask.indexOf(q, from);
    if (q === '`') for (end = from; end < e.b && e.s.mask[end] !== '`'; end += 1) if (e.s.mask[end] === '{') end = e.s.close[end];
    if (end !== e.b - q.length) return null;
    const body = e.s.text.slice(from, end);
    const plain = (x) => (/r/i.test(prefix) ? x : unescaped(x));
    const holes = q === '`' ? /\$\{([^}]*)\}/ : /f/i.test(prefix) ? /\{([^{}]*)\}/ : null;
    if (!holes || !holes.test(body)) return [plain(body)];
    return every(body.split(holes).map((x, i) => (i % 2 ? valuesOf(range(sourceOf(lang, x.replace(/[!:][^'"]*$/, ''))), at) : [plain(x)])), (a, b) => a + b);
  };

  // `callee(args)` as the whole expression: the callee's last name, what stands before its dot, and the argument list.
  const callOf = (e) => {
    const open = e.s.mask[e.b - 1] === ')' ? e.s.open[e.b - 1] : -1;
    if (open < e.a) return null;
    const m = /([\w$]+)\s*$/.exec(e.s.mask.slice(Math.max(e.a, open - 80), open));
    if (!m) return null;
    const start = open - m[0].length;
    const base = start > e.a && e.s.mask[start - 1] === '.' ? range(e.s, e.a, start - 1) : null;
    if (!base && start !== e.a) return null;
    return { fn: m[1], base, open, args: argsOf(e.s, open) };
  };
  const isPathModule = (e) => pathModules.has(textOf(e)) || (PATH_MODULE.test(textOf(e)) && !names.has(textOf(e)));

  const valueOfCall = ({ fn, base, args }, at) => {
    if (MAKES_FOLDER.test(fn)) return [`${ctx.temp}/${OWN_FOLDER}`];
    const given = args.filter((x) => !keyword(x));
    if (given[0] && Object.hasOwn(UNPACKS, fn)) return valuesOf(given[0], at).map((v) => unpacked(v, UNPACKS[fn]));
    if (fn === 'from' && given[1] && base && textOf(base) === 'Buffer') { const [encoding] = valuesOf(given[1], at); return valuesOf(given[0], at).map((v) => (ENCODING.test(encoding) ? unpacked(v, encoding) : UNKNOWN)); }
    if (fn === 'compile' && !base && given[0]) return valuesOf(given[0], at);
    const own = base && !ANY_BASE.test(fn) && !isPathModule(base) ? base : null;
    if (fn === 'join') {
      if (!own) return every(given.map((x) => valuesOf(x, at)), joinPath);
      const [list, sep] = lang === 'py' ? [given[0] && listOf(given[0], at), valuesOf(own, at)] : [listOf(own, at), given[0] ? valuesOf(given[0], at) : [',']];
      return list ? sep.map((x) => list.join(x)) : [UNKNOWN];
    }
    if (fn === 'dirname') return given[0] ? valuesOf(given[0], at).map((v) => parentOf(v)) : [UNKNOWN];
    if (fn === 'basename') return given[0] ? valuesOf(given[0], at).map((v) => (v.endsWith(UNKNOWN) ? UNKNOWN : path.basename(v))) : [UNKNOWN];
    if (own ? !SAME_VALUE.test(fn) && fn !== 'joinpath' : !JOINS.test(fn) && fn !== 'expanduser') return [UNKNOWN];
    const parts = own ? [own, ...(fn === 'joinpath' ? given : [])] : given;
    const values = every(parts.map((x) => valuesOf(x, at)), joinPath);
    return fn === 'expanduser' ? values.map((v) => v.replace(/^~(?=[\\/]|$)/, ctx.home)) : values;
  };

  const valueOfName = (e, at) => {
    const t = textOf(e);
    const held = bindingOf(t, at);
    if (held) {
      const all = [...valuesOfBinding(held)];
      // Set inside a branch: what it held before that branch counts too.
      for (let b = held; b?.expr && b.at < at && inBranch(b, at) && all.length < MAX_VALUES;) {
        const { at: before } = b;
        b = names.get(t).findLast((x) => x.at < before && x.expr);
        if (b) all.push(...valuesOfBinding(b));
      }
      return [...new Set(all)];
    }
    const dot = t.lastIndexOf('.');
    const field = dot > 0 && fieldOf(range(e.s, e.a, e.a + dot), t.slice(dot + 1), at);
    if (field) return valuesOf(field.e, field.at);
    const up = /\.(?:parent|parents\[(\d+)\])$/.exec(t);
    if (up) return valuesOf(range(e.s, e.a, e.b - up[0].length), at).map((v) => parentOf(v, Number(up[1] ?? 0) + 1));
    const made = /\.(name|path)$/.exec(t);
    if (made) {
      const v = valuesOf(range(e.s, e.a, e.b - made[0].length), at);
      if (v.every((x) => x.endsWith(EACH_ENTRY))) return made[1] === 'name' ? [EACH_ENTRY] : v;
      if (v.every((x) => x.endsWith(OWN_FOLDER))) return v;
    }
    return [UNKNOWN];
  };

  const choicesOf = (e) => {
    const or = split(e, ['||', '??', ' or ']);
    if (or.length > 1) return or;
    const [test, rest] = split(e, lang === 'py' ? [' if '] : ['?']);
    if (!rest) return null;
    const [first, second] = split(rest, lang === 'py' ? [' else '] : [':']);
    return second ? [lang === 'py' ? test : first, second] : null;
  };

  // The expression a name stands for, through plain assignments.
  const follow = (given, at) => {
    let e = range(given.s, given.a, given.b);
    for (let hops = 0; hops < 8 && /^[A-Za-z_$][\w$.]*$/.test(textOf(e)); hops += 1) {
      const b = bindingOf(textOf(e), at);
      if (!b?.expr) break;
      ({ expr: e, at } = b);
    }
    return { e, at };
  };
  const fieldOf = (given, key, from) => {
    const { e, at } = follow(given, from);
    if (e.s.mask[e.a] !== '{' || e.s.close[e.a] !== e.b - 1) return null;
    for (const part of split(range(e.s, e.a + 1, e.b - 1), [','])) {
      const m = /^(["']?)([\w$]+)\1\s*(:\s*|$)/.exec(textOf(part));
      if (m?.[2] === key) return { e: m[3] ? range(part.s, part.a + m[0].length, part.b) : part, at };
    }
    return null;
  };

  let nesting = 0;
  const nested = (read, otherwise) => {
    if (nesting >= MAX_NESTING) return otherwise;
    nesting += 1;
    try { return read(); } finally { nesting -= 1; }
  };
  function valuesOf(e, at) { return nested(() => readValues(e, at), [UNKNOWN]); }
  function readValues(given, at) {
    let e = range(given.s, given.a, given.b);
    for (;;) {
      if (e.s.mask.startsWith('await ', e.a)) e = range(e.s, e.a + 6, e.b);
      else if (e.s.mask[e.a] === '(' && e.s.close[e.a] === e.b - 1) e = range(e.s, e.a + 1, e.b - 1);
      else break;
    }
    if (isEmpty(e)) return [UNKNOWN];
    const literal = literalOf(e, at);
    if (literal) return literal;
    const t = textOf(e);
    if (HOME_EXPR.test(t)) { const held = bindingOf(t, at); return held ? valuesOfBinding(held) : [ctx.home]; }
    if (TEMP_EXPR.test(t)) return [ctx.temp];
    if (CWD_EXPR.test(t)) return [cwdAt(at) ?? UNKNOWN];
    if (HERE_FILE.test(t)) return [ctx.from.file ?? UNKNOWN];
    if (HERE_FOLDER.test(t)) return [ctx.from.file ? path.dirname(ctx.from.file) : UNKNOWN];
    if (/^[A-Za-z_$][\w$]*(?:\.[\w$]+(?:\[\d+\])?)*$/.test(t)) return valueOfName(e, at);
    const choices = choicesOf(e);
    if (choices) return choices.flatMap((x) => valuesOf(x, at)).slice(0, MAX_VALUES);
    const sum = split(e, lang === 'osa' ? ['&'] : ['+']);
    if (sum.length > 1) return every(sum.map((x) => valuesOf(x, at)), (a, b) => a + b);
    const div = lang === 'py' ? split(e, ['/']) : [e];
    if (div.length > 1) return every(div.map((x) => valuesOf(x, at)), joinPath);
    const url = /^new URL\(\s*(['"])([^'"]*)\1\s*,\s*import\.meta\.url\s*\)(?:\.pathname)?$/.exec(t);
    if (url) return [ctx.from.file ? path.resolve(path.dirname(ctx.from.file), url[2]) : UNKNOWN];
    const call = callOf(e);
    if (call) return valueOfCall(call, at);
    return /\.(?:parent|parents\[\d+\]|name|path)$/.test(t) ? valueOfName(e, at) : [UNKNOWN];
  }

  const foundBy = (pattern, at, under) => {
    const name = pattern.split('/').at(-1);
    if (pattern.includes(UNKNOWN)) return [UNKNOWN];
    if (!under && !pattern.includes('**')) return ctx.expand(pattern, cwdAt(at));
    const base = under ?? (pattern.slice(0, pattern.indexOf('**')) || '.');
    if (takesEveryName(name)) return [joinPath(base, EACH_ENTRY)];
    return [mayBeGit(name) ? `${base.replace(/[\\/]$/, '')}/.` : joinPath(joinPath(base, UNKNOWN), name)];
  };
  const listOfCall = ({ fn, base, args, open }, e, at) => {
    const [first] = args;
    if (LISTS_NAMES.test(fn)) {
      if (fn !== 'iterdir' && fn !== 'scandir') return [EACH_ENTRY];
      const of = fn === 'iterdir' ? base : first;
      return of ? valuesOf(of, at).map((v) => joinPath(v, EACH_ENTRY)) : [EACH_ENTRY];
    }
    // The folder of each step of `os.walk(top)`: `top` or any folder below it.
    if (WALKS.test(fn)) {
      const top = base && !isPathModule(base) ? base : first && withoutKeyword(first);
      return top ? valuesOf(top, at).map((v) => (v === UNKNOWN ? v : `${v.replace(/[\\/]$/, '')}/${UNKNOWN}`)) : null;
    }
    if (/^(?:glob|rglob|iglob|globSync)$/.test(fn) && first) {
      const under = base && !/^(?:glob|fs|fsp|fg|\w*[gG]lob)$/.test(textOf(base)) ? valuesOf(base, at) : null;
      return valuesOf(first, at).flatMap((p) => (under ? under.flatMap((b) => (fn === 'rglob' || p.includes('**') || b.includes(UNKNOWN) ? foundBy(p, at, b) : foundBy(joinPath(b, p), at))) : foundBy(p, at)));
    }
    if (fn === 'map' && base) {
      const arrow = e.s.mask.indexOf('=>', open);
      return arrow > 0 && arrow < e.b ? valuesOf(range(e.s, arrow + 2, e.s.close[open]), arrow + 2) : null;
    }
    if (SAME_LIST.test(fn)) return base && !/^(?:Array|builtins)$/.test(textOf(base)) ? listOf(base, at) : first ? listOf(first, at) : null;
    return null;
  };

  const itemsOf = (parts, at) => parts.flatMap((x) => {
    const spread = /^(?:\*|\.\.\.)/.exec(maskOf(x));
    return spread ? listOf(range(x.s, x.a + spread[0].length, x.b), at) ?? [UNKNOWN_ARGS] : valuesOf(x, at);
  });
  function listOf(e, at) { return nested(() => readList(e, at), null); }
  function readList(given, at) {
    let e = range(given.s, given.a, given.b);
    if (e.s.mask.startsWith('await ', e.a)) e = range(e.s, e.a + 6, e.b);
    if (isEmpty(e)) return null;
    const sum = split(e, ['+']);
    if (sum.length > 1) {
      const lists = sum.map((x) => listOf(x, at));
      return lists.some(Boolean) ? lists.flatMap((x) => x ?? [UNKNOWN_ARGS]) : null;
    }
    const c = e.s.mask[e.a];
    if ((c === '[' || c === '(') && e.s.close[e.a] === e.b - 1) {
      const inside = range(e.s, e.a + 1, e.b - 1);
      const parts = split(inside, [',']).filter((x) => !isEmpty(x));
      if (c === '(' && parts.length < 2 && e.s.mask[inside.b - 1] !== ',') return parts[0] ? listOf(parts[0], at) : [];
      const [made, loop] = split(inside, [' for ']);
      if (loop) return valuesOf(made, made.b);
      return itemsOf(parts, at);
    }
    const t = textOf(e);
    if (/^[A-Za-z_$][\w$.]*$/.test(t)) { const held = bindingOf(t, at); return held ? itemsOfBinding(held, at) : null; }
    const call = callOf(e);
    return call ? listOfCall(call, e, at) : null;
  }

  return { source: s, valuesOf, listOf, itemsOf, fieldOf, follow, callOf, cwdAt };
}

// ---- where names get their values ----

const PY_BLOCK = /^[ \t]*(?:async[ \t]+)?(?:def|if|elif|else|for|while|try|except)\b[^\n]*:/;
const LOOPS_OVER = /\.(?:forEach|map|filter|flatMap|some|every)\(\s*(?:async\b\s*)?(?:function\b\s*(?:[\w$]+\s*)?)?\(?$/;
const NOT_FUNCTIONS = /^(?:if|for|while|switch|with|return|and|or|not|in|elif|assert|print)$/;

function bindingsOf(s) {
  const names = new Map();
  const add = (name, b) => { if (!names.has(name)) names.set(name, []); names.get(name).push({ name, ...b }); };
  const { mask, lang } = s;
  for (const m of mask.matchAll(/(?<![\w$.])([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)\s*(?::\s*[\w.[\]]+\s*)?(\+?=)(?![=>])/g)) {
    const expr = statement(s, m.index + m[0].length);
    if (m[2] === '=') add(m[1], { at: m.index, expr }); else add(m[1], { at: m.index, adds: 'items', more: expr });
  }
  for (const m of mask.matchAll(/(?<![\w$.])([A-Za-z_$][\w$]*)\.(append|push|extend)\s*\(/g)) {
    const [more] = argsOf(s, m.index + m[0].length - 1);
    if (more) add(m[1], { at: m.index, adds: m[2] === 'extend' ? 'items' : 'one', more });
  }
  for (const m of s.text.matchAll(/\bos\.environ\[['"](?:HOME|USERPROFILE)['"]\](?=\s*=(?!=))/g)) {
    if (mask[m.index] === 'o') add(m[0], { at: m.index, expr: statement(s, mask.indexOf('=', m.index) + 1) });
  }
  for (const m of mask.matchAll(/\bfor\s*(?:await\s*)?(?:\(\s*)?(?:const\s+|let\s+|var\s+)?([\w$]+)\s+(?:of|in)\s+/g)) {
    const whole = statement(s, m.index + m[0].length);
    const list = lang === 'py' ? split(split(whole, [':'])[0], [' if ', ' for '])[0] : whole;
    add(m[1], { at: lang === 'py' && s.within[m.index] >= 0 ? s.within[m.index] : m.index, list });
  }
  if (lang === 'py') {
    for (const m of mask.matchAll(/\bfor\s+(?:\(\s*)?(\w+)\s*,\s*(\w+)\s*,\s*(\w+)(?:\s*\))?\s+in\s+(?=[^\n:]{0,200}\bf?walk\s*\()/g)) {
      const at = s.within[m.index] >= 0 ? s.within[m.index] : m.index;
      add(m[1], { at, list: split(statement(s, m.index + m[0].length), [':', ' for '])[0] });
      for (const entries of [m[2], m[3]]) add(entries, { at, values: [UNKNOWN], items: [EACH_ENTRY] });
    }
    for (const m of mask.matchAll(/(?<=[)\]\w])\s+as\s+([A-Za-z_]\w*)/g)) add(m[1], { at: m.index, expr: range(s, receiverStart(s, m.index), m.index) });
  }
  parametersOf(s, add);
  for (const list of names.values()) list.sort((a, b) => a.at - b.at);
  return names;
}

function parametersOf(s, add) {
  const { mask, lang } = s;
  const bind = (open, close, body, fn, fnAt) => {
    const before = mask.slice(Math.max(0, open - 60), open);
    const over = LOOPS_OVER.exec(before);
    const parameters = split(range(s, open, close), [',']);
    const receivers = lang === 'py' && /^(?:self|cls)$/.test(textOf(parameters[0])) ? 1 : 0;
    parameters.forEach((e, position) => {
      for (const [, name] of maskOf(e).matchAll(/([A-Za-z_$][\w$]*)(?![\w$]|\s*:)/g)) {
        const at = body[0] - 1;
        if (over && position === 0 && !'{['.includes(mask[e.a])) { const dot = open - before.length + over.index; add(name, { at, body: body[1], list: range(s, receiverStart(s, dot), dot) }); } else add(name, { at, body: body[1], fn, fnAt, position: position - receivers });
        if (!'{['.includes(mask[e.a])) break;
      }
    });
  };
  if (lang === 'py') {
    for (const m of mask.matchAll(/\bdef\s+(\w+)\s*\(/g)) {
      const open = m.index + m[0].length - 1;
      const colon = mask.indexOf(':', s.close[open]);
      if (colon < 0) continue;
      const indent = m.index - (mask.lastIndexOf('\n', m.index) + 1);
      const next = new RegExp(`\\n(?=[ \\t]{0,${indent}}\\S)`, 'g');
      next.lastIndex = colon;
      bind(open + 1, s.close[open], [colon, next.exec(mask)?.index ?? mask.length], m[1], open - m[1].length);
    }
    for (const m of mask.matchAll(/\blambda\s+([\w\s,*]*):/g)) {
      const from = m.index + m[0].length;
      bind(from - 1 - m[1].length, from - 1, [from, statement(s, from).b], null);
    }
    return;
  }
  if (lang !== 'js') return;
  for (let arrow = mask.indexOf('=>'); arrow >= 0; arrow = mask.indexOf('=>', arrow + 2)) {
    let end = arrow;
    while (end > 0 && isSpace(mask[end - 1])) end -= 1;
    const listed = mask[end - 1] === ')';
    let start = listed ? s.open[end - 1] : end;
    if (!listed) while (start > 0 && /[\w$]/.test(mask[start - 1])) start -= 1;
    if (start < 0) continue;
    const from = skipSpace(s, arrow + 2);
    const named = /([\w$]+)\s*[=:]\s*(?:async\s*)?$/.exec(mask.slice(Math.max(0, start - 80), start));
    bind(listed ? start + 1 : start, listed ? end - 1 : end, [from, mask[from] === '{' ? s.close[from] : statement(s, from).b], named?.[1]);
  }
  for (const m of mask.matchAll(/(?<![\w$])([\w$]+)\s*\(/g)) {
    const open = m.index + m[0].length - 1;
    const body = skipSpace(s, s.close[open] + 1);
    if (mask[body] === '{' && !NOT_FUNCTIONS.test(m[1])) bind(open + 1, s.close[open], [body, s.close[body]], m[1] === 'function' ? /([\w$]+)\s*[=:]\s*(?:async\s*)?$/.exec(mask.slice(Math.max(0, m.index - 80), m.index))?.[1] : m[1], m.index);
  }
}
