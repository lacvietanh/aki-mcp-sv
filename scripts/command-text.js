// Reads what a command starts and deletes from its text: arguments, inline code, shell text, base64 literals, package.json scripts and referenced script files. Starts and evaluates nothing (docs/feat/security.md § Command guard).
import fs from 'node:fs';
import path from 'node:path';
import { NAMES_DELETE, actsIn } from './code-calls.js';
import { UNKNOWN, isKnownFolder } from './code-values.js';
import { namesSystemDelete, nativePath, systemShellText } from './command-forms.js';
import { expandPattern, matchesOf, readProgram } from './shell-text.js';

const SCRIPT_BYTES = 200_000;
const TOTAL_BYTES = 500_000;
const MAX_SCRIPTS = 8;
const MAX_DEPTH = 6;

export const stem = (bin) => path.basename(bin).replace(/\.(exe|cmd|bat)$/i, '').toLowerCase();
const isReadable = (dir) => dir !== null && !dir.includes(UNKNOWN);
const isMissing = (e) => e.code === 'ENOENT' || e.code === 'ENOTDIR';

// text | null (exists, unreadable or over cap) | undefined (no such file)
function readScript(file) {
  try {
    const st = fs.statSync(file);
    if (st.isDirectory()) return undefined;
    return st.isFile() && st.size <= SCRIPT_BYTES ? fs.readFileSync(file, 'utf8') : null;
  } catch (e) {
    return isMissing(e) ? undefined : null;
  }
}
function listFolder(dir) {
  try { return fs.readdirSync(dir); } catch { return []; }
}

// Quotes group an argument and are then stripped, as a shell would. Splitting on whitespace alone left them in the argv, so `find -name "*.ts"` silently searched for a name containing quote marks.
export function splitCommand(command) {
  const words = [];
  let current = '';
  let started = false;
  let quote = null;
  for (const char of command.trim()) {
    if (quote) {
      if (char === quote) quote = null; else current += char;
    } else if (char === '"' || char === "'") {
      quote = char;
      started = true;
    } else if (/\s/.test(char)) {
      if (started) words.push(current);
      current = '';
      started = false;
    } else {
      current += char;
      started = true;
    }
  }
  if (quote) throw new Error('unterminated quote');
  if (started) words.push(current);
  return words;
}

const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash']);
const PACKAGE_MANAGERS = new Set(['npm', 'pnpm', 'yarn', 'bun']);
const PACKAGE_FLAG = /^(?:-p|--package)$/;
// Programs that start the command in their arguments, with the flags that take a value.
const WRAPPERS = new Map(Object.entries({
  env: /^(?:-u|-C|--unset|--chdir)$/, 'cross-env': null, command: null, exec: /^-a$/, nohup: null, setsid: null, time: /^-[fo]$/, nice: /^-n$/, coproc: null, ionice: /^-[cnpPu]$/, taskset: /^-[cp]$/, stdbuf: null, busybox: null, flock: /^-[wE]$/,
  sudo: /^-[ughpCDrtT]$/, doas: /^-[uC]$/, caffeinate: /^-[tw]$/, timeout: /^-[sk]$/, npx: PACKAGE_FLAG, bunx: PACKAGE_FLAG, pnpx: PACKAGE_FLAG, xargs: /^-[InPLsdEaJR]$/,
}));
const INLINE_FLAG = { js: /^(?:-[a-z]*[ep]|--eval|--print)$/, py: /^-[A-Za-z]*c$/, osa: /^-e$/, other: /^(?:-[a-zA-Z]*[eE]|-r)$/ };
const VALUE_FLAG = {
  js: /^(?:-r|--require|--import|--loader|--experimental-loader|-C|--conditions|--input-type|--env-file(?:-if-exists)?|--title|--watch-path|--test-(?:name-pattern|skip-pattern|reporter|reporter-destination|concurrency|timeout|shard|coverage-\w+))$/,
  py: /^-[WX]$/, osa: /^-[ls]$/, other: /^-[IMm]$/,
};
const SCRIPT_LANG = { '.js': 'js', '.mjs': 'js', '.cjs': 'js', '.ts': 'js', '.mts': 'js', '.py': 'py', '.sh': 'sh', '.bash': 'sh', '.zsh': 'sh', '.awk': 'awk' };
const LANGUAGES = [[/^(?:node|tsx|ts-node|bun)$/, 'js'], [/^python[\d.]*$/, 'py'], [/^osascript$/, 'osa'], [/^[gmn]?awk$/, 'awk'], [/^(?:perl|ruby|php)[\d.]*$/, 'other']];
const languageOf = (name) => LANGUAGES.find(([re]) => re.test(name))?.[1] ?? null;

const GIT_VALUE_FLAGS = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--super-prefix', '--config-env']);
export function gitCall(args) {
  let i = 0;
  while (i < args.length && args[i].startsWith('-') && args[i] !== '--') i += GIT_VALUE_FLAGS.has(args[i]) ? 2 : 1;
  if (args[i] === '--') i += 1;
  return { sub: args[i] ?? null, rest: args.slice(i + 1), before: args.slice(0, i) };
}

// The call behind `env`, `npx`, `timeout 5`, `xargs` and similar wrappers; `onEnv` gets the flags and settings of each `env`.
export function unwrap(call, onEnv) {
  for (let [bin, ...args] = call; bin !== undefined; [bin, ...args] = call) {
    const name = stem(bin);
    const packaged = PACKAGE_MANAGERS.has(name) && /^(?:exec|dlx|x)$/.test(args[0]);
    if (packaged) args.shift();
    if (!packaged && !WRAPPERS.has(name)) return call;
    if (packaged || name === 'npx') {
      const text = args.findIndex((a) => /^(?:-c|--call)$/.test(a));
      if (text >= 0 && args[text + 1]) return ['sh', '-c', args[text + 1]];
    }
    const takesValue = packaged ? PACKAGE_FLAG : WRAPPERS.get(name);
    let from = 0;
    while (from < args.length && /^(?:-.*|\d+(?:\.\d+)?[smhd]?|\w+=.*)$/s.test(args[from])) {
      if (name === 'env' && /^(?:-S|--split-string)$/.test(args[from])) { args.splice(from, 2, ...(args[from + 1] ?? '').split(/\s+/).filter(Boolean)); continue; }
      from += takesValue?.test(args[from]) ? 2 : 1;
    }
    if (name === 'env') onEnv?.(args.slice(0, from));
    if (name === 'flock') {
      from += 1;
      if (/^(?:-c|--command)$/.test(args[from])) return ['sh', ...args.slice(from)];
    }
    if (from >= args.length) return call;
    call = args.slice(from);
    if (name === 'xargs') {
      const flag = args.slice(0, from).findIndex((a) => /^-[IJ]/.test(a));
      const mark = flag < 0 ? null : args[flag].slice(2) || args[flag + 1];
      call = mark ? call.map((a) => a.replaceAll(mark, UNKNOWN)) : [...call, UNKNOWN];
    }
  }
  return call;
}

const operand = (args) => args.find((a) => !a.startsWith('-'));
const readsInput = ([bin = '', ...args]) => (SHELLS.has(stem(bin)) || /^(?:js|py|osa)$/.test(languageOf(stem(bin)))) && operand(args) === undefined && !args.some((a) => /^(?:-v|-V|-h|--version|--help)$/.test(a));
// What the program runs is not in its arguments: it, its script or its code is known only at run time, or comes on standard input.
function runsUnknown(call) {
  const argv = unwrap(call);
  const [bin = UNKNOWN, ...args] = argv;
  if (bin.startsWith(UNKNOWN) || readsInput(argv)) return true;
  return (SHELLS.has(stem(bin)) || /^(?:eval|source|\.)$/.test(bin) || Boolean(languageOf(stem(bin)))) && Boolean(operand(args)?.startsWith(UNKNOWN));
}

const INTERPRETERS = { py: 'python3', js: 'node', sh: 'bash' };
const isBlank = (word) => !word.replaceAll(UNKNOWN, '');
// `$SUDO cmd …`, `$PY -c code`: nobody knows which program stands in front, so the words after it count as a command, and as code for the interpreters that could take them.
function guessesFor(argv, { stdin }) {
  let at = 0;
  while (at < argv.length && isBlank(argv[at])) at += 1;
  const rest = argv.slice(at);
  if (!at || (!rest.length && stdin === undefined)) return [];
  const lang = SCRIPT_LANG[path.extname(rest[0] ?? '').toLowerCase()];
  const takers = lang ? [INTERPRETERS[lang]] : !rest.length || rest[0].startsWith('-') ? Object.values(INTERPRETERS) : [];
  return ['env', ...takers].filter(Boolean).map((bin) => [bin, ...rest]);
}

/**
 * Reports every program call (`on.call`, with the words before `env`, `sudo` and the like were taken off), code block (`on.code`), delete (`on.remove`), move (`on.move`), delete or start that the text hides while it names a delete (`on.hidden`), and unreadable or capped script (`on.unread`).
 */
export function walk(call, ctx, on) {
  if (!call.length) return;
  const inner = {
    read: readScript,
    list: listFolder,
    spent: { bytes: 0, files: 0, steps: 0 },
    from: { inline: true },
    ...ctx,
    depth: (ctx.depth ?? 0) + 1,
  };
  if (isTooDeep(ctx, call.join(' '), on)) return;
  const argv = unwrap(call, (given) => {
    for (const [i, a] of given.entries()) {
      const to = /^(?:-C|--chdir)$/.test(given[i - 1]) ? a : /^--chdir=/.test(a) ? a.slice(8) : null;
      if (to !== null) inner.cwd = isKnownFolder(to) && (inner.cwd !== null || path.isAbsolute(to)) ? path.resolve(inner.cwd ?? '/', nativePath(to, inner)) : null;
      if (a.startsWith('TMPDIR=')) inner.temp = a.slice(7);
    }
  });
  on.call?.(argv, inner, call);
  for (const guess of guessesFor(argv, inner)) walk(guess, inner, on);
  for (const piece of piecesOf(argv, inner)) {
    const from = piece.file ? { inline: false, file: piece.file } : { ...inner.from };
    if (piece.text === null) { on.unread?.(from); continue; }
    const next = { ...inner, from, cwd: 'cwd' in piece ? piece.cwd : inner.cwd, remote: inner.remote || piece.remote, beside: piece.beside, params: piece.params, held: piece.sameShell ? inner.held : undefined, functions: piece.sameShell ? inner.functions : undefined };
    if (piece.argv) walk(piece.argv, next, on); else readCode(piece, next, on);
  }
}

function isTooDeep(ctx, text, on) {
  if ((ctx.depth ?? 0) <= MAX_DEPTH) return false;
  if (NAMES_DELETE.test(text)) on.hidden?.(ctx);
  return true;
}

function* piecesOf([bin, ...args], ctx) {
  const name = stem(bin);
  const lang = languageOf(name);
  if (ctx.remote && !SHELLS.has(name) && !lang && name !== 'find') return;
  if (SHELLS.has(name) || name === 'source' || name === '.') {
    const script = args.findIndex((a, i) => !a.startsWith('-') && !/^-[a-z]*[oO]$/.test(args[i - 1] ?? ''));
    const c = args.findIndex((a) => /^-[a-z]*c$/.test(a));
    if (c >= 0 && (script < 0 || c < script)) yield { lang: 'sh', text: args[c + 1] ?? '', params: args.slice(c + 2) };
    else if (script < 0 && ctx.stdin !== undefined) yield { lang: 'sh', text: ctx.stdin };
    else if (script >= 0 && args[0] !== '-n') yield* scriptPieces([args[script]], 'sh', ctx, args.slice(script));
  } else if (name === 'eval' || name === 'trap') {
    yield { lang: 'sh', text: name === 'eval' ? args.join(' ') : args[0] ?? '', sameShell: true };
  } else if (name === 'ssh') {
    let i = 0;
    while (i < args.length && args[i].startsWith('-')) i += /^-[bcDEeFIiJLlmOopQRSWw]$/.test(args[i]) ? 2 : 1;
    if (args.length > i + 1) yield { lang: 'sh', text: args.slice(i + 1).join(' '), remote: true };
  } else if (name === 'find') {
    for (const { argv } of findStarts(args)) if (argv.length && !FIND_REMOVES.test(stem(argv[0]))) yield { argv: argv.map((a) => a.replaceAll('{}', UNKNOWN)) };
  } else if (name === 'git') {
    yield* gitPieces(gitCall(args));
  } else if (lang === 'awk') {
    yield* awkPieces(args, ctx);
  } else if (name === 'bun' && args[0] && !args[0].startsWith('-') && !/\.\w+$/.test(args[0])) {
    yield* packagePieces(args, ctx);
  } else if (lang) {
    yield* interpreterPieces(name, lang, args, ctx);
  } else if (PACKAGE_MANAGERS.has(name)) {
    yield* packagePieces(args, ctx);
  } else if (/[\\/]/.test(bin)) {
    yield* scriptPieces([bin], null, ctx, [bin, ...args]);
  }
}

export const FIND_REMOVES = /^(?:rm|rimraf|unlink)$/;
// The folders a `find` starts from, its own flags included, and the tests and actions after them.
export function splitFind(args) {
  const start = args.findIndex((a) => /^(?:-[a-zA-Z]{2,}|[(!])/.test(a) && !/^-[EHLPXdsx]+$/.test(a));
  return start < 0 ? { from: args, tests: [] } : { from: args.slice(0, start), tests: args.slice(start) };
}
// Every command a `find` starts, with the places of its `-exec` and of the `;` or `+` that ends it.
export function findStarts(args) {
  const out = [];
  for (let at = 0; at < args.length; at += 1) {
    if (!/^-(?:exec|execdir|ok|okdir)$/.test(args[at])) continue;
    const from = at;
    while (at < args.length && !/^(?:\\?;|\+)$/.test(args[at])) at += 1;
    out.push({ at: from, end: at, argv: unwrap(args.slice(from + 1, at)) });
  }
  return out;
}

// `find … | xargs rm` as the one call it amounts to: `find … -exec rm {} +`.
function findWithXargs([, ...args], xargs) {
  const { from, tests } = splitFind(args);
  const shown = tests.flatMap((a, i) => (/^-print0?$/.test(a) ? [i] : []));
  const chosen = shown.length === 1 ? tests.slice(0, shown[0]) : tests.length ? ['(', ...tests, ')'] : [];
  return ['find', ...from, ...chosen, '-exec', ...unwrap(xargs).map((a) => a.replaceAll(UNKNOWN, '{}')), '+'];
}

// `submodule foreach` runs its command in every submodule, so the folder is unknown.
function* gitPieces({ sub, rest }) {
  if (sub === 'submodule' && rest.includes('foreach')) {
    yield { lang: 'sh', text: rest.slice(rest.indexOf('foreach') + 1).filter((a, i) => i > 0 || !a.startsWith('--')).join(' '), cwd: null };
  } else if (sub === 'bisect' && rest[0] === 'run') {
    yield { argv: rest.slice(1) };
  } else if (sub === 'rebase') {
    for (const [i, a] of rest.entries()) {
      const text = /^(?:-x|--exec)$/.test(a) ? rest[i + 1] : /^--exec=/.test(a) ? a.slice(7) : null;
      if (text) yield { lang: 'sh', text };
    }
  }
}

function* awkPieces(args, ctx) {
  let i = 0;
  let isFile = false;
  for (; i < args.length && /^-./.test(args[i]) && args[i] !== '--'; i += 1) {
    if (args[i] === '-f') { isFile = true; yield* scriptPieces([args[(i += 1)] ?? ''], 'awk', ctx); } else if (/^-[vF]$/.test(args[i])) i += 1;
  }
  if (!isFile && args[i] !== undefined) yield { lang: 'awk', text: args[args[i] === '--' ? i + 1 : i] ?? '' };
}

function* interpreterPieces(name, given, args, ctx) {
  const lang = given === 'osa' && args.some((a, i) => /^javascript$/i.test(a) && args[i - 1] === '-l') ? 'js' : given;
  const inline = [];
  let i = 0;
  for (; i < args.length && args[i].startsWith('-') && args[i] !== '-'; i += 1) {
    const eq = args[i].startsWith('--') ? args[i].indexOf('=') : -1;
    const flag = eq < 0 ? args[i] : args[i].slice(0, eq);
    if (INLINE_FLAG[given].test(flag)) {
      inline.push((eq < 0 ? args[(i += 1)] : args[i].slice(eq + 1)) ?? '');
      if (lang === 'py') break;
    } else if (lang === 'py' && flag === '-m') {
      return;
    } else if (eq < 0 && VALUE_FLAG[given].test(flag)) {
      i += 1;
    }
  }
  if (inline.length) {
    yield { lang, text: inline.join('\n'), beside: args.slice(i + (lang === 'py' ? 1 : 0)).join(' ') };
    return;
  }
  if (args.includes('--check')) return;
  if (ctx.stdin !== undefined && (i >= args.length || args[i] === '-')) {
    yield { lang, text: ctx.stdin, beside: args.slice(i + 1).join(' ') };
    return;
  }
  const named = args.slice(i).filter((a) => !a.startsWith('-'));
  if (name === 'node' && args.includes('--test')) yield* scriptPieces(named.flatMap((p) => expandPattern(p, ctx)), lang, ctx);
  else yield* scriptPieces(named.filter((n) => !n.includes(UNKNOWN) && isReadable(ctx.cwd) && ctx.read(path.resolve(ctx.cwd, nativePath(n, ctx))) !== undefined).slice(0, 1), lang, ctx);
}

function* scriptPieces(names, lang, ctx, params) {
  if (ctx.remote || !isReadable(ctx.cwd)) return;
  for (let idx = 0; idx < names.length; idx += 1) {
    const name = names[idx];
    if (name.includes(UNKNOWN)) continue;
    const file = path.resolve(ctx.cwd, nativePath(name, ctx));
    const overBudget = ctx.spent.bytes > TOTAL_BYTES || ctx.spent.files >= MAX_SCRIPTS;
    if (overBudget) {
      const remaining = names.length - idx;
      yield { lang: lang ?? 'js', text: null, file: `${file}${remaining > 1 ? ` (+${remaining - 1} more over read cap)` : ''}` };
      return;
    }
    const text = ctx.read(file);
    if (text === undefined) continue;
    ctx.spent.files += 1;
    ctx.spent.bytes += text?.length ?? 0;
    const known = lang ?? SCRIPT_LANG[path.extname(file).toLowerCase()]
      ?? (text && /^#!.*\b(?:ba|z|da)?sh\b/.test(text) ? 'sh' : text && /^#!.*\bpython/.test(text) ? 'py' : text && /^#!.*\bnode\b/.test(text) ? 'js' : null);
    if (known) yield { lang: known, text, file, params };
  }
}

function* packagePieces(args, ctx) {
  if (!isReadable(ctx.cwd)) return;
  const into = args.findIndex((a) => /^(?:--prefix|-C|--dir|--cwd)$/.test(a));
  const start = into >= 0 && args[into + 1] ? path.resolve(ctx.cwd, args[into + 1]) : ctx.cwd;
  const words = args.filter((a, i) => !a.startsWith('-') && (into < 0 || i !== into + 1));
  const name = /^(?:run|run-script)$/.test(words[0]) ? words[1] : words[0] === 't' ? 'test' : words[0];
  if (!name) return;
  for (let dir = start; ; dir = path.dirname(dir)) {
    const file = path.join(dir, 'package.json');
    const text = ctx.read(file);
    if (text) {
      let scripts;
      try { scripts = JSON.parse(text).scripts ?? {}; } catch { scripts = {}; }
      for (const key of [`pre${name}`, name, `post${name}`]) {
        if (typeof scripts[key] === 'string') yield { lang: 'system', text: scripts[key], file, cwd: dir };
      }
      return;
    }
    if (path.dirname(dir) === dir) return;
  }
}

// ---- code ----

// Base64 or hex in the text that decodes to something code-like: quoted literals (joined ones as one), shell words, and lines wrapped at a fixed width.
function decoded(text) {
  const joined = text.replace(/["'`]\s*(?:\+\s*)?["'`]/g, '');
  const packed = new Set();
  for (const source of new Set([text, joined])) for (const [s] of source.matchAll(/(?<![\w+/=-])[A-Za-z0-9+/_-]{8,}={0,2}(?![\w+/=-])/g)) packed.add(s);
  for (const [s] of text.matchAll(/(?<![A-Za-z0-9+/_-])(?:[A-Za-z0-9+/_-]{40,}(?:\\n|\s)+)+[A-Za-z0-9+/_-]+={0,2}/g)) packed.add(s.replace(/\\n|\s/g, ''));
  const out = [];
  for (const s of packed) {
    if (/^(\w)\1+$/.test(s)) continue;
    const t = Buffer.from(s, /^(?:[a-f0-9]{2})+$/i.test(s) ? 'hex' : 'base64').toString('utf8');
    if (!t.includes('\ufffd') && /[\s({;]/.test(t) && !/[\0-\x08\x0e-\x1f]/.test(t)) out.push(t);
  }
  return out;
}

const OTHER_DELETES = /\b(?:rm_rf?|rm_r|remove_entry\w*|remove_tree|remove_dir_all)\b/;
// `s/…/…/`, `tr/…/…/` and `m/…/` hold patterns, unless an `e` flag runs the replacement.
const PATTERNS = /(?<![\w$@%&])(?:(?:s|tr|y)([/|#!,])(?:\\.|(?!\1).)*\1(?:\\.|(?!\1).)*\1(?![a-z]*e)|(?:m|qr)([/|#!,])(?:\\.|(?!\2).)*\2|(?<=(?:^|[(=~!;{&|]|\b(?:if|unless|and|or|not))\s*)\/(?:\\.|[^/\\\n])*\/)[a-z]*/g;
const namesOtherDelete = (text) => { const code = text.replace(PATTERNS, ' '); return NAMES_DELETE.test(code) || OTHER_DELETES.test(code); };

function readCode({ lang, text }, ctx, on) {
  on.code?.({ lang, text }, ctx);
  if (isTooDeep(ctx, text, on)) return;
  try {
    if (lang === 'sh') readShell(text, ctx, on);
    else if (lang === 'system') readSystemShell(text, ctx, on);
    else if (lang === 'other') { if (namesOtherDelete(text)) on.hidden?.(ctx); } else readActs(lang, text, ctx, on);
  } catch (e) {
    if (NAMES_DELETE.test(text)) on.hidden?.(ctx); else on.unread?.({ ...ctx.from, error: e.message });
  }
  for (const t of decoded(text)) {
    const inner = { ...ctx, depth: ctx.depth + 1, held: undefined, functions: undefined, from: { ...ctx.from, packed: true } };
    for (const as of ['js', 'py', 'sh']) readCode({ lang: as, text: t }, inner, on);
  }
}

function readActs(lang, text, ctx, on) {
  const { home, temp, cwd, from, beside } = ctx;
  for (const act of actsIn(lang, text, { home, temp, cwd, from, beside, runsUnknown, expand: (pattern, at) => matchesOf(pattern, { ...ctx, cwd: at }) })) {
    const here = { ...ctx, cwd: act.cwd, beside: undefined, params: undefined, held: undefined, functions: undefined, stdin: undefined, from: { ...from, line: act.line } };
    if (act.act === 'remove') on.remove?.(act, here);
    else if (act.act === 'move') on.move?.(act, here);
    else if (act.act === 'hidden') on.hidden?.(here);
    else if (act.act === 'eval') readCode(act, { ...here, depth: here.depth + 1 }, on);
    else {
      if ('into' in act) here.cwd = act.into === null || (here.cwd === null && !path.isAbsolute(act.into)) ? null : path.resolve(here.cwd ?? '/', act.into);
      if (act.argv) walk(act.argv, here, on); else (lang === 'awk' ? readShell : readSystemShell)(act.text, here, on);
    }
  }
}

const UNPACKERS = /^(?:gunzip|gzip|zcat|bzcat|bunzip2|xzcat|xz|zstdcat|zstd|openssl)$/;

function readSystemShell(given, ctx, on) {
  const text = systemShellText(given);
  if (namesSystemDelete(text)) on.hidden?.(ctx);
  readShell(text, ctx, on);
}

function readShell(text, ctx, on) {
  if (isTooDeep(ctx, text, on)) return;
  readProgram(text, ctx, (argv, here, { pipe, stdin, substituted }) => {
    const isFed = readsInput(unwrap(argv));
    if (isFed ? (NAMES_DELETE.test(pipe.said) || (pipe.said && pipe.unpacks)) : runsUnknown(argv) && NAMES_DELETE.test(substituted())) on.hidden?.(here);
    if (/^(?:echo|printf|cat)$/.test(argv[0])) pipe.said = `${pipe.said ?? ''} ${argv.slice(1).join(' ')} ${stdin ?? ''}`;
    if (UNPACKERS.test(argv[0])) pipe.unpacks = true;
    if (stem(argv[0]) === 'find') pipe.find = argv;
    walk(argv[0] === 'xargs' && pipe.find ? findWithXargs(pipe.find, argv) : argv, here, on);
  });
}
