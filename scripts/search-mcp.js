// Whole-tree search MCP tool in one call. The filesystem MCP's search_files returns no directories and times out on a large root.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import { opendir } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { resolveUnderRoot, credentialFiles } from './roots.js';
import { ok, fail } from './mcp-tool.js';
import './find-on-path.js'; // on Windows this puts Git for Windows' grep on PATH

const SKIP_DIRS = new Set([
  'node_modules', '.git', '.svn', '.hg', 'dist', 'build', '.next', '.nuxt', '.output', '.cache',
  'vendor', '.venv', 'venv', '__pycache__', 'target', 'Pods', 'DerivedData',
  '.Spotlight-V100', '.Trashes', '.fseventsd', '.TemporaryItems',
]);
const MAX_DEPTH = 12;
const DEFAULT_LIMIT = 100;

function toMatcher(query) {
  if (!/[*?]/.test(query)) {
    const needle = query.toLowerCase();
    return (rel) => rel.toLowerCase().includes(needle);
  }
  const source = query.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.');
  const re = new RegExp(`^${source}$`, 'i');
  const scoped = query.includes('/');
  return (rel) => re.test(scoped ? rel : path.basename(rel));
}

// Async so a walk over a large root never holds up other clients' calls (docs/plan/done/core-io-concurrency-hardening.md P1); `for await` closes each handle, also on a throw.
async function walk(base, matches) {
  const skipped = new Set();
  let unreadable = 0;
  let depthLimitReached = false;
  const stack = [[base, 0]];
  while (stack.length) {
    const [dir, depth] = stack.pop();
    let handle;
    try {
      handle = await opendir(dir);
    } catch {
      unreadable++;
      continue;
    }
    for await (const entry of handle) {
      const full = path.join(dir, entry.name);
      const isDir = entry.isDirectory();
      matches(full, isDir);
      if (!isDir) continue;
      if (SKIP_DIRS.has(entry.name)) skipped.add(entry.name);
      else if (depth >= MAX_DEPTH) depthLimitReached = true;
      else stack.push([full, depth + 1]);
    }
  }
  return { skipped, unreadable, depthLimitReached };
}

function omittedNote({ skipped, unreadable, depthLimitReached }) {
  const parts = [];
  if (skipped.size) parts.push(`skipped directories ${[...skipped].sort().join(', ')}`);
  if (depthLimitReached) parts.push(`depth limit ${MAX_DEPTH} reached`);
  if (unreadable) parts.push(`${unreadable} unreadable dir(s)`);
  return parts.length ? ` (omitted from search: ${parts.join('; ')})` : '';
}

const CAP_NOTE = 'truncated: raise limit or narrow path/glob';
const GREP_TIMEOUT_MS = 30_000;
const GREP_MAX_BUFFER = 4 * 1024 * 1024;
const GREP_ERROR_LINES_SHOWN = 3;
export const MAX_LINE_TEXT_CHARS = 400;

async function findPath(query, from, limit) {
  const base = resolveUnderRoot(from);
  const test = toMatcher(query);
  const found = [];
  const scope = await walk(base, (full, isDir) => {
    const rel = path.relative(base, full);
    if (test(rel)) found.push(isDir ? `${full}${path.sep}` : full);
  });
  const omitted = omittedNote(scope);
  if (!found.length) return `nothing matched "${query}" under ${base}${omitted}`;
  found.sort((a, b) => a.split(path.sep).length - b.split(path.sep).length || a.localeCompare(b));
  const head = found.slice(0, limit);
  const cap = found.length > head.length ? `, showing the first ${head.length} (${CAP_NOTE})` : '';
  return `${found.length} result(s) under ${base}${omitted}${cap}:\n${head.join('\n')}`;
}

function grepCutReason(err) {
  if (err?.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') return `output over the ${GREP_MAX_BUFFER / 1024 / 1024} MB capture limit`;
  if (err?.killed) return `timed out after ${GREP_TIMEOUT_MS / 1000} s`;
  return null;
}

const slashed = (text) => text.replace(/\\/g, '/');

function truncateLineText(text) {
  if (text.length <= MAX_LINE_TEXT_CHARS) return text;
  let cut = MAX_LINE_TEXT_CHARS;
  if (/[\uD800-\uDBFF]/.test(text[cut - 1]) && /[\uDC00-\uDFFF]/.test(text[cut])) cut--;
  return `${text.slice(0, cut)}… [+${text.length - cut} chars truncated]`;
}

// Anchors on base so Windows drive letters (C:/) and folder names containing -digits- never confuse match (:) vs context (-) lines.
export function parseGrepLine(line, base, isFile) {
  if (line === '--') return { kind: 'sep', prefix: '', text: '--' };
  const s = slashed(line);
  const sBase = slashed(base).replace(/\/+$/, '');
  let baseLen = 0;
  let rest = s;
  if (s.startsWith(`${sBase}/`)) {
    baseLen = sBase.length + 1;
    rest = s.slice(baseLen);
  } else if (s.startsWith(sBase) && /^[:-]\d+[:-]/.test(s.slice(sBase.length))) {
    const m = /^([:-])(\d+)\1/.exec(s.slice(sBase.length));
    if (m) {
      const end = sBase.length + m[2].length + 2;
      return { kind: m[1] === ':' ? 'match' : 'context', prefix: line.slice(0, end), text: line.slice(end) };
    }
  } else {
    const bare = /^(\d+)([:-])/.exec(s);
    if (bare) {
      const end = bare[1].length + 1;
      return { kind: bare[2] === ':' ? 'match' : 'context', prefix: line.slice(0, end), text: line.slice(end) };
    }
  }
  const re = /([:-])(\d+)\1/g;
  const candidates = [];
  for (let m = re.exec(rest); m; m = re.exec(rest)) {
    candidates.push({ idx: m.index, sep: m[1], len: m[0].length, rel: rest.slice(0, m.index), after: rest.slice(m.index + m[0].length) });
  }
  if (!candidates.length) return { kind: 'match', prefix: '', text: line };
  let picked = isFile ? candidates.find((c) => isFile(c.rel)) : null;
  if (!picked) {
    picked = candidates.find((c) => !/^[^\s]*\/[^\s]*[:-]\d+[:-]/.test(c.after)) || candidates[0];
  }
  const prefixEnd = baseLen + picked.idx + picked.len;
  return { kind: picked.sep === ':' ? 'match' : 'context', prefix: line.slice(0, prefixEnd), text: line.slice(prefixEnd) };
}

function formatGrepLine(parsed) {
  return parsed.kind === 'sep' ? '--' : `${parsed.prefix}${truncateLineText(parsed.text)}`;
}

function collapseSeparators(items) {
  const out = [];
  for (const item of items) {
    if (item.kind === 'sep') {
      if (!out.length || out[out.length - 1].kind === 'sep') continue;
    }
    out.push(item);
  }
  while (out.length && out[out.length - 1].kind === 'sep') out.pop();
  return out;
}

export function searchContent(query, from, glob, limit, context = 0) {
  const base = resolveUnderRoot(from);
  const ctx = context ?? 0;
  const args = ['-rniIE', '--binary-files=without-match', ...[...SKIP_DIRS].map((d) => `--exclude-dir=${d}`)];
  if (ctx > 0) args.push('-C', String(ctx));
  if (glob) args.push(`--include=${glob}`);
  args.push('-e', query, base);
  return new Promise((resolve) => {
    execFile('grep', args, { timeout: GREP_TIMEOUT_MS, maxBuffer: GREP_MAX_BUFFER }, (err, stdout, stderr) => {
      // grep on Windows joins the base and the rest with "/", so both sides are compared with one separator.
      const closed = credentialFiles().flatMap((file) => {
        const p = slashed(file);
        return [`${p}:`, `${p}-`];
      });
      const cutReason = grepCutReason(err);
      const raw = stdout || '';
      const whole = cutReason ? raw.slice(0, raw.lastIndexOf('\n') + 1) : raw;
      const keptRaw = whole.split('\n').filter((line) => line && !closed.some((prefix) => slashed(line).startsWith(prefix)));
      const fileCache = new Map();
      const isFile = (rel) => {
        if (fileCache.has(rel)) return fileCache.get(rel);
        let okFile = false;
        try { okFile = fs.statSync(path.join(base, rel)).isFile(); } catch {}
        fileCache.set(rel, okFile);
        return okFile;
      };
      const parsed = ctx > 0
        ? collapseSeparators(keptRaw.map((line) => parseGrepLine(line, base, isFile)))
        : keptRaw.map((line) => parseGrepLine(line, base, isFile));
      const matchCount = ctx > 0 ? parsed.filter((item) => item.kind === 'match').length : parsed.length;
      if (!matchCount) {
        if (cutReason) return resolve(`truncated, incomplete: grep ${cutReason} before any complete matching line; narrow path/glob`);
        if (err && err.code !== 1) return resolve(`error: ${stderr.trim() || err.message}`);
        return resolve(`no lines matched "${query}" under ${base} (omitted from search: directories ${[...SKIP_DIRS].join(', ')}; akimcp's credential files)`);
      }
      const head = parsed.slice(0, limit);
      while (ctx > 0 && head.length && head[head.length - 1].kind === 'sep') head.pop();
      const incomplete = cutReason ? ` (truncated, incomplete: grep ${cutReason}; the count is a lower bound, narrow path/glob)` : '';
      let cap = '';
      if (parsed.length > head.length) {
        if (ctx > 0) {
          const shownMatches = head.filter((item) => item.kind === 'match').length;
          cap = `, showing ${shownMatches} match(es) in ${head.length} output line(s) (${CAP_NOTE})`;
        } else {
          cap = `, showing the first ${head.length} (${CAP_NOTE})`;
        }
      }
      const errorLines = (stderr || '').split('\n').filter(Boolean);
      const more = errorLines.length > GREP_ERROR_LINES_SHOWN ? ` | … ${errorLines.length - GREP_ERROR_LINES_SHOWN} more` : '';
      const errors = errorLines.length ? `\ngrep errors (${errorLines.length} line(s)): ${errorLines.slice(0, GREP_ERROR_LINES_SHOWN).join(' | ')}${more}` : '';
      resolve(`${cutReason ? 'at least ' : ''}${matchCount} matching line(s)${incomplete}${cap}:${errors}\n${head.map(formatGrepLine).join('\n')}`);
    });
  });
}

export const provider = { id: 'search', title: 'Search (find_path, search_content)', required: true, register };

export function register(server) {
  server.registerTool(
    'find_path',
    {
      title: 'Find Path',
      annotations: { readOnlyHint: true, openWorldHint: false },
      description: 'Find files AND directories anywhere under the configured roots in one call — use this first when locating a project, repo, or file by name, instead of walking directories one level at a time. query is a case-insensitive substring by default ("mcp" finds aki-mcp-sv), or a glob when it contains * or ? ("*.config.js", "src/**/*.ts"). Globs without a slash match the basename. Skips node_modules/.git/build output automatically; the result names the skipped directories, the depth limit and unreadable directories it hit on line 1 as omitted from search. Directories come back with a trailing slash.',
      inputSchema: {
        query: z.string(),
        path: z.string().optional().describe('subdirectory to search under, absolute or relative to the root'),
        limit: z.number().optional(),
      },
    },
    async ({ query, path: from, limit }) => {
      try {
        return ok(await findPath(query, from, limit ?? DEFAULT_LIMIT));
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'search_content',
    {
      title: 'Search Content',
      annotations: { readOnlyHint: true, openWorldHint: false },
      description: 'Search file contents recursively under the configured roots and return file:line:text. Case-insensitive extended regex (grep -iE): put every alias in one query with | — "funnel|ingress|thay.*funnel" hits EN+VI+synonym in one call, no need for separate calls per term. Use after find_path when you need where a string actually appears. glob narrows by filename (e.g. "*.json"). Skips binaries and build/vendor directories (a no-match result lists them). A timed-out or over-capture search says incomplete on line 1.',
      inputSchema: {
        query: z.string(),
        path: z.string().optional(),
        glob: z.string().optional(),
        limit: z.number().optional(),
        context: z.number().int().min(0).max(10).optional().describe('Lines of context before/after each match (0-10)'),
      },
    },
    async ({ query, path: from, glob, limit, context }) => {
      try {
        return ok(await searchContent(query, from, glob, limit ?? DEFAULT_LIMIT, context ?? 0));
      } catch (e) {
        return fail(e);
      }
    },
  );
}
