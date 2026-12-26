// Allowlist-gated shell MCP tool, in-house (npm `shell-mcp` has no real whitelist) — rationale: docs/plan/done/init.md
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import { isFlagRule, loadAllowlistDirs, loadAllowlistState } from './allowlist.js';
import { SETTINGS_PATH } from './userdata.js';
import { resolveUnderRoot, containedIn, refuseCredentialArgs } from './roots.js';
import { ok, err, fail } from './mcp-tool.js';
import { served } from './mcp-name.js';
import { shapeForModel } from './output-shape.js';
import { launchOf } from './find-on-path.js';
import { runRulesFor } from './project-rules.js';
import { checkCommand, checkSafeEnvAssignments } from './command-guard.js';
import { splitCommand } from './command-text.js';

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

// A git row that also lists `commit` may make a new tag: git refuses a name in use, so nothing is moved. Deleting or moving one (-d, -f) stays refused.
function isNewTag(args) {
  const names = [];
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '-m' || args[i] === '--message') i += 1;
    else if (!args[i].startsWith('-')) names.push(args[i]);
    else if (args[i] !== '-a' && args[i] !== '--annotate' && !args[i].startsWith('--message=')) return false;
  }
  return names.length === 1 || names.length === 2;
}

const binStem = (bin) => path.basename(bin).replace(/\.(exe|cmd|bat)$/i, '').toLowerCase();

// E4 — `env` de-prefixing (F2): `env` is never matched as an allowlist binary. Strip leading `VAR=value` assignments, record them for the env guard, and check the real binary.
export function unwrapEnv(bin, args) {
  let curBin = bin;
  let curArgs = args;
  const envAssignments = [];
  while (binStem(curBin) === 'env') {
    let i = 0;
    while (i < curArgs.length) {
      const tok = curArgs[i];
      if (tok === '--') {
        i += 1;
        break;
      }
      if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(tok)) {
        envAssignments.push(tok);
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
  return { bin: curBin, args: curArgs, envAssignments };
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

  // Only metacharacters outside quotes can chain or redirect (execFile spawns no shell, so `grep -E 'foo$'` is inert); validate a quote-stripped view matching splitCommand()'s quote model.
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

  parse(command) {
    if (typeof command !== 'string' || command.trim() === '') {
      throw new Error('empty command');
    }
    if (Shell.DANGEROUS_CHARS.test(Shell.unquotedView(command))) {
      throw new Error('command chaining/redirection is not allowed');
    }
    const [bin, ...args] = splitCommand(command);
    if (!bin) throw new Error('empty command');
    return { bin, args };
  }

  checkPermission(rawBin, rawArgs, cwd) {
    const { bin, args, envAssignments } = unwrapEnv(rawBin, rawArgs);
    const { effective: allowlist, preset } = loadAllowlistState();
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
            const makesNewTag = args[0] === 'tag' && rule.includes('commit') && isNewTag(args.slice(1));
            if (args.some((a) => a.startsWith('--output')) || (Object.hasOwn(GIT_READ_FORMS, args[0]) && !makesNewTag && !GIT_READ_FORMS[args[0]](args.slice(1)))) {
              throw new Error(`"git ${args.join(' ')}" is a write form: only the read forms of "git ${args[0]}" are allowed (e.g. git branch -a, git tag -l 'v*', git remote -v), and a new tag where git also lists commit (git tag <name> [<commit>], -a -m "…"). To allow every git command, ${HOW_TO_ADD('bare "git"')}.`);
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

    checkSafeEnvAssignments(envAssignments, preset);
    checkCommand([rawBin, ...rawArgs], { cwd: cwd ?? process.cwd() });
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
      extraRuleFiles: runRulesFor,
    },
    ({ command, cwd }, { signal }) => shell.execute(command, cwd, signal),
  );
}
