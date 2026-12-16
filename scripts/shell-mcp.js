// Allowlist-gated shell MCP tool, in-house (npm `shell-mcp` has no real whitelist) — rationale: docs/plan/done/init.md
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import { isDenyGuardsEnabled, isFlagRule, loadAllowlist, loadAllowlistDirs } from './allowlist.js';
import { SETTINGS_PATH } from './userdata.js';
import { resolveUnderRoot, containedIn, refuseCredentialArgs } from './roots.js';
import { ok, err, fail } from './mcp-tool.js';
import { served } from './mcp-name.js';
import { shapeForModel } from './output-shape.js';
import { launchOf } from './find-on-path.js';

// Interpreters run a script argument, so trust follows the script's path, not the binary on PATH; shells are excluded because their argument is arbitrary code, not a file.
const INTERPRETERS = new Set(['node', 'python', 'python3', 'bun', 'deno', 'tsx', 'ruby', 'perl', 'php']);
// ls-remote takes no arguments: a URL argument lets git's ext:: transport spawn an arbitrary process; the bare form only queries the configured remote.
const GIT_NO_ARGS_SUBCOMMANDS = new Set(['ls-remote']);
// Where a refused command can be added. setting.json is read on every call, so an entry added there works on the next one, no restart (owner: an AI adds a missing command itself instead of asking).
const HOW_TO_ADD = (entry) => `add ${entry} to shell.allowlist.added in ${SETTINGS_PATH} (live on the next call) or in the control panel, section 6`;
const COMMAND_TIMEOUT_MS = 10_000;
const MAX_CAPTURE_BYTES = 32 * 1024 * 1024; // what the process may print before it is stopped; what the model reads is bounded separately by shapeForModel

// A listed git subcommand that also has write forms (branch -D, tag -d, remote set-url, diff --output=<file>) is allowed in its read form only.
// Bare `git` on the allowlist skips this: it means everything, the owner's call (docs/feat/security.md § Design stance).
const isListFlag = (a) => a === '-l' || a === '--list';
const GIT_READ_FORMS = {
  branch: (a) => a.every((x) => ['-a', '-r', '-v', '-vv', '-l', '--list', '--all', '--remotes', '--verbose', '--show-current'].includes(x)),
  tag: (a) => a.every((x, i) => ['-l', '--list', '-n'].includes(x) || x.startsWith('--sort=') || (!x.startsWith('-') && a.slice(0, i).some(isListFlag))),
  remote: (a) => a.length === 0 || (a.length === 1 && a[0] === '-v') || (['show', 'get-url'].includes(a[0]) && a.length === 2 && !a[1].startsWith('-')),
};

const binStem = (bin) => path.basename(bin).replace(/\.(exe|cmd|bat)$/i, '').toLowerCase();

// E4 — `env` de-prefixing (F2): `env` is never matched as an allowlist binary. Strip leading `VAR=value` assignments and check the real binary.
export function unwrapEnv(bin, args) {
  let curBin = bin;
  let curArgs = args;
  while (binStem(curBin) === 'env') {
    let i = 0;
    while (i < curArgs.length) {
      const tok = curArgs[i];
      if (tok === '--') {
        i += 1;
        break;
      }
      if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(tok)) {
        i += 1;
        continue;
      }
      if (tok.startsWith('-')) {
        throw new Error(`"env" flags (${tok}) are not allowed — pass "env VAR=value <command> …" without flags`);
      }
      break;
    }
    if (i >= curArgs.length) {
      throw new Error('"env" requires a command to run ("env VAR=value <command> …"); bare env is not allowed');
    }
    curBin = curArgs[i];
    curArgs = curArgs.slice(i + 1);
  }
  return { bin: curBin, args: curArgs };
}

// E3 — Flag-aware / script-path-only entry matcher (F1).
export function checkFlagRule(rule, bin, args) {
  if (Array.isArray(rule.standaloneFlags) && args.length === 1 && rule.standaloneFlags.includes(args[0])) {
    return { ok: true };
  }
  const allowed = new Set(rule.flags);
  const flagAllowed = (tok) => {
    if (tok.startsWith('--')) return allowed.has(tok.split('=', 1)[0]);
    if (allowed.has(tok)) return true;
    if (/^-[A-Za-z0-9]{2,}$/.test(tok)) {
      return [...tok.slice(1)].every((ch) => allowed.has(`-${ch}`));
    }
    return false;
  };

  if (rule.leadingOnly) {
    let i = 0;
    while (i < args.length) {
      const tok = args[i];
      if (tok === '--') {
        i += 1;
        break;
      }
      if (tok === '-') {
        return { ok: false, reason: `"${bin} -" reads code from stdin and is not allowed in this preset` };
      }
      if (!tok.startsWith('-')) break;
      if (!flagAllowed(tok)) {
        return { ok: false, reason: `"${bin} ${tok}" is not allowed in this preset (inline eval / disallowed flag)` };
      }
      i += 1;
    }
    if (rule.requirePositional && i >= args.length) {
      return { ok: false, reason: `"${bin}" requires a script path in this preset (interactive REPL is not allowed)` };
    }
    return { ok: true };
  }

  let positionalCount = 0;
  let afterDoubleDash = false;
  for (const tok of args) {
    if (afterDoubleDash) {
      positionalCount += 1;
      continue;
    }
    if (tok === '--') {
      afterDoubleDash = true;
      continue;
    }
    if (tok.startsWith('-') && tok.length > 1) {
      if (!flagAllowed(tok)) {
        return { ok: false, reason: `"${bin} ${tok}" is not allowed in this preset (allowed flags: ${rule.flags.join(' ') || 'none'})` };
      }
    } else {
      positionalCount += 1;
    }
  }
  if (rule.positional === false && positionalCount > 0) {
    return { ok: false, reason: `"${bin}" does not allow positional arguments in this preset` };
  }
  if (rule.requirePositional && positionalCount === 0) {
    return { ok: false, reason: `"${bin}" requires a target path argument in this preset` };
  }
  return { ok: true };
}

// E5 — Shared seatbelt deny layer across all presets (best-effort argv check; disabled only when shell.allowlist.denyGuards === false).
const DENY_NOTE = 'Seatbelt guard (set shell.allowlist.denyGuards: false in setting.json only if you intentionally want raw access; note this layer checks argv only and cannot inspect code inside scripts or interpreters).';

function extractNonFlagPaths(args) {
  const paths = [];
  let afterDash = false;
  for (const a of args) {
    if (afterDash) {
      paths.push(a);
    } else if (a === '--') {
      afterDash = true;
    } else if (!a.startsWith('-') || a === '-') {
      paths.push(a);
    }
  }
  return paths;
}

function hasShortFlag(args, ch) {
  for (const a of args) {
    if (a === '--') break;
    if (a.startsWith('-') && !a.startsWith('--') && a.slice(1).includes(ch)) return true;
  }
  return false;
}

const SYSTEM_CHMOD_ROOTS = new Set(['/', '/usr', '/etc', '/bin', '/sbin', '/System', '/Library', '/var']);
const SYSTEM_CHMOD_SUBTREES = ['/usr/', '/etc/', '/bin/', '/sbin/', '/System/', '/Library/'];

function isDangerousRmTarget(rawPath, cwd) {
  const trimmed = rawPath.trim();
  if (!trimmed) return true;
  if (trimmed === '/' || trimmed === '/*' || /^\/+\*?$/.test(trimmed)) return true;
  if (trimmed === '~' || trimmed === '~/' || trimmed === '~/*' || trimmed === '$HOME' || trimmed === '${HOME}') return true;
  if (trimmed === '..' || trimmed === '../' || trimmed === '..\\') return true;
  const home = os.homedir();
  const norm = path.posix.normalize(trimmed.replace(/\\/g, '/'));
  if (norm === '/' || norm === '/*') return true;
  if (home) {
    const resolved = cwd ? path.resolve(cwd, trimmed) : path.isAbsolute(trimmed) ? path.resolve(trimmed) : null;
    if (resolved && (resolved === '/' || resolved === home || resolved === path.join(home, '*'))) return true;
  }
  return false;
}

function findGitSubcommand(args) {
  const valueFlags = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--super-prefix', '--config-env']);
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (a === '--') return { sub: args[i + 1] || null, subArgs: args.slice(i + 2) };
    if (valueFlags.has(a)) {
      i += 1;
      continue;
    }
    if (a.startsWith('-')) continue;
    return { sub: a, subArgs: args.slice(i + 1) };
  }
  return { sub: null, subArgs: [] };
}

export const DENY_RULES = [
  {
    id: 'rm-root-home',
    match(base, args, cwd) {
      if (base !== 'rm') return null;
      if (args.some((a) => a === '--no-preserve-root' || a.startsWith('--no-preserve-root='))) {
        return '"rm --no-preserve-root" is refused by deny guard: target a specific project path instead.';
      }
      const paths = extractNonFlagPaths(args);
      if (paths.length === 0 && (hasShortFlag(args, 'r') || hasShortFlag(args, 'R') || hasShortFlag(args, 'f') || args.includes('--recursive') || args.includes('--force'))) {
        return '"rm" with recursive/force flags and no target path is refused by deny guard: pass an explicit relative or project path.';
      }
      const bad = paths.find((p) => isDangerousRmTarget(p, cwd));
      if (bad) {
        return `"rm ${bad}" is refused by deny guard (root, home, or parent-root target): name the exact directory or file inside your workspace instead.`;
      }
      return null;
    },
  },
  {
    id: 'chmod-system',
    match(base, args) {
      if (base !== 'chmod' && base !== 'chown') return null;
      const recursive = hasShortFlag(args, 'R') || args.includes('--recursive');
      if (!recursive) return null;
      const paths = extractNonFlagPaths(args);
      // First non-flag arg of chmod/chown is mode/owner, remaining are target paths
      const targets = paths.slice(1);
      const hit = targets.find((p) => {
        const clean = p.replace(/\/+\*?$/, '') || '/';
        return SYSTEM_CHMOD_ROOTS.has(clean) || SYSTEM_CHMOD_SUBTREES.some((prefix) => clean.startsWith(prefix.slice(0, -1)) && (clean === prefix.slice(0, -1) || clean.startsWith(prefix)));
      });
      if (hit) {
        return `"${base} -R" on system path "${hit}" is refused by deny guard: scope permission changes to your project directory.`;
      }
      return null;
    },
  },
  {
    id: 'disk-raw',
    match(base, args) {
      if (base === 'mkfs' || base.startsWith('mkfs.') || base === 'fdisk' || base === 'parted' || base === 'wipefs') {
        return `"${base}" is refused by deny guard: disk partitioning and formatting commands are blocked.`;
      }
      if (base === 'dd' && args.some((a) => /^of=(\/dev\/|\\\\\.\\)/i.test(a))) {
        return '"dd of=/dev/…" is refused by deny guard: raw block-device writes are blocked.';
      }
      if (base === 'diskutil' && typeof args[0] === 'string' && /^erase/i.test(args[0])) {
        return `"diskutil ${args[0]}" is refused by deny guard: disk erasure commands are blocked.`;
      }
      return null;
    },
  },
  {
    id: 'power-session',
    match(base) {
      if (['shutdown', 'reboot', 'halt', 'poweroff', 'killall'].includes(base)) {
        const alt = base === 'killall' ? ' Kill a specific PID you started instead of killall.' : '';
        return `"${base}" is refused by deny guard: host power and session-wide process termination commands are blocked.${alt}`;
      }
      return null;
    },
  },
  {
    id: 'privilege-escalation',
    match(base) {
      if (['sudo', 'su', 'doas'].includes(base)) {
        return `"${base}" is refused by deny guard: privilege escalation bypasses the allowlist; ask the owner to run privileged commands directly.`;
      }
      return null;
    },
  },
  {
    id: 'git-destructive',
    match(base, args) {
      if (base !== 'git') return null;
      for (const a of args) {
        if (a === '--') break;
        if (a === '-c' || a.startsWith('-c=') || a === '--config-env' || a.startsWith('--config-env=')) {
          return '"git -c / --config-env" is refused by deny guard (config-supplied commands can execute arbitrary code).';
        }
      }
      const { sub, subArgs } = findGitSubcommand(args);
      if (!sub) return null;
      if (sub === 'config') {
        return '"git config" is refused by deny guard: edit git settings manually instead of from an AI tool call.';
      }
      if (sub === 'push') {
        const forced = subArgs.some((a) => a === '--force' || a === '-f' || (a.startsWith('-') && !a.startsWith('--') && a.slice(1).includes('f')));
        if (forced) {
          return '"git push --force / -f" is refused by deny guard: use a normal "git push" or "git push --force-with-lease" instead.';
        }
      }
      if (sub === 'reset' && subArgs.includes('--hard')) {
        return '"git reset --hard" is refused by deny guard (discards uncommitted work): use "git stash" or targeted "git restore <file>" instead.';
      }
      if (sub === 'clean') {
        const hasForce = subArgs.includes('--force') || hasShortFlag(subArgs, 'f');
        const hasDirOrIgnored = subArgs.includes('-d') || hasShortFlag(subArgs, 'd') || hasShortFlag(subArgs, 'x') || hasShortFlag(subArgs, 'X');
        if (hasForce && hasDirOrIgnored) {
          return `"git clean ${subArgs.join(' ')}" is refused by deny guard (irreversibly deletes untracked files): run "git clean -n" to inspect and remove specific paths instead.`;
        }
      }
      if (sub === 'filter-branch' || sub === 'filter-repo') {
        return `"git ${sub}" is refused by deny guard: history-rewriting commands must be run manually by the owner.`;
      }
      return null;
    },
  },
  {
    id: 'publish-delete',
    match(base, args) {
      if (['npm', 'pnpm', 'yarn'].includes(base)) {
        const sub = args.find((a) => !a.startsWith('-'));
        if (sub === 'publish' || sub === 'unpublish') {
          return `"${base} ${sub}" is refused by deny guard: package registry publishing/unpublishing is blocked by default (use "${base} pack" to verify, or run publish manually).`;
        }
      }
      if (base === 'gh' && args[0] === 'release' && args[1] === 'delete') {
        return '"gh release delete" is refused by deny guard: deleting public releases must be done manually by the owner.';
      }
      if (base === 'docker' && args[0] === 'system' && args[1] === 'prune' && args.includes('--volumes')) {
        return '"docker system prune --volumes" is refused by deny guard: use "docker system prune" without --volumes so named data volumes are preserved.';
      }
      if (base === 'kubectl' && args[0] === 'delete' && (args[1] === 'namespace' || args[1] === 'ns')) {
        return `"kubectl delete ${args[1]}" is refused by deny guard: deleting an entire Kubernetes namespace must be done manually by the owner.`;
      }
      if (base === 'dropdb') {
        return '"dropdb" is refused by deny guard: dropping a database must be done manually by the owner.';
      }
      return null;
    },
  },
];

export function assertNotDenied(bin, args, cwd) {
  if (!isDenyGuardsEnabled()) return;
  const base = binStem(bin);
  for (const rule of DENY_RULES) {
    const reason = rule.match(base, args, cwd);
    if (reason) throw new Error(`${reason} ${DENY_NOTE}`);
  }
}

// A zone under a symlink (macOS /var, a linked ~/.claude) must compare in real form or no script in it matches; a zone that does not exist yet stays as typed.
const realOrSelf = (dir) => {
  try {
    return fs.realpathSync(dir);
  } catch {
    return dir;
  }
};

// realpath first so a symlink pointing out of a zone can't masquerade as being inside it; a non-existent path can't be a trusted script, so a throw here is a correct "no".
function underTrusted(p, dirs) {
  try {
    const abs = fs.realpathSync(path.resolve(p));
    return dirs.some((dir) => containedIn(abs, realOrSelf(dir)));
  } catch {
    return false;
  }
}

function preallowedByDir(bin, args) {
  const dirs = loadAllowlistDirs();
  if (!dirs.length) return false;
  if (bin.includes('/') || bin.includes('\\')) {
    if (!underTrusted(bin, dirs)) return false;
    try {
      fs.accessSync(fs.realpathSync(path.resolve(bin)), fs.constants.X_OK);
      return true;
    } catch {
      return false;
    }
  }
  if (INTERPRETERS.has(path.basename(bin))) {
    // The script must be the first argument: a flag before it (`node --eval=<code> zone/x.js`, `node --require ./evil.js zone/x.js`, `python3 -c <code> zone/x.py`) is code the zone never vouched for.
    return Boolean(args[0]) && !args[0].startsWith('-') && underTrusted(args[0], dirs);
  }
  return false;
}

export class Shell {
  // No backslash: `execFile` never spawns a shell, so it is an inert literal everywhere and a path separator on Windows.
  static DANGEROUS_CHARS = /[;&|`$<>\n]/;

  // Only metacharacters outside quotes can chain or redirect (execFile spawns no shell, so `grep -E 'foo$'` is inert); validate a quote-stripped view matching tokenize()'s quote model.
  static unquotedView(command) {
    let out = '';
    let quote = null;
    for (const char of command) {
      if (quote) {
        if (char === quote) quote = null;
      } else if (char === '"' || char === "'") {
        quote = char;
      } else {
        out += char;
      }
    }
    return out;
  }

  // Quotes group an argument and are then stripped, as a shell would. Splitting on whitespace alone left them in the argv, so `find -name "*.ts"` silently searched for a name containing quote marks.
  static tokenize(command) {
    const tokens = [];
    let current = '';
    let started = false;
    let quote = null;
    for (const char of command.trim()) {
      if (quote) {
        if (char === quote) quote = null;
        else current += char;
      } else if (char === '"' || char === "'") {
        quote = char;
        started = true;
      } else if (/\s/.test(char)) {
        if (started) tokens.push(current);
        current = '';
        started = false;
      } else {
        current += char;
        started = true;
      }
    }
    if (quote) throw new Error('unterminated quote');
    if (started) tokens.push(current);
    return tokens;
  }

  parse(command) {
    if (typeof command !== 'string' || command.trim() === '') {
      throw new Error('empty command');
    }
    if (Shell.DANGEROUS_CHARS.test(Shell.unquotedView(command))) {
      throw new Error('command chaining/redirection is not allowed');
    }
    const [bin, ...args] = Shell.tokenize(command);
    if (!bin) throw new Error('empty command');
    return { bin, args };
  }

  checkPermission(rawBin, rawArgs, cwd) {
    const { bin, args } = unwrapEnv(rawBin, rawArgs);
    const allowlist = loadAllowlist();
    let permitted = false;
    let flagFailure = null;

    if (Object.hasOwn(allowlist, bin)) {
      const rule = allowlist[bin];
      if (rule === null || rule === true) {
        permitted = true;
      } else if (Array.isArray(rule)) {
        if (rule.includes(args[0])) {
          if (bin === 'git') {
            if (GIT_NO_ARGS_SUBCOMMANDS.has(args[0]) && args.length > 1) {
              throw new Error(`"git ${args[0]}" only allowed with no further arguments — a repository/URL argument can smuggle code execution via git's transport helpers (ext::, --upload-pack=). To list a remote's tags use the git tool: op=tags, remote=<configured remote name>.`);
            }
            if (args.some((a) => a.startsWith('--output')) || (Object.hasOwn(GIT_READ_FORMS, args[0]) && !GIT_READ_FORMS[args[0]](args.slice(1)))) {
              throw new Error(`"git ${args.join(' ')}" is a write form: only the read forms of "git ${args[0]}" are allowed (e.g. git branch -a, git tag -l 'v*', git remote -v). To allow every git command, ${HOW_TO_ADD('bare "git"')}.`);
            }
          }
          permitted = true;
        }
      } else if (isFlagRule(rule)) {
        const check = checkFlagRule(rule, bin, args);
        if (check.ok) permitted = true;
        else flagFailure = check.reason;
      }
    }

    if (!permitted && preallowedByDir(bin, args)) {
      permitted = true;
    }

    if (!permitted) {
      if (flagFailure) {
        throw new Error(`${flagFailure}. To allow every form of "${bin}", ${HOW_TO_ADD(`"${bin}"`)} or switch presets in the control panel, section 6.`);
      }
      const listed = Object.hasOwn(allowlist, bin) && Array.isArray(allowlist[bin])
        ? ` — "${bin}" is limited to: ${allowlist[bin].join(', ')}`
        : ' is not in the allowlist';
      throw new Error(`"${bin}${args[0] ? ` ${args[0]}` : ''}"${listed}. To allow it, ${HOW_TO_ADD(`"${bin}" (any subcommand) or ["${bin}", "<subcommand>", …]`)}.`);
    }

    assertNotDenied(bin, args, cwd);
  }

  run(bin, args, cwd, signal) {
    return new Promise((resolve) => {
      execFile(...launchOf(bin, args), { cwd, timeout: COMMAND_TIMEOUT_MS, maxBuffer: MAX_CAPTURE_BYTES, windowsHide: true, signal }, (error, stdout, stderr) => {
        const shapeStreams = () => shapeForModel([stdout, stderr && `[stderr]\n${stderr}`].filter(Boolean).map((s) => s.replace(/\n+$/, '')).join('\n'));
        if (!error) return resolve(ok((stderr ? shapeStreams() : shapeForModel(stdout)) || '(no output)'));
        // A failing command's stdout is often the useful part (test failures, grep's partial hits), so it is returned with stderr and the reason.
        const reason = error.killed ? `timed out after ${COMMAND_TIMEOUT_MS / 1000}s` : typeof error.code === 'number' ? `exit code ${error.code}` : error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' ? 'output exceeded the capture limit, the rest was dropped' : error.code === 'ENOENT' ? `"${bin}" is not an executable on PATH (on Windows: grep, tail and the other Unix tools come with Git for Windows; a PowerShell cmdlet or a .cmd shim other than npm and npx cannot be run by this tool)` : error.message;
        resolve(err(`[${reason}]\n${shapeStreams()}`.trimEnd()));
      });
    });
  }

  async execute(command, cwd, signal) {
    let bin, args, dir;
    try {
      ({ bin, args } = this.parse(command));
      dir = resolveUnderRoot(cwd);
      this.checkPermission(bin, args, dir);
      refuseCredentialArgs(args, dir);
    } catch (e) {
      return fail(e);
    }
    return this.run(bin, args, dir, signal);
  }
}

const shell = new Shell();

export const provider = { id: 'shell', title: 'Shell (allowlisted commands)', required: true, register };

export function register(server) {
  server.registerTool(
    'run_cmd',
    {
      title: 'Run Command',
      // destructive: the owner's allowlist can hold write commands (git commit/push).
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
      description: 'Run one allowlisted shell command. Default set is inspection-first (ls, cat, grep, head, tail, stat, git status/log/diff/show, …); the owner extends it in the panel. Output: ANSI removed, repeats counted; past ~20k chars only start and end are shown, the full text saved to a file the output names. stderr follows under [stderr]; a failure adds the exit code. Commands stop after 10s; a dev server or watch fits ' + served('task_start') + '. Dedicated tools are cheaper: find_path/search_content, read_text_file, git (find is not allowlisted: its flags escape read-only). cwd: absolute path under an allowed root, or relative to the first root. One command per call, no chaining/redirection.',
      inputSchema: { command: z.string(), cwd: z.string().optional() },
    },
    ({ command, cwd }, { signal }) => shell.execute(command, cwd, signal),
  );
}
