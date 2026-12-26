// Which deletes, moves and program starts a JavaScript, Python, AppleScript or awk text makes, read from the text alone (docs/feat/security.md § Command guard). Runs nothing.
import { UNKNOWN, UNKNOWN_ARGS, argsOf, isEmpty, keyword, range, readerOf, receiverStart, skipSpace, statement, textOf, withoutKeyword } from './code-values.js';

// A delete of whole folders, named anywhere in a text.
export const NAMES_DELETE = /(?<![\w.$-])rm(?![\w=:.-])|\b(?:rmtree|rmSync|rmdirSync|rimraf(?:Sync)?|removeSync|emptyDir(?:Sync)?)\b|(?<![\w-])--?delete\b/;
const MAX_ALIAS_PASSES = 3;
// Decoders whose result this reader does not work out, and those it does when their argument is a literal.
const UNREAD_DECODERS = /\b(?:\w*[dD]ecompress\w*|\w*[iI]nflate\w*|gunzip\w*|unzip\w*|marshal\.loads|codecs\.decode|fromCharCode|b32decode|a85decode|b85decode)\s*\(/;
const DECODERS = /\b(?:\w*b64decode|decodebytes|atob|fromhex|unhexlify|Buffer\.from)\s*\(/g;

// `from`: the modules a name counts on; without it the name is distinctive enough to count on anything. `folders`: takes whole folders always, with the recursive option, or never.
const FS = ['fs', 'fs-extra'];
const SHARED = {
  rimraf: { act: 'remove', folders: 'always' },
  move: { act: 'move', from: ['shutil', 'fs-extra'] },
};
const CALLS = {
  js: {
    ...SHARED,
    rmSync: { act: 'remove', folders: 'option' },
    rmdirSync: { act: 'remove', folders: 'option', emptyOnly: true },
    unlinkSync: { act: 'remove', folders: 'never' },
    rm: { act: 'remove', folders: 'option', from: FS, bare: true },
    rmdir: { act: 'remove', folders: 'option', from: FS, bare: true, emptyOnly: true },
    unlink: { act: 'remove', folders: 'never', from: FS, bare: true },
    rimrafSync: { act: 'remove', folders: 'always' },
    sync: { act: 'remove', folders: 'always', from: ['rimraf', 'del'] },
    removeSync: { act: 'remove', folders: 'always' },
    remove: { act: 'remove', folders: 'always', from: ['fs-extra'] },
    emptyDir: { act: 'remove', folders: 'always' },
    emptyDirSync: { act: 'remove', folders: 'always' },
    del: { act: 'remove', folders: 'always', from: ['del'] },
    deleteAsync: { act: 'remove', folders: 'always', from: ['del'] },
    deleteSync: { act: 'remove', folders: 'always', from: ['del'] },
    rename: { act: 'move', from: FS },
    renameSync: { act: 'move' },
    moveSync: { act: 'move' },
    exec: { act: 'start', takes: 'text', from: ['child_process'], bare: true },
    execSync: { act: 'start', takes: 'text' },
    execAsync: { act: 'start', takes: 'text' },
    execaCommand: { act: 'start', takes: 'text' },
    execaCommandSync: { act: 'start', takes: 'text' },
    doShellScript: { act: 'start', takes: 'text' },
    spawn: { act: 'start', takes: 'program', from: ['child_process'], bare: true },
    spawnSync: { act: 'start', takes: 'program' },
    execFile: { act: 'start', takes: 'program' },
    execFileSync: { act: 'start', takes: 'program' },
    execa: { act: 'start', takes: 'program' },
    execaSync: { act: 'start', takes: 'program' },
    fork: { act: 'start', takes: 'script', from: ['child_process'], bare: true },
    eval: { act: 'eval', from: [], bare: true },
    Function: { act: 'eval', from: [], bare: true },
    runInThisContext: { act: 'eval' },
    runInNewContext: { act: 'eval' },
  },
  py: {
    ...SHARED,
    rmtree: { act: 'remove', folders: 'always' },
    unlink: { act: 'remove', folders: 'never', from: ['os'], bare: true },
    remove: { act: 'remove', folders: 'never', from: ['os'] },
    rename: { act: 'move', from: ['os'] },
    renames: { act: 'move', from: ['os'] },
    replace: { act: 'move', from: ['os'] },
    system: { act: 'start', takes: 'text', from: ['os'], bare: true },
    popen: { act: 'start', takes: 'text', from: ['os'], bare: true },
    getoutput: { act: 'start', takes: 'text' },
    getstatusoutput: { act: 'start', takes: 'text' },
    create_subprocess_shell: { act: 'start', takes: 'text' },
    create_subprocess_exec: { act: 'start', takes: 'words' },
    run: { act: 'start', takes: 'text', from: ['subprocess'], bare: true },
    call: { act: 'start', takes: 'text', from: ['subprocess'], bare: true },
    Popen: { act: 'start', takes: 'text' },
    check_call: { act: 'start', takes: 'text' },
    check_output: { act: 'start', takes: 'text' },
    ...Object.fromEntries(['execv', 'execve', 'execvp', 'execvpe', 'execl', 'execle', 'execlp', 'spawnv', 'spawnvp', 'spawnl', 'spawnlp', 'posix_spawn', 'posix_spawnp'].map((n) => [n, { act: 'start', takes: 'unread', from: ['os'], bare: true }])),
    exec: { act: 'eval', from: [], bare: true },
    eval: { act: 'eval', from: [], bare: true },
  },
  awk: { system: { act: 'start', takes: 'text', from: [], bare: true } },
  osa: {},
};
const WORTH_READING = {
  js: /\b(?:rm|rmdir|unlink|rimraf|remove|emptyDir|del(?:ete(?:Sync|Async))?|rename|move|exec|execa|execAsync|spawn|fork|eval|Function|doShellScript|runIn(?:This|New)Context)(?:Sync|File|FileSync|Command|CommandSync)?\b/,
  py: /\b(?:rmtree|rimraf|unlink|remove|renames?|replace|move|system|popen|Popen|run|call|check_call|check_output|getoutput|getstatusoutput|create_subprocess_\w+|exec\w*|eval|spawn\w+|posix_spawnp?)\b/,
  awk: /\bsystem\b|\|/,
  osa: /do shell script/,
};

const USUAL_NAMES = { fs: 'fs', fsp: 'fs', fsPromises: 'fs', fse: 'fs-extra', os: 'os', shutil: 'shutil', subprocess: 'subprocess', sp: 'subprocess', cp: 'child_process', child_process: 'child_process', childProcess: 'child_process', rimraf: 'rimraf', del: 'del' };
const moduleName = (name) => { const n = name.replace(/^node:/, '').replace(/\/promises$/, ''); return n === 'graceful-fs' ? 'fs' : n; };

// Local names of modules and of their functions, and the ranges of the import statements themselves.
function importsOf(s) {
  const names = new Map();
  const ranges = [];
  const isCode = (m) => s.mask[m.index] === s.text[m.index] && !/\s/.test(s.mask[m.index]);
  const held = (list, module, as) => {
    for (const part of list.split(',')) {
      const m = new RegExp(String.raw`^\s*([\w$.]+)\s*(?:(?:${as})\s*([\w$]+))?`).exec(part);
      if (m) names.set(m[2] ?? m[1], { module, name: m[1] });
    }
  };
  const moduleOf = (text) => {
    const t = text.replace(/^\(?\s*await\s+/, '').replace(/^\(|\)$/g, '').replace(/\?$/, '').trim();
    if (t.endsWith('.promises') || t.endsWith('.default')) return moduleOf(t.slice(0, t.lastIndexOf('.')));
    const asked = /^(?:require|import|__import__|(?:importlib\.)?import_module|process\.getBuiltinModule)\s*(?:\(\s*)?(['"`])([^'"`]+)\1\s*\)?$/.exec(t);
    if (asked) return moduleName(asked[2]);
    const known = names.get(t);
    return known ? (known.name && !/^(?:promises|default)$/.test(known.name) ? null : known.module) : USUAL_NAMES[t] ?? null;
  };
  const from = (local, module) => {
    if (local.startsWith('{')) held(local.slice(1, -1), module, ':|as'); else names.set(local.replace(/^\*\s*as\s+/, ''), { module, name: null });
  };
  const all = (re, read) => { for (const m of s.text.matchAll(re)) if (isCode(m) && read(m) !== false) ranges.push([m.index, m.index + m[0].length]); };
  if (s.lang === 'js') {
    all(/\bimport\s*(?:([\w$]+)\s*(?:,\s*)?)?(?:(\*\s*as\s+[\w$]+|\{[^{}]*\})\s*)?\bfrom\s*(['"])([^'"]+)\3/g, (m) => { for (const local of [m[1], m[2]]) if (local) from(local, moduleName(m[4])); });
    all(/\b(?:const|let|var)\s+([\w$]+|\{[^{}]*\})\s*=\s*([^;\n]+)/g, (m) => {
      const parts = /^((?:await\s+)?(?:require|import)\s*\(\s*['"`][^'"`]+['"`]\s*\)(?:\.promises)?|[\w$]+(?:\.promises)?)\s*$/.exec(m[2].replace(/,[\w${}\s]+=.*$/, ''));
      const module = parts && moduleOf(parts[1]);
      if (!module) return false;
      from(m[1], module);
      return undefined;
    });
  } else if (s.lang === 'py') {
    all(/\bfrom\s+([\w.]+)\s+import\s+(?:\(([^)]*)\)|([^\n;]+))/g, (m) => held(m[2] ?? m[3], m[1], 'as\\s'));
    all(/(?<!import_)\bimport\s+([\w.]+(?:\s+as\s+\w+)?(?:\s*,\s*[\w.]+(?:\s+as\s+\w+)?)*)/g, (m) => {
      if (ranges.some(([a, b]) => m.index >= a && m.index < b)) return false;
      for (const part of m[1].split(',')) { const [, module, as] = /^\s*([\w.]+)(?:\s+as\s+(\w+))?/.exec(part); names.set(as ?? module, { module, name: null }); }
      return undefined;
    });
  }
  return { names, ranges, moduleOf };
}

/**
 * The acts of one code text, in order: `{act:'remove', paths, folders}`, `{act:'move', paths, into}`, `{act:'start', argv | text}`, `{act:'eval', lang, text}` and `{act:'hidden'}` (a delete or start that cannot be read while the rest of the text names a delete). Each carries `line` and `cwd`.
 * `ctx` is readerOf's, plus `runsUnknown(argv)` (the program runs code its arguments do not show) and `beside` (the command's other arguments).
 */
export function actsIn(lang, raw, ctx) {
  if (!WORTH_READING[lang]?.test(raw)) return [];
  const R = readerOf(lang, raw, ctx);
  const s = R.source;
  const acts = [];
  const unread = [];
  const read = [];
  const add = (at, act) => acts.push({ at, cwd: R.cwdAt(at), ...act });
  const { names, ranges, moduleOf } = importsOf(s);
  read.push(...ranges);
  const inImport = (at) => ranges.some(([a, b]) => at >= a && at < b);

  const localNames = new Set([...s.mask.matchAll(/\b(?:def|function)\s+([\w$]+)|(?<![\w$.])([\w$]+)\s*=(?![=>])/g)].map((m) => m[1] ?? m[2]));
  const entryOf = (name, base) => {
    const held = base ? null : names.get(name);
    const fn = held ? held.name ?? held.module : name;
    const module = base ? moduleOf(textOf(base)) : held?.module;
    const entry = Object.hasOwn(CALLS[lang], fn) ? CALLS[lang][fn] : null;
    if (!entry) return null;
    if (!entry.from || entry.from.includes(module) || (held && !held.name)) return entry;
    return !base && !held && entry.bare && !localNames.has(name) ? entry : null;
  };

  // Every place the text names a delete or start function, called or only passed on.
  const mentions = () => {
    const known = [...Object.keys(CALLS[lang]), ...names.keys()].filter((n) => /^[\w$]+$/.test(n)).map((n) => n.replaceAll('$', '\\$'));
    const out = [];
    if (!known.length) return out;
    for (const m of s.mask.matchAll(new RegExp(`(?<![\\w$])(?:${[...new Set(known)].join('|')})(?![\\w$])`, 'g'))) {
      const at = m.index;
      if (inImport(at)) continue;
      const dot = s.mask[at - 1] === '.' ? (s.mask[at - 2] === '?' ? at - 2 : at - 1) : -1;
      const base = dot > 0 ? range(s, receiverStart(s, dot), dot) : null;
      const next = skipSpace(s, at + m[0].length);
      const open = s.mask[next] === '(' ? next : -1;
      out.push({ name: m[0], at, start: base ? base.a : at, base, open, next, entry: entryOf(m[0], base) });
    }
    return out;
  };

  let found = mentions();
  for (let pass = 0; pass < MAX_ALIAS_PASSES; pass += 1) {
    const before = names.size;
    for (const m of found) {
      if (!m.entry || m.open >= 0) continue;
      const given = /(?:^|[^\w$.])([\w$]+)\s*=\s*(?:[^;\n=]*\bpromisify\s*\(\s*)?$/.exec(s.mask.slice(Math.max(0, m.start - 120), m.start));
      if (!given) continue;
      m.isAlias = true;
      if (!names.has(given[1])) names.set(given[1], { module: m.entry.from?.[0] ?? 'any', name: m.base || !names.get(m.name)?.name ? m.name : names.get(m.name).name });
    }
    if (names.size === before) break;
    const aliased = new Set(found.filter((m) => m.isAlias).map((m) => m.at));
    found = mentions().map((m) => ({ ...m, isAlias: aliased.has(m.at) }));
  }

  const readArgv = (at, argv, extra) => { add(at, { act: 'start', argv, ...extra }); return !ctx.runsUnknown(argv); };
  const readText = (at, text, extra) => { add(at, { act: 'start', text, ...extra }); return !/(?:^|[;&|(\n])\s*\0/.test(text) && !ctx.runsUnknown(text.trim().split(/\s+/)); };

  const cwdOf = (args, at) => {
    const named = args.find((e) => keyword(e)?.[1] === 'cwd');
    const field = named ? { e: withoutKeyword(named), at } : lang === 'js' ? args.slice(1).map((e) => R.fieldOf(e, 'cwd', at)).find(Boolean) : null;
    if (!field) return {};
    const [dir] = R.valuesOf(field.e, field.at);
    return { into: dir.includes(UNKNOWN) ? null : dir };
  };

  const start = (entry, args, at) => {
    const given = args.filter((e) => !keyword(e));
    const first = given[0] ?? args.filter((e) => /^(?:args|cmd|command)$/.test(keyword(e)?.[1])).map(withoutKeyword)[0];
    if (!first || entry.takes === 'unread') return false;
    const extra = cwdOf(args, at);
    if (entry.takes === 'words') return readArgv(at, R.itemsOf(given, at), extra);
    if (entry.takes === 'script') return R.valuesOf(first, at).every((v) => readArgv(at, ['node', v], extra));
    const list = R.listOf(first, at);
    if (list) return !list.length || readArgv(at, list, extra);
    const followed = R.follow(first, at);
    const call = R.callOf(followed.e);
    const splits = call?.fn === 'split' ? (call.base && textOf(call.base) !== 'shlex' ? call.base : call.args[0]) : null;
    const values = R.valuesOf(splits ?? first, splits ? followed.at : at);
    const second = lang === 'js' ? given[1] : null;
    const rest = second ? R.listOf(second, at) : null;
    const hidesArgs = second && !rest && entry.takes === 'program' && !/^(?:\{|\(|async\b|function\b)/.test(textOf(R.follow(second, at).e));
    return values.every((v) => {
      if (v.startsWith(UNKNOWN)) return false;
      if (rest) return readArgv(at, [v, ...rest], extra);
      return hidesArgs ? readArgv(at, [v, UNKNOWN_ARGS], extra) : readText(at, v, extra);
    });
  };

  const asksForFolders = (args, at) => /\brecursive\b(?!\s*:\s*false)/.test(args.slice(1).map((e) => textOf(R.follow(e, at).e)).join(','));
  const remove = (entry, args, at) => {
    const first = args.find((e) => !keyword(e)) ?? (args[0] && withoutKeyword(args[0]));
    if (!first) return true;
    const folders = entry.folders === 'always' || (entry.folders === 'option' && asksForFolders(args, at));
    if (folders || !entry.emptyOnly) add(at, { act: 'remove', paths: R.listOf(first, at) ?? R.valuesOf(first, at), folders });
    return true;
  };

  const evaluate = (args, at) => {
    const code = args.at(-1);
    if (!code) return true;
    return R.valuesOf(lang === 'py' ? args[0] : code, at).every((v) => {
      if (v.startsWith(UNKNOWN)) return false;
      add(at, { act: 'eval', lang, text: v });
      return true;
    });
  };

  const perform = (entry, args, at) => {
    if (entry.act === 'remove') return remove(entry, args, at);
    if (entry.act === 'start') return start(entry, args, at);
    if (entry.act === 'eval') return evaluate(args, at);
    if (args.length > 1) add(at, { act: 'move', paths: R.valuesOf(withoutKeyword(args[0]), at), into: R.valuesOf(withoutKeyword(args[1]), at) });
    return true;
  };

  // `register(rmtree, dir)`, `map(rmtree, dirs)`, `dirs.forEach(rmSync)`: the arguments it will be called with; null when the text does not show them.
  const passedTo = (m) => {
    const open = s.within[m.start];
    if (open < 0 || s.mask[open] !== '(') return null;
    const args = argsOf(s, open);
    const place = args.findIndex((e) => m.start >= e.a && m.start < e.b);
    const to = /([\w$]+)\s*$/.exec(s.mask.slice(Math.max(0, open - 60), open));
    if (!to || args[place]?.a !== m.start || args[place].b !== m.at + m.name.length) return null;
    if (/^(?:map|forEach|starmap)$/.test(to[1])) {
      const dot = open - to[0].length - 1;
      return { each: s.mask[dot] === '.' && place === 0 && args.length === 1 ? range(s, receiverStart(s, dot), dot) : args[place + 1], end: s.close[open] + 1 };
    }
    return args.length > place + 1 ? { args: args.slice(place + 1), end: s.close[open] + 1 } : null;
  };

  for (const m of found) {
    const { at, open } = m;
    let { entry } = m;
    if (open < 0) {
      if (!entry || m.isAlias || (!m.base && (s.mask[m.next] === ':' || (entry.from && !names.has(m.name))))) continue;
      const given = passedTo(m);
      if (given?.each && entry.act === 'remove') { add(at, { act: 'remove', paths: R.listOf(given.each, at) ?? [UNKNOWN], folders: entry.folders !== 'never' }); read.push([m.start, given.end]); } else if (given?.args && perform(entry, given.args, at)) read.push([m.start, given.end]);
      else unread.push({ at, isDelete: entry.act === 'remove' && entry.folders !== 'never' });
      continue;
    }
    if (/\b(?:def|function)\s*\*?\s*$/.test(s.mask.slice(Math.max(0, at - 14), at)) || (lang === 'js' && !m.base && s.mask[skipSpace(s, s.close[open] + 1)] === '{')) continue;
    const args = argsOf(s, open);
    // `x.rm(path, { recursive: true })` is a disk delete whatever `x` is.
    if (!entry && m.base && lang === 'js' && CALLS.js[m.name]?.folders === 'option' && asksForFolders(args, at)) entry = CALLS.js[m.name];
    if (entry) {
      if (perform(entry, args, at)) read.push([m.start, s.close[open] + 1]); else unread.push({ at });
    } else if (m.base && lang === 'py' && m.name === 'unlink' && args.every(keyword)) {
      add(at, { act: 'remove', paths: R.valuesOf(m.base, at), folders: false });
    } else if (m.base && args[0] && CALLS[lang][m.name]?.act === 'start' && !/^(?:\/|(?:new )?RegExp\b)/.test(textOf(R.follow(m.base, at).e))) {
      for (const v of R.valuesOf(args[0], at)) if (NAMES_DELETE.test(v)) add(at, { act: 'start', text: v });
    }
  }

  if (lang === 'osa') {
    for (const m of s.mask.matchAll(/\bdo shell script\s+/g)) {
      const line = statement(s, m.index + m[0].length);
      const cut = / (?:with|without|as|user name|password) /.exec(s.mask.slice(line.a, line.b));
      const e = range(s, line.a, cut ? line.a + cut.index : line.b);
      if (!isEmpty(e) && R.valuesOf(e, m.index).every((v) => !v.startsWith(UNKNOWN) && readText(m.index, v))) read.push([m.index, e.b]); else unread.push({ at: m.index });
    }
  }
  if (lang === 'awk') {
    for (const m of s.text.matchAll(/\|&?\s*"((?:[^"\\]|\\.)*)"|"((?:[^"\\]|\\.)*)"\s*\|&?\s*getline/g)) if (!readText(m.index, m[1] ?? m[2])) unread.push({ at: m.index });
  }

  if (unread.length) {
    let rest = '';
    let from = 0;
    for (const [a, b] of read.sort((x, y) => x[0] - y[0])) { if (a > from) rest += `${s.text.slice(from, a)} `; from = Math.max(from, b); }
    rest += `${s.text.slice(from)} ${ctx.beside ?? ''}`;
    const unpacksUnread = () => UNREAD_DECODERS.test(s.mask) || [...s.mask.matchAll(DECODERS)].some((m) => {
      const call = range(s, m.index, s.close[m.index + m[0].length - 1] + 1);
      return (!m[0].startsWith('Buffer') || /['"`](?:base64(?:url)?|hex)['"`]\s*\)$/.test(textOf(call))) && R.valuesOf(call, m.index).some((v) => v.includes(UNKNOWN));
    });
    const hidden = unread.find((u) => u.isDelete) ?? (NAMES_DELETE.test(rest) || unpacksUnread() ? unread[0] : null);
    if (hidden) add(hidden.at, { act: 'hidden' });
  }

  acts.sort((a, b) => a.at - b.at);
  let line = 1;
  let seen = 0;
  return acts.map(({ at, ...act }) => {
    for (; seen < at; seen += 1) if (s.text[seen] === '\n') line += 1;
    return { ...act, line };
  });
}
