// Which programs a shell text starts, with which arguments and in which folder, read from the text alone (docs/feat/security.md § Command guard). Runs nothing.
import path from 'node:path';
import { nativePath, patternText, tempNames } from './command-forms.js';
import { OWN_FOLDER, UNKNOWN, isKnownFolder, patternTest, takesEveryName } from './code-values.js';

const MAX_VALUES = 64;
const MAX_FOLDERS = 8;
const MAX_NAMES = 256;
const MAX_STEPS = 20_000;
const NAMES_PER_STEP = 100;

// ---- words ----

// `<<END`, its name not a digit: `1 << 2` is arithmetic.
const HEREDOC = /<<-?[ \t]*(['"\\]?)([A-Za-z_][\w-]*)['"]?/y;
const heredocAt = (s, i) => { HEREDOC.lastIndex = i; return HEREDOC.exec(s); };
// Where the body that starts at `from` ends, and where the text goes on.
function heredocBody(s, from, name) {
  const last = new RegExp(`^[ \\t]*${name}[ \\t\\r]*$`, 'gm');
  last.lastIndex = from;
  const m = last.exec(s);
  return m ? { end: m.index, next: m.index + m[0].length } : { end: s.length, next: s.length };
}
// The closing quote of `'…'`, or of `$'…'`, where a backslash guards the next character.
function singleQuoteEnd(s, i) {
  let end = s.indexOf("'", i + 1);
  if (s[i - 1] === '$') for (end = i + 1; end < s.length && s[end] !== "'"; end += 1) if (s[end] === '\\') end += 1;
  return end < 0 ? s.length : end;
}
const isCommentAt = (s, i) => s[i] === '#' && /[\s;&|()]/.test(s[i - 1] ?? ' ');
const lineEnd = (s, i) => { const end = s.indexOf('\n', i); return end < 0 ? s.length : end; };

function backtickEnd(s, i) { const end = s.indexOf('`', i + 1); return end < 0 ? s.length : end; }

function closingBracket(s, open) {
  const waiting = [];
  let depth = 0;
  for (let i = open; i < s.length; i += 1) {
    const c = s[i];
    if (c === '\\') i += 1;
    else if (c === "'") i = singleQuoteEnd(s, i);
    else if (c === '"') i = quoteEnd(s, i);
    else if (c === '`') i = backtickEnd(s, i);
    else if (c === '(') depth += 1;
    else if (c === ')' && --depth === 0) return i;
    else if (isCommentAt(s, i)) i = lineEnd(s, i) - 1;
    else if (c === '\n') for (const name of waiting.splice(0)) i = heredocBody(s, i + 1, name).next;
    else if (s.startsWith('<<<', i)) i += 2;
    else if (c === '<') { const m = heredocAt(s, i); if (m) { waiting.push(m[2]); i += m[0].length - 1; } }
  }
  return s.length;
}
function quoteEnd(s, i) {
  for (i += 1; i < s.length && s[i] !== '"'; i += 1) {
    if (s[i] === '\\') i += 1;
    else if (s.startsWith('$(', i)) i = closingBracket(s, i + 1);
    else if (s[i] === '`') i = backtickEnd(s, i);
  }
  return i;
}

const ESCAPES = { n: '\n', t: '\t', r: '\r' };
const unescaped = (s) => s.replace(/\\(?:x([\da-fA-F]{1,2})|([0-7]{1,3})|([\s\S]))/g, (_, hex, octal, c) => (hex ? String.fromCharCode(parseInt(hex, 16)) : octal ? String.fromCharCode(parseInt(octal, 8)) : ESCAPES[c] ?? c));

const KEYWORD = /^(?:if|then|elif|else|fi|while|until|for|select|do|done|case|esac|function|!|\{|\})$/;
const bareText = (word) => (word?.length === 1 && word[0].q === '' ? word[0].t : null);

// The text as a flat list: `{words, line}` for a command, `{key}`, `{op}`, `{fn}` for the name in front of a function body, `{open}` and `{close}` for brackets. A word is a list of `{t, q}` parts; an array literal keeps its words in `list`.
function tokensOf(text, { isArray = false } = {}) {
  const done = [];
  const waiting = [];
  let words = [];
  let parts = [];
  let skip = false;
  let given = null;
  let line = 1;
  const endWord = () => {
    if (parts.length) {
      if (skip === '<<<') given = parts; else if (!skip) words.push(parts);
      skip = false;
    }
    parts = [];
  };
  const endCommand = (op) => {
    endWord();
    let i = 0;
    for (; KEYWORD.test(bareText(words[i]) ?? ''); i += 1) {
      const key = bareText(words[i]);
      if (key === 'function') { i += 1; done.push({ fn: bareText(words[i]) ?? '' }); } else done.push({ key });
    }
    if (i < words.length) {
      const command = { words: words.slice(i), line, given };
      done.push(command);
      given = null;
      if (waiting.at(-1)?.command === null) waiting.at(-1).command = command;
    }
    words = [];
    // A line may break after `&&`, `||` and `|`.
    if (op && !(op === '\n' && /^(?:&&|\|\|?)$/.test(done.at(-1)?.op))) done.push({ op: op === '\n' ? ';' : op });
  };
  const add = (t, q = '') => {
    const last = parts.at(-1);
    if (last && last.q === q && q !== '$') last.t += t; else parts.push({ t, q });
  };
  const addQuoted = (s) => {
    add('', '"');
    let from = 0;
    const plain = (to) => { if (to > from) add(s.slice(from, to).replace(/\\(["\\$`])/g, '$1'), '"'); };
    for (let i = 0; i < s.length; i += 1) {
      if (s[i] === '\\') { i += 1; continue; }
      const end = s.startsWith('$(', i) ? closingBracket(s, i + 1) : s[i] === '`' ? backtickEnd(s, i) : -1;
      if (end < 0) continue;
      plain(i);
      add(s.slice(i, end + 1), '$');
      i = end;
      from = end + 1;
    }
    plain(s.length);
  };
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (c === "'") {
      const end = singleQuoteEnd(text, i);
      add(text.slice(i + 1, end), "'");
      i = end;
    } else if (c === '$' && text[i + 1] === "'") {
      const end = singleQuoteEnd(text, i + 1);
      add(unescaped(text.slice(i + 2, end)), "'");
      i = end;
    } else if (c === '"') {
      const end = quoteEnd(text, i);
      addQuoted(text.slice(i + 1, end));
      i = end;
    } else if (c === '\\') {
      if (text[i + 1] !== '\n') add(text[i + 1] ?? '', "'"); else line += 1;
      i += 1;
    } else if (c === '$' && text[i + 1] === '(') {
      const end = closingBracket(text, i + 1);
      add(text.slice(i, end + 1), '$');
      i = end;
    } else if (c === '`') {
      const end = backtickEnd(text, i);
      add(text.slice(i, end + 1), '$');
      i = end;
    } else if (c === '#' && !parts.length) {
      i = lineEnd(text, i) - 1;
    } else if (text.startsWith('<<<', i)) {
      endWord();
      skip = '<<<';
      i += 2;
    } else if ((c === '<' || c === '>') && text[i + 1] === '(' && !parts.length) {
      const end = closingBracket(text, i + 1);
      add(`$${text.slice(i + 1, end + 1)}`, '$');
      i = end;
    } else if (text.startsWith('<<', i)) {
      const m = heredocAt(text, i);
      if (m) { endWord(); waiting.push({ end: m[2], isPlain: Boolean(m[1]), command: null }); i += m[0].length - 1; } else i += 1;
    } else if (c === '>' || c === '<' || (c === '&' && text[i + 1] === '>')) {
      if (parts.length === 1 && /^\d$/.test(parts[0].t)) parts = [];
      endWord();
      if (c !== '&' && text[i + 1] === '&') i += 2; else { skip = true; if (/[>|]/.test(text[i + 1])) i += 1; }
    } else if (c === '\n') {
      endCommand('\n');
      line += 1;
      for (const here of waiting.splice(0)) {
        const { end, next } = heredocBody(text, i + 1, here.end);
        const stdin = text.slice(i + 1, end);
        if (here.command) here.command.stdin = stdin;
        // Without quotes around its name, the shell also runs the substitutions in the body.
        if (here.command && !here.isPlain) { addQuoted(stdin); here.command.body = parts; parts = []; }
        i = next;
        line += stdin.split('\n').length;
      }
    } else if (c === ';') {
      const ends = /^;(?:;&?|&)/.exec(text.slice(i, i + 3));
      endCommand(ends ? ';;' : ';');
      if (ends) i += ends[0].length - 1;
    } else if (c === '&' || c === '|') {
      const twice = text[i + 1] === c;
      endCommand(twice ? c + c : c);
      if (twice || (c === '|' && text[i + 1] === '&')) i += 1;
    } else if (c === '(' && !isArray && /^\w+\+?=$/.test(bareText(parts) ?? '')) {
      const end = closingBracket(text, i);
      parts.list = tokensOf(text.slice(i + 1, end), { isArray: true }).flatMap((x) => x.words ?? []);
      line += text.slice(i, end).split('\n').length - 1;
      i = end;
    } else if (c === '(' && parts.at(-1)?.q === '' && /[!*+?@]$/.test(parts.at(-1).t) && words.some((w) => !KEYWORD.test(bareText(w) ?? ''))) {
      // An extended pattern such as `!(keep)` stands for many names.
      parts.at(-1).t = `${parts.at(-1).t.slice(0, -1)}*`;
      i = closingBracket(text, i);
    } else if (c === '(' && text[i + 1] === '(' && !parts.length && closingBracket(text, i + 1) === closingBracket(text, i) - 1) {
      const end = closingBracket(text, i);
      add(text.slice(i, end + 1), "'");
      i = end;
    } else if (c === '(') {
      const isFunction = /^\(\s*\)/.exec(text.slice(i, i + 20));
      endWord();
      const name = isFunction && bareText(words.at(-1));
      if (name) {
        words.pop();
        if (bareText(words.at(-1)) === 'function') words.pop();
      }
      endCommand();
      if (name) { done.push({ fn: name }); i += isFunction[0].length - 1; } else done.push({ open: true });
    } else if (c === ')') {
      endCommand();
      done.push({ close: true });
    } else if (/\s/.test(c)) {
      endWord();
    } else {
      add(c);
    }
  }
  endCommand();
  return done;
}

// ---- structure ----

const ENDS = /^(?:then|elif|else|fi|do|done|esac|\})$/;

// Statements in order, each a chain of pipelines joined by `&&` and `||`. A token out of place ends its block and is passed over, so that no command is left unread.
function programOf(tokens) {
  let at = 0;
  const isEnd = (t) => t.close || t.op === ';;' || ENDS.test(t.key ?? '');
  const takes = (key) => tokens[at]?.key === key && Boolean(at += 1);
  const list = () => {
    const out = [];
    while (at < tokens.length && !isEnd(tokens[at])) if (tokens[at].op) at += 1; else out.push(statement());
    return out;
  };
  const statement = () => {
    const chain = [];
    for (let op = null; ; at += 1) {
      chain.push({ op, ...pipeline() });
      op = tokens[at]?.op;
      if (op !== '&&' && op !== '||') return { chain, isAside: op === '&' };
    }
  };
  const pipeline = () => {
    const isNot = takes('!');
    const stages = [];
    for (;; at += 1) {
      const node = command();
      if (node) stages.push(node);
      if (tokens[at]?.op !== '|') return { isNot, stages };
    }
  };
  const command = () => {
    const t = tokens[at];
    if (!t || t.op || isEnd(t)) return null;
    at += 1;
    if (t.fn !== undefined) {
      while (tokens[at]?.op === ';') at += 1;
      return { kind: 'function', name: t.fn, body: command() };
    }
    if (t.open) {
      const body = list();
      if (tokens[at]?.close) at += 1;
      return { kind: 'subshell', body };
    }
    if (t.words) return { kind: 'call', ...t };
    if (t.key === '!') return command();
    if (t.key === 'if') return branch();
    if (t.key === 'case') return choice();
    if (t.key === '{') { const body = list(); takes('}'); return { kind: 'group', body }; }
    const head = list();
    takes('do');
    const body = list();
    takes('done');
    return { kind: 'loop', head, body, isOver: /^(?:for|select)$/.test(t.key), isUntil: t.key === 'until' };
  };
  const branch = () => {
    const head = list();
    takes('then');
    const body = list();
    if (takes('elif')) return { kind: 'if', head, body, other: [{ chain: [{ op: null, stages: [branch()] }] }] };
    const other = takes('else') ? list() : null;
    takes('fi');
    return { kind: 'if', head, body, other };
  };
  // Between `;;` and the `)` of the next pattern stand only the pattern's own words.
  const choice = () => {
    const head = command();
    const branches = [];
    let isLast = bareText(head?.words?.at(-1)) === '*';
    for (;;) {
      let to = at;
      while (tokens[to]?.open || /^[;|]$/.test(tokens[to]?.op) || tokens[to]?.words?.length === 1) to += 1;
      if (!tokens[to]?.close) break;
      if (to > at) isLast ||= tokens.slice(at, to).some((t) => bareText(t.words?.[0]) === '*');
      at = to + 1;
      branches.push(list());
      if (tokens[at]?.op === ';;') at += 1;
    }
    takes('esac');
    return { kind: 'case', head, branches, isLast };
  };
  const all = [];
  for (; at < tokens.length; at += 1) all.push(...list());
  return all;
}

// ---- what a name and a pattern stand for ----

const unique = (list) => [...new Set(list)];
// `~` and `~name`, whose home folder stands beside this one.
export const atHome = (v, { home }) => v.replace(/^~([\w.-]*)(?=\/|$)/, (_, name) => (name ? path.join(path.dirname(home), name) : home));

function valuesOfWord(parts, held, ctx) {
  const plain = parts.length === 1 && parts[0].q === '' && /^\$\{?(?:\w+(?:\[[^\]]*\])?|[@*])\}?$/.test(parts[0].t);
  const each = (lists, join) => lists.reduce((all, list) => (all.length * list.length > MAX_VALUES ? [UNKNOWN] : all.flatMap((a) => list.map((v) => join(a, v)))), ['']);
  const lists = parts.map(({ t, q }) => {
    if (q === "'") return [t];
    if (q === '$') {
      const inner = t.replace(/^\$\(|^`|\)$|`$/g, '').trim();
      return [/^mktemp\b/.test(inner) ? `${ctx.temp}/${OWN_FOLDER}` : inner === 'pwd' ? ctx.cwd ?? UNKNOWN : UNKNOWN];
    }
    return each(t.split(/(\$\{(?:[^{}]|\{[^{}]*\})*\}|\$\w+|\$[@*#?])/).map((x, k) => {
      if (!(k % 2)) return [x];
      // Any other form, such as `${name%/*}`, changes the value.
      const [, name, sign, other] = /^(\w+|[@*#?])(?:\[[^\]]*\])?(?:$|:?([-=?])([\s\S]*)$)/.exec(x.replace(/^\$\{([\s\S]*)\}$|^\$/, '$1')) ?? [];
      return name === 'PWD' ? [ctx.cwd ?? UNKNOWN] : held.get(name) ?? (/[-=]/.test(sign) ? [UNKNOWN, ...valuesOfWord([{ t: other, q: '"' }], held, ctx)] : [UNKNOWN]);
    }), (a, b) => a + b);
  });
  let values = each(lists, (a, b) => a + b);
  if (plain) values = values.flatMap((v) => v.split(/\s+/).filter(Boolean));
  if (parts[0].q === '') values = values.map((v) => atHome(v, ctx));
  return parts.some((p) => p.q === '' && /[*?{[]/.test(p.t)) ? values.flatMap((v) => expandPattern(v, ctx)) : values;
}

// The names a glob or brace pattern stands for on the local disk; a trailing `*` also gives the parent folder because everything in it goes.
export function matchesOf(given, ctx) {
  if (!/[*?[]/.test(given) || given.includes(UNKNOWN)) return [given];
  const word = patternText(given);
  const parts = word.split('/');
  const last = parts.at(-1) ?? '';
  const parentDir = parts.slice(0, -1).join('/') || (word.startsWith('/') ? '' : '.');
  const whole = takesEveryName(last) || (/[*?[]/.test(last) && /\.app$/i.test(last)) ? [`${parentDir}/.`] : [];
  if (ctx.remote) return whole;
  if (ctx.cwd === null && !path.isAbsolute(word)) return [UNKNOWN];
  let found = [word.startsWith('/') ? '/' : ''];
  const below = (f, name) => f + (f && !f.endsWith('/') ? '/' : '') + name;
  for (const part of parts.filter(Boolean)) {
    if (!/[*?[]/.test(part)) { found = found.map((f) => below(f, part)); continue; }
    const re = patternTest(part);
    found = found.flatMap((f) => ctx.list(path.resolve(ctx.cwd ?? '/', nativePath(below(f, '') || '.', ctx))).filter((n) => re.test(n) && (part.startsWith('.') || !n.startsWith('.'))).map((n) => below(f, n)));
  }
  return [...whole, ...found];
}

const CHOICE = /^(.*?)\{([^{}]*,[^{}]*)\}(.*)$/s;
// As the shell does it: a pattern that matches nothing stays the word it was. A sequence such as `{1..9}` is read as any name.
export function expandPattern(word, ctx) {
  const words = [word.replace(/\{[^{},]+\.\.[^{},]+\}/g, '?*')];
  for (let at = 0; at < words.length;) {
    const m = CHOICE.exec(words[at]);
    if (!m) { at += 1; continue; }
    words.splice(at, 1, ...m[2].split(',').map((x) => m[1] + x + m[3]));
    if (words.length > MAX_NAMES) return [UNKNOWN];
  }
  return words.flatMap((w) => { const found = matchesOf(w, ctx); return found.length ? found : [w]; });
}

// ---- what can hold at each point: the folders, the values of every name ----

const either = (a, b) => unique([...a, ...b]);
const atMost = (max, list, otherwise) => (list.length > max ? [otherwise] : list);

// The state after a place that two ways lead to, with `unset` for a name only one of them sets.
function join(a, b, unset) {
  if (!a || !b || a === b) return a ?? b;
  const held = new Map(a.held);
  for (const name of either(a.held.keys(), b.held.keys())) {
    const [x, y] = [a.held.get(name), b.held.get(name)];
    if (x !== y) held.set(name, atMost(MAX_VALUES, either(x ?? unset, y ?? unset), UNKNOWN));
  }
  return {
    cwds: atMost(MAX_FOLDERS, either(a.cwds, b.cwds), null),
    held,
    before: a.before && b.before && either(a.before, b.before),
    pushed: a.pushed.length === b.pushed.length ? a.pushed.map((x, i) => either(x, b.pushed[i])) : [],
  };
}

// A name only one way sets can hold anything.
const merge = (a, b) => join(a, b, [UNKNOWN]);

// What a node leaves: `yes` when it succeeded and `no` when it failed, null where the text does not go on; `fell` when it may well fail and nothing in the text handles that.
const same = (state) => ({ yes: state, no: state, fell: state });
const after = (r) => merge(r.yes, r.fell);
const ENDED = same(null);

const DECLARES = /^(?:export|local|readonly|declare|typeset)$/;
const MOVES = /^(?:cd|pushd|popd)$/;
const READS_INTO = /^(?:read|mapfile|readarray|unset)$/;
const LOCKED = new Set(['HOME', 'USERPROFILE']);
const POSITION = /^(?:[1-9]\d*|[@*#])$/;
// Taken to succeed when the text does not handle their failure; what other programs answer is open.
const SUCCEEDS = /^(?:cd|pushd|popd|mkdir|touch|echo|printf|true|:|set|export|source|\.|trap|umask|shopt|shift)$/;

function heldAtStart({ held, home, temp, params }) {
  if (held) return held;
  const start = new Map(Object.entries({ HOME: [home], USERPROFILE: [home], ...Object.fromEntries(tempNames().map((name) => [name, [temp]])) }));
  for (const [i, value] of (params ?? []).entries()) start.set(String(i), [value]);
  if (params?.length > 1) for (const all of ['@', '*']) start.set(all, params.slice(1));
  return start;
}

/**
 * Calls `each(argv, here, seen)` for every program the text starts, once per folder it can run in. `here` is `ctx` at that point (`cwd`, `held`, `temp`, `stdin`, `from.line`); `seen` holds the `pipe` it stands in, its own `stdin`, and `substituted()`, the text of the substitutions read so far.
 */
export function readProgram(text, ctx, each) {
  const functions = ctx.functions ?? new Map();
  const defined = [];
  const traps = [];
  // Where a trap runs before the end of the text: at each `exit`, and at the end of a function that sets one, whose own names are gone later.
  let ended = null;
  const endAt = (state) => { ended = join(ended, clone(state), []); };
  let substituted = '';

  // A text that would take longer than this to follow counts as one that cannot be read.
  const spend = (steps) => {
    ctx.spent.steps += steps;
    if (ctx.spent.steps > MAX_STEPS) throw new Error('too many commands to read');
  };
  const clone = (state) => { spend(state.held.size / NAMES_PER_STEP); return { ...state, held: new Map(state.held) }; };

  const runList = (statements, given, env) => {
    let state = given;
    let last = { yes: state, no: state, fell: null };
    let hasEnded = false;
    for (const { chain, isAside } of statements) {
      const r = runChain(chain, isAside ? clone(state) : state, env);
      last = isAside ? same(state) : r;
      const next = after(last);
      // Past an `exit` the text is still read, with what held before it.
      if (next) state = next; else hasEnded = true;
    }
    return hasEnded ? ENDED : last;
  };

  const runChain = (chain, state, env) => {
    let yes = state;
    let no = state;
    let fell = null;
    for (const { op, isNot, stages } of chain) {
      const from = op === '||' ? no : yes;
      let r = runPipeline(stages, chain.length > 1 ? clone(from ?? state) : state, env);
      if (isNot) r = { yes: r.no, no: r.yes, fell: r.yes };
      if (!from) continue;
      if (op === '||') { yes = merge(yes, r.yes); no = r.no; fell = r.fell; } else { yes = r.yes; no = op ? merge(no, r.no) : r.no; fell = merge(fell, r.fell); }
    }
    return { yes, no, fell };
  };

  // Every stage but the last runs in a shell of its own.
  const runPipeline = (stages, state, env) => {
    if (!stages.length) return same(state);
    if (stages.length === 1) return runNode(stages[0], state, env);
    const pipe = {};
    let last = ENDED;
    for (const [i, node] of stages.entries()) last = runNode(node, clone(state), { ...env, pipe, isPiped: i > 0 });
    return same(merge(state, after(last)));
  };

  const runNode = (node, state, env) => {
    if (node.kind === 'call') return runCall(node, state, env);
    if (node.kind === 'group') return runList(node.body, state, env);
    if (node.kind === 'subshell') { runList(node.body, clone(state), env); return same(state); }
    if (node.kind === 'function') {
      if (!node.body) return same(state);
      const known = functions.get(node.name) ?? { bodies: [], isCalled: false };
      known.bodies.push(node.body);
      functions.set(node.name, known);
      defined.push(known);
      return same(state);
    }
    if (node.kind === 'if') {
      const test = runList(node.head, state, env);
      const isNot = merge(test.no, test.fell);
      const met = after(runList(node.body, clone(test.yes ?? state), env));
      return same(merge(met, node.other ? after(runList(node.other, clone(isNot ?? state), env)) : isNot));
    }
    if (node.kind === 'case') {
      if (node.head?.words) for (const word of node.head.words) valuesIn(word, state, env, node.head);
      const ends = node.branches.map((body) => after(runList(body, clone(state), env)));
      return same((node.isLast ? ends : [state, ...ends]).reduce(merge, null));
    }
    return runLoop(node, state, env);
  };

  const runLoop = ({ head, body, isOver, isUntil }, state, env) => {
    const left = [];
    const over = (isOver && head[0]?.chain[0].stages[0]?.words) || null;
    const values = over && atMost(MAX_VALUES, unique(over.length > 2 ? over.slice(2).flatMap((w) => valuesIn(w, state, env, head[0].chain[0].stages[0])) : state.held.get('@') ?? [UNKNOWN]), UNKNOWN);
    // `ran` is what the body leaves, `off` what holds when no further round follows.
    const round = (given) => {
      const start = clone(given);
      let [on, off] = [start, given];
      if (over) start.held.set(bareText(over[0]) ?? '', values);
      else {
        const { yes, no, fell } = runList(head, start, env);
        [on, off] = isUntil ? [merge(no, fell), yes] : [yes, merge(no, fell)];
      }
      const ran = after(runList(body, clone(on ?? start), { ...env, leaves: left }));
      return { ran: [ran, ...left].reduce(merge, null), off };
    };
    const first = round(state);
    const next = merge(state, first.ran);
    const isSettled = `${next.cwds}` === `${state.cwds}` && [...next.held].every(([name, v]) => `${v}` === `${state.held.get(name)}`);
    // Read once more with what the first round can leave behind.
    const last = isSettled ? first : round(next);
    return same(over ? merge(last.off, last.ran) : [last.off, ...left].reduce(merge, null));
  };

  // One `here` for each folder the command can run in.
  const placesFor = ({ line, stdin }, { cwds, held }, env, temps = held.get('TMPDIR')) => cwds.map((cwd) => ({
    ...ctx, cwd, held, functions, params: undefined, temp: temps?.length === 1 ? temps[0] : UNKNOWN, stdin: stdin ?? (env.isPiped ? undefined : ctx.stdin), from: { ...ctx.from, line: ctx.from.line ?? line },
  }));
  const readSubstitutions = (word, here) => {
    for (const { t, q } of [word, ...(word.list ?? [])].flat()) {
      if (q !== '$' || t.startsWith('$((')) continue;
      substituted += `${t} `;
      readProgram(t.replace(/^\$\(|^`|\)$|`$/g, ''), { ...here, held: new Map(here.held) }, each);
    }
  };
  const valuesIn = (word, state, env, node) => unique(placesFor(node, state, env).flatMap((here) => { readSubstitutions(word, here); return valuesOfWord(word, state.held, here); }));

  // `NAME=value`, `NAME+=value` or `NAME=(…)`: the name and what it can hold then; null for any other word.
  const assignmentIn = (word, { held }, heres) => {
    const m = word[0].q === '' && /^(\w+)(\+?)=([\s\S]*)$/.exec(word[0].t);
    if (!m) return null;
    const [, name, adds, rest] = m;
    const read = (w) => heres.flatMap((here) => valuesOfWord(w, held, here));
    const items = word.list?.flatMap((w) => read(bareText([w[0]])?.startsWith('[') ? [{ ...w[0], t: w[0].t.replace(/^\[[^\]]*\]=/, '') }, ...w.slice(1)] : w));
    const values = items ?? read([{ t: atHome(rest, ctx), q: '"' }, ...word.slice(1)]);
    const old = adds ? held.get(name) ?? [UNKNOWN] : [];
    return [name, atMost(MAX_VALUES, unique(items ? [...old, ...values] : adds ? old.flatMap((a) => values.map((v) => a + v)) : values), UNKNOWN)];
  };

  const runCall = (node, state, env) => {
    const { words, given, body } = node;
    spend(state.cwds.length);
    const heres = placesFor(node, state, env);
    for (const here of heres) for (const word of [...words, given, body].filter(Boolean)) readSubstitutions(word, here);

    const declares = DECLARES.test(bareText(words[0]) ?? '');
    const sets = [];
    let i = declares ? 1 : 0;
    for (; i < words.length; i += 1) {
      const set = assignmentIn(words[i], state, heres);
      if (set && !LOCKED.has(set[0])) sets.push(set); else if (!set && !declares) break;
      if (declares && bareText(words[0]) === 'local') env.locals?.add(set?.[0] ?? bareText(words[i]));
    }
    if (i >= words.length) {
      for (const [name, values] of sets) state.held.set(name, values);
      return { yes: state, no: state, fell: null };
    }
    const rest = words.slice(i);
    const lists = rest.map((w) => unique(heres.flatMap((here) => valuesOfWord(w, state.held, here))));
    const isPrefixed = /^(?:command|builtin)$/.test(lists[0][0]) && MOVES.test(lists[1]?.[0]);
    const [[name], ...args] = lists.slice(isPrefixed ? 1 : 0);

    if (MOVES.test(name)) return changeFolder(name, args, state);
    if (/^(?:exit|return|break|continue)$/.test(name)) {
      if (name === 'exit') endAt(state); else (name === 'return' ? env.returns : env.leaves)?.push(clone(state));
      return ENDED;
    }
    if (name === 'trap') {
      traps.push({ node, argv: lists.flat() });
      return { yes: state, no: state, fell: null };
    }
    if (READS_INTO.test(name) || (name === 'printf' && args[0]?.[0] === '-v')) for (const [v] of args) if (/^\w+$/.test(v)) state.held.set(v, [UNKNOWN]);
    const dashes = name === 'set' ? args.findIndex(([v]) => v === '--') : -1;
    if (name === 'shift' || dashes >= 0) {
      const all = name === 'shift' ? state.held.get('@') ?? [UNKNOWN] : unique(args.slice(dashes + 1).flat());
      for (const key of ['@', '*', ...[...state.held.keys()].filter((k) => /^[1-9]/.test(k))]) state.held.set(key, all);
    }
    const known = lists[0].length === 1 && functions.get(name);
    if (known && !env.calling?.includes(name)) return callFunction(name, known, args, state, env);

    const pipe = env.pipe ?? {};
    const temps = sets.find(([n]) => n === 'TMPDIR')?.[1];
    for (const here of placesFor(node, state, env, temps)) {
      const stdin = given ? valuesOfWord(given, state.held, here).join('\n') : node.stdin;
      const argv = heres.length > 1 ? rest.flatMap((w) => valuesOfWord(w, state.held, here)) : lists.flat();
      if (argv.length) each(argv, { ...here, stdin: stdin ?? here.stdin }, { pipe, stdin, substituted: () => substituted });
    }
    return { yes: state, no: state, fell: SUCCEEDS.test(name) ? null : state };
  };

  const changeFolder = (name, args, state) => {
    const to = name === 'popd' ? null : args.find(([v]) => !/^-[LPe@]$/.test(v));
    const from = state.cwds;
    const cwds = name === 'popd' ? state.pushed.at(-1) ?? [null]
      : to?.[0] === '-' ? state.before ?? [null]
        : from.flatMap((cwd) => (to?.length ? to : [ctx.home]).map((v) => (!isKnownFolder(v) || (cwd === null && !path.isAbsolute(v)) ? null : path.resolve(cwd ?? '/', nativePath(v, ctx)))));
    const pushed = name === 'pushd' ? [...state.pushed, from] : name === 'popd' ? state.pushed.slice(0, -1) : state.pushed;
    return { yes: { ...state, cwds: atMost(MAX_FOLDERS, unique(cwds), null), before: from, pushed }, no: state, fell: null };
  };

  // A body is read at each call, with that call's arguments, folder and names.
  const callFunction = (name, known, args, state, env) => {
    known.isCalled = true;
    const start = clone(state);
    for (const key of state.held.keys()) if (POSITION.test(key)) start.held.delete(key);
    const all = unique(args.flat());
    if (args.every((values) => values.length === 1)) args.forEach(([v], i) => start.held.set(String(i + 1), [v])); else args.forEach((_, i) => start.held.set(String(i + 1), all));
    if (all.length) for (const key of ['@', '*']) start.held.set(key, all);
    const locals = new Set();
    const returns = [];
    const trapsBefore = traps.length;
    const inside = { ...env, locals, returns, leaves: undefined, calling: [...(env.calling ?? []), name] };
    const end = [...known.bodies.map((body) => after(runNode(body, clone(start), inside))), ...returns].reduce(merge, null);
    if (!end) return ENDED;
    if (traps.length > trapsBefore) endAt(end);
    for (const key of new Set([...locals, ...[...start.held.keys(), ...state.held.keys()].filter((k) => POSITION.test(k))])) {
      if (state.held.has(key)) end.held.set(key, state.held.get(key)); else end.held.delete(key);
    }
    return same(end);
  };

  const first = { cwds: [ctx.cwd], held: heldAtStart(ctx), before: null, pushed: [] };
  const all = runList(programOf(tokensOf(text)), first, {});
  const last = after(all) ?? ended ?? first;
  const atTraps = join(after(all), ended, []) ?? first;
  for (const { node, argv } of traps) for (const here of placesFor(node, atTraps, {})) each(argv, here, { pipe: {}, substituted: () => substituted });
  // What nothing here calls may still be called by code out of sight, with arguments nobody knows.
  for (const known of defined) {
    if (known.isCalled) continue;
    known.isCalled = true;
    const start = clone(last);
    for (const key of last.held.keys()) if (POSITION.test(key)) start.held.delete(key);
    for (const body of known.bodies) runNode(body, clone(start), {});
  }
}
