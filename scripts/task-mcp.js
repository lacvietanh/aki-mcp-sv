// Background Task Runner for aki-mcp-sv.
// Executes allowlist-approved shell commands and long-running CLI tasks in detached background processes,
// streams stdout/stderr directly to disk to prevent memory bloating,
// tracks PID/liveness with process-group teardown, and tails logs on demand.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import { USER_DIR } from './userdata.js';
import { resolveUnderRoot, refuseCredentialArgs, redactText } from './roots.js';
import { Shell } from './shell-mcp.js';
import { runRulesFor } from './project-rules.js';
import { ok, fail } from './mcp-tool.js';
import { pidAlive } from './pid-alive.js';
import { served } from './mcp-name.js';
import { launchOf } from './find-on-path.js';
import { acceptChatFile } from './session-file.js';

const TASKS_FILE = path.join(USER_DIR, 'tasks.json');
const TASK_LOGS_DIR = path.join(USER_DIR, 'task-logs');
const MAX_AGY_SUMMARY_BYTES = 4 * 1024 * 1024;
const MAX_ERR_TAIL_BYTES = 2048;

function loadTasks() {
  if (!fs.existsSync(TASKS_FILE)) return {};
  try {
    const raw = fs.readFileSync(TASKS_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

const MAX_FINISHED_TASKS = 100;

// Trims finished records, oldest first; a live task, or one whose children still live, stays, or stop could no longer reach it (docs/plan/done/task-lifecycle-dec12.md T1).
export function pruneTasks(tasks) {
  const entries = Object.entries(tasks);
  if (entries.length <= MAX_FINISHED_TASKS) return tasks;
  const live = [];
  const finished = [];
  for (const entry of entries) (taskAlive(entry[1]) ? live : finished).push(entry);
  if (finished.length <= MAX_FINISHED_TASKS) return tasks;
  finished.sort((a, b) => new Date(b[1].startTime || 0) - new Date(a[1].startTime || 0));
  return Object.fromEntries([...live, ...finished.slice(0, MAX_FINISHED_TASKS)]);
}

// Atomic (temp file + rename, as writeSettings in allowlist.js) so a concurrent reader never sees a half-written tasks.json, which loadTasks would read as empty.
function saveTasks(tasks) {
  fs.mkdirSync(USER_DIR, { recursive: true, mode: 0o700 });
  const tmp = `${TASKS_FILE}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmp, JSON.stringify(pruneTasks(tasks), null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmp, TASKS_FILE);
}

function saveTask(task) {
  const tasks = loadTasks();
  tasks[task.taskId] = task;
  saveTasks(tasks);
}

// Platform teardown table: keeps process-group killing OS-agnostic with no inline platform branches.
const KILL_PROCESS_GROUP = {
  win32: (pid) => {
    try {
      spawnSync('taskkill', ['/pid', String(pid), '/t', '/f'], { windowsHide: true });
    } catch {}
  },
  posix: (pid, signal) => {
    try {
      process.kill(-pid, signal);
    } catch (e) {
      if (e.code === 'ESRCH') return;
      try {
        process.kill(pid, signal);
      } catch {}
    }
  },
};

const DETACHED_PROCESS_GROUP = {
  win32: false,
};

export const supportsDetachedProcessGroup = () => DETACHED_PROCESS_GROUP[process.platform] ?? true;

export function killProcessGroup(pid, signal = 'SIGTERM') {
  if (!pid || typeof pid !== 'number' || pid <= 0) return;
  const killer = KILL_PROCESS_GROUP[process.platform] || KILL_PROCESS_GROUP.posix;
  killer(pid, signal);
}

// POSIX: a task leads its own group, and a group id is never reused while any member lives, so once the leader is gone a group we may signal is its children.
const GROUP_ALIVE = {
  win32: (pid) => pidAlive(pid),
  posix: (pid) => {
    try {
      process.kill(-pid, 0);
      return true;
    } catch {
      return false;
    }
  },
};
const groupAlive = (pid) => (GROUP_ALIVE[process.platform] || GROUP_ALIVE.posix)(pid);

const NOT_READABLE = 'none'; // what stands for the start time of another user's process, which Windows does not show
// null when the system gave no answer.
const PROCESS_START = {
  win32: (pid) => {
    const ps = spawnSync('powershell', ['-NoProfile', '-Command', `$start = (Get-Process -Id ${pid}).StartTime; if ($start) { $start.ToUniversalTime().ToString('o') } else { '${NOT_READABLE}' }`], { encoding: 'utf8', windowsHide: true, timeout: 5000 });
    return ps.stdout?.trim() || null;
  },
  posix: (pid) => {
    const ps = spawnSync('ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8', env: { ...process.env, LC_ALL: 'C', TZ: 'UTC' } });
    return (ps.status === 0 && ps.stdout.trim()) || null;
  },
};
const processStart = (pid) => (PROCESS_START[process.platform] || PROCESS_START.posix)(pid);

// PowerShell is slow to start, so a launch on Windows does not wait for it, and the time AkiMCP noted stands in.
const START_RECORD = {
  win32: { atLaunch: () => null, of: (task) => task.pidStart ?? task.startTime },
  posix: { atLaunch: processStart, of: (task) => task.pidStart },
};
const startRecord = () => START_RECORD[process.platform] || START_RECORD.posix;

// Linux works that clock time out from the uptime, so setting the clock moves it; the boot and the tick a process started at stay.
const BOOT_TICK = {
  linux: (pid) => {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
    return { bootId: fs.readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').slice(0, 8), pidTicks: Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19]) };
  },
};
function bootTick(pid) {
  try {
    return BOOT_TICK[process.platform]?.(pid) ?? {};
  } catch {
    return {};
  }
}

const CLOCK_SLACK_MS = 60_000;
const startedHere = new Map(); // taskId -> pid of the tasks this very process started: since the last boot, whatever a corrected clock says
function startedSinceBoot(task) {
  if (startedHere.get(task.taskId) === task.pid) return true;
  if (task.bootId) return task.bootId === bootTick(process.pid).bootId;
  return Date.parse(task.startTime) + CLOCK_SLACK_MS > Date.now() - os.uptime() * 1000;
}

// Where the system tells no start time, only a restart of the computer since then shows that the id names another program.
function isOwnProcess(task) {
  if (task.bootId) {
    const { pidTicks = task.pidTicks } = bootTick(task.pid); // a system may hide the process of another user, such as one under sudo
    return startedSinceBoot(task) && pidTicks === task.pidTicks;
  }
  if (!task.pidStart && startedHere.get(task.taskId) === task.pid) return true;
  const recorded = startRecord().of(task);
  const started = recorded ? processStart(task.pid) : null;
  return started === NOT_READABLE ? false : started ? Math.abs(Date.parse(started) - Date.parse(recorded)) < CLOCK_SLACK_MS : startedSinceBoot(task);
}

// Alive: the process the task started, or, once that ended, processes it left behind, also when AkiMCP was not there to see it end or is a version that did not note them.
const taskAlive = (task) => Boolean(task) && !task.allExited && (pidAlive(task.pid)
  ? task.status === 'running' && isOwnProcess(task)
  : startedSinceBoot(task) && groupAlive(task.pid));

// For a task that is not alive; true when the record changed. `allExited` only once nothing holds the id: from then on it can name nothing but another program.
function recordEnd(task) {
  const { status, allExited } = task;
  if (status === 'running') task.status = 'exited';
  if (!pidAlive(task.pid) && !groupAlive(task.pid)) task.allExited = true;
  return task.status !== status || task.allExited !== allExited;
}

const DAY_MS = 24 * 60 * 60_000;
const MAX_NAMED_TASKS = 3;
const MAX_NAMED_COMMAND_CHARS = 120;

// Due at 1 day, then each time the age has doubled since the last reminder (2, 4, 8 days): three times in a forgotten task's first week, ever more rarely for one the owner keeps.
function reminderDueAt(task) {
  const started = Date.parse(task.startTime);
  const remindedAge = task.remindedAt ? Date.parse(task.remindedAt) - started : 0;
  return started + Math.max(DAY_MS, 2 * remindedAge);
}

function describeRunning(task, chat, now) {
  const days = Math.floor((now - Date.parse(task.startTime)) / DAY_MS);
  const starter = task.ss ? ` by ${task.ss === chat ? 'this chat' : `the chat of ss ${task.ss}`}` : '';
  const command = [...redactText(task.command).replace(/\s+/g, ' ')];
  const shown = command.length > MAX_NAMED_COMMAND_CHARS ? `${command.slice(0, MAX_NAMED_COMMAND_CHARS).join('')}…` : command.join('');
  const orphaned = pidAlive(task.pid) ? '' : ', its main process ended but processes it started still run';
  return `${task.taskId} (\`${shown}\` in ${task.cwd}, started ${days} ${days === 1 ? 'day' : 'days'} ago${starter}${orphaned})`;
}

// Until this moment no task can be due: every known one was read, and one started since is due a day after its start at the earliest.
let nextReminderCheck = 0;

// The line an acting call ends with when tasks reach a reminder, else null (docs/feat/tools.md § Background tasks left running). That call already ran, so a failure here stays silent.
export function taskReminder(ss, now = Date.now()) {
  if (now < nextReminderCheck) return null;
  nextReminderCheck = now + DAY_MS;
  try {
    const tasks = loadTasks();
    // AkiMCP started by task_start is a task itself.
    const open = Object.values(tasks).filter((task) => !task.allExited && task.pid !== process.pid);
    const due = open.filter((task) => reminderDueAt(task) <= now && taskAlive(task));
    for (const task of due) task.remindedAt = new Date(now).toISOString();
    for (const task of open) if (reminderDueAt(task) > now) nextReminderCheck = Math.min(nextReminderCheck, reminderDueAt(task));
    if (!due.length) return null;
    saveTasks(tasks);
    const chat = acceptChatFile(ss);
    const named = due.slice(0, MAX_NAMED_TASKS).map((task) => describeRunning(task, chat, now));
    if (due.length > named.length) named.push(`${due.length - named.length} more in ${served('task_manage')} action=list`);
    return `still running in the background: ${named.join('; ')}. Possibly still in use; the owner does not see this line, and a task this chat did not start is the owner's to end (${served('task_manage')} action=stop taskId=<id>).`;
  } catch {
    return null;
  }
}

const STOP_GRACE_MS = 2000;

async function exitedWithin(pid, ms) {
  const deadline = Date.now() + ms;
  while (groupAlive(pid)) {
    if (Date.now() >= deadline) return false;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return true;
}

// SIGTERM, a grace window, then SIGKILL (Windows' taskkill /t /f is already forced); `exited` is what was observed, never assumed.
async function stopVerified(pid) {
  killProcessGroup(pid, 'SIGTERM');
  if (await exitedWithin(pid, STOP_GRACE_MS)) return { exited: true };
  killProcessGroup(pid, 'SIGKILL');
  return { exited: await exitedWithin(pid, STOP_GRACE_MS), escalated: 'SIGKILL' };
}

const MAX_TAIL_BYTES = 1024 * 1024; // the tail goes to the model; a larger ask is cut here rather than buffered whole

export function readLogTail(logPath, maxBytes = 10240, maxLines = null) {
  if (!fs.existsSync(logPath)) return '(no logs yet)';
  let stat;
  try {
    stat = fs.statSync(logPath);
  } catch {
    return '(log file inaccessible)';
  }
  const size = stat.size;
  if (size === 0) return '(log empty)';

  const readLen = Math.min(size, MAX_TAIL_BYTES, Math.max(1, maxBytes));
  const buffer = Buffer.alloc(readLen);
  const fd = fs.openSync(logPath, 'r');
  try {
    fs.readSync(fd, buffer, 0, readLen, Math.max(0, size - readLen));
  } finally {
    fs.closeSync(fd);
  }

  let text = buffer.toString('utf8');
  // A window that starts inside the file starts inside a line, where half a secret no longer has the shape redactText knows.
  const nextLine = text.indexOf('\n') + 1;
  if (size > readLen && nextLine < text.length) text = text.slice(nextLine);
  if (maxLines && maxLines > 0) {
    const hasTrailingNewline = text.endsWith('\n');
    const content = hasTrailingNewline ? text.slice(0, -1) : text;
    const lines = content.split('\n');
    if (lines.length > maxLines) {
      text = lines.slice(-maxLines).join('\n') + (hasTrailingNewline ? '\n' : '');
    }
  }
  if (size > readLen) {
    text = `... [truncated, showing last ${readLen} bytes of ${size} total bytes] ...\n` + text;
  }
  return text;
}

// Idempotent summary extractor for finished background agy tasks (docs/plan/done/agy-run-tier-and-long-run.md B4a).
// Runs on exit and lazily in status() after a server restart or after list() flipped status to exited.
export function applyAgySummary(task) {
  if (!task || task.kind !== 'agy' || task.agySummaryExtracted) return false;
  task.agySummaryExtracted = true;

  let size = 0;
  try {
    size = fs.statSync(task.logFile).size;
  } catch {
    size = 0;
  }

  if (size === 0) {
    task.emptyOutput = true;
    task.agySummary = null;
    if (task.status === 'completed') task.status = 'failed';
    if (task.status !== 'stopped') {
      task.emptyOutputHint = 'agy returned no stdout — the call may have been silently denied rather than a clean empty result. Re-check errTail and prompt/scope.';
    }
    return true;
  }

  if (size > MAX_AGY_SUMMARY_BYTES) {
    task.emptyOutput = false;
    task.agySummary = { parseSkipped: `stdout log exceeds ${MAX_AGY_SUMMARY_BYTES} bytes`, logBytes: size };
    return true;
  }

  let raw = '';
  try {
    raw = fs.readFileSync(task.logFile, 'utf8');
  } catch {
    task.agySummary = { parseError: 'unable to read stdout log' };
    return true;
  }

  if (!raw.trim()) {
    task.emptyOutput = true;
    task.agySummary = null;
    if (task.status === 'completed') task.status = 'failed';
    if (task.status !== 'stopped') {
      task.emptyOutputHint = 'agy returned no stdout — the call may have been silently denied rather than a clean empty result. Re-check errTail and prompt/scope.';
    }
    return true;
  }

  if (task.outputFormat !== 'json') {
    task.emptyOutput = false;
    task.agySummary = { responseChars: raw.length };
    return true;
  }

  try {
    const parsed = JSON.parse(raw);
    const responseText = typeof parsed?.response === 'string' ? parsed.response : null;
    const isEmptyResponse = responseText !== null && !responseText.trim();
    task.emptyOutput = isEmptyResponse;
    if (isEmptyResponse && (task.status === 'completed' || task.status === 'exited')) {
      task.emptyOutputHint = 'agy JSON response field is empty — possible silent denial; inspect errTail and tail_logs.';
    }
    task.agySummary = {
      status: typeof parsed?.status === 'string' ? parsed.status : null,
      durationSeconds: typeof parsed?.duration_seconds === 'number' ? parsed.duration_seconds : null,
      numTurns: typeof parsed?.num_turns === 'number' ? parsed.num_turns : null,
      usage: parsed?.usage && typeof parsed.usage === 'object' ? parsed.usage : null,
      responseChars: responseText !== null ? responseText.length : 0,
    };
  } catch {
    task.emptyOutput = false;
    task.agySummary = { parseError: 'stdout is not valid JSON', responseChars: raw.length };
  }
  return true;
}

// Shared detached background process launcher for task_start and background CLI runners (e.g. agy_run).
export async function startBackgroundProcess({
  bin,
  args,
  cwd,
  command,
  taskId: requestedId,
  kind = null,
  meta = {},
  storeArgs = true,
  separateStderr = false,
  maxConcurrentKind = null,
}) {
  const prefix = kind ? `${kind}_` : 'task_';
  const taskId = requestedId || `${prefix}${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  if (!/^[a-zA-Z0-9_-]+$/.test(taskId)) {
    throw new Error('taskId must only contain alphanumeric characters, hyphens, and underscores');
  }

  const tasks = loadTasks();
  if (taskAlive(tasks[taskId])) {
    throw new Error(`Task "${taskId}" is already running (PID ${tasks[taskId].pid}${pidAlive(tasks[taskId].pid) ? '' : ', which ended but left processes running'}). Stop it first or use another taskId`);
  }

  if (kind && typeof maxConcurrentKind === 'number' && maxConcurrentKind > 0) {
    let prunedStale = false;
    const active = [];
    for (const t of Object.values(tasks)) {
      if (t.kind !== kind || t.status !== 'running') continue;
      if (!taskAlive(t)) {
        recordEnd(t);
        prunedStale = true;
      } else if (pidAlive(t.pid)) {
        active.push(t.taskId);
      }
    }
    if (prunedStale) saveTasks(tasks);
    if (active.length >= maxConcurrentKind) {
      throw new Error(`At concurrency limit (${maxConcurrentKind} active ${kind} background tasks: ${active.join(', ')}). Wait for one to finish or stop one with ${served('task_manage')}.`);
    }
  }

  fs.mkdirSync(TASK_LOGS_DIR, { recursive: true, mode: 0o700 });
  const logFile = path.join(TASK_LOGS_DIR, `${taskId}.log`);
  const errLogFile = separateStderr ? path.join(TASK_LOGS_DIR, `${taskId}.err.log`) : null;
  // 'w', not 'a': Git for Windows' Unix tools cannot write to an append-only handle and exit at once with an empty log.
  const outFd = fs.openSync(logFile, 'w');
  let errFd = outFd;
  let child;
  try {
    if (errLogFile) errFd = fs.openSync(errLogFile, 'w');
    child = spawn(...launchOf(bin, args), {
      cwd,
      detached: true,
      stdio: ['ignore', outFd, errFd],
      windowsHide: true,
    });
  } finally {
    try { fs.closeSync(outFd); } catch {}
    if (errFd !== outFd) {
      try { fs.closeSync(errFd); } catch {}
    }
  }

  const pid = child.pid;
  if (!pid) {
    // A failed spawn emits 'error' on the next tick and, with no listener (the one below exists only on success), exits the whole process; so wait for it.
    const reason = await new Promise((resolve) => {
      const timer = setTimeout(() => resolve(null), 1000);
      child.once('error', (e) => {
        clearTimeout(timer);
        resolve(e);
      });
    });
    const detail = reason ? `: ${reason.code || reason.message}` : '';
    throw new Error(`Failed to spawn background task process${detail}`);
  }

  child.unref();
  startedHere.set(taskId, pid);

  const pidStart = startRecord().atLaunch(pid);
  const record = {
    taskId,
    pid,
    ...(pidStart ? { pidStart } : {}),
    ...bootTick(pid),
    command,
    bin,
    ...(storeArgs ? { args } : {}),
    cwd,
    startTime: new Date().toISOString(),
    status: 'running',
    logFile,
    ...(errLogFile ? { errLogFile } : {}),
    ...(kind ? { kind } : {}),
    ...meta,
  };

  saveTask(record);

  child.on('error', (e) => {
    try {
      const currentTasks = loadTasks();
      if (currentTasks[taskId]) {
        currentTasks[taskId].status = 'failed';
        currentTasks[taskId].error = e.message;
        saveTasks(currentTasks);
      }
      fs.appendFileSync(errLogFile || logFile, `\n[error] ${e.message}\n`);
    } catch {}
  });

  child.on('exit', (code, signal) => {
    try {
      const currentTasks = loadTasks();
      const current = currentTasks[taskId];
      // A stop may have saved `stopped` before this exit was reaped; the exit is still recorded.
      if (current && (current.status === 'running' || current.status === 'stopped')) {
        if (current.status === 'running') current.status = code === 0 ? 'completed' : 'exited';
        if (!groupAlive(pid)) current.allExited = true;
        current.exitCode = code;
        current.exitSignal = signal;
        if (current.kind === 'agy' && !current.agySummaryExtracted) {
          applyAgySummary(current);
        }
        saveTasks(currentTasks);
      }
    } catch {}
  });

  return {
    taskId,
    pid,
    command,
    cwd,
    logFile,
    ...(errLogFile ? { errLogFile } : {}),
    status: 'running',
  };
}

export async function taskStart({ command, cwd, taskId: requestedId, ss }) {
  if (!command || typeof command !== 'string' || !command.trim()) {
    throw new Error('command is required');
  }

  const shell = new Shell();
  const { bin, args } = shell.parse(command);
  const dir = resolveUnderRoot(cwd);
  shell.checkPermission(bin, args, dir);
  refuseCredentialArgs(args, dir);

  const chat = acceptChatFile(ss);
  return startBackgroundProcess({ bin, args, cwd: dir, command, taskId: requestedId, meta: chat ? { ss: chat } : {} });
}

export async function taskManage({ action, taskId, maxBytes = 10240, lines = null }) {
  const tasks = loadTasks();

  if (action === 'list') {
    let changed = false;
    const now = Date.now();
    const list = Object.values(tasks).map((t) => {
      const alive = taskAlive(t);
      const started = Date.parse(t.startTime);
      if (!alive && recordEnd(t)) changed = true;
      return {
        taskId: t.taskId,
        pid: t.pid,
        ...(t.kind ? { kind: t.kind } : {}),
        command: t.command,
        cwd: t.cwd,
        startTime: t.startTime,
        status: t.status,
        alive,
        // How long a live task has run, so a forgotten server stands out; no TTL: ending one is the owner's call (taskReminder tells).
        ...(alive && Number.isFinite(started) ? { ageSeconds: Math.max(0, Math.floor((now - started) / 1000)) } : {}),
      };
    }).sort((a, b) => new Date(b.startTime || 0) - new Date(a.startTime || 0));

    if (changed) saveTasks(tasks);
    return list;
  }

  if (!taskId || typeof taskId !== 'string') {
    throw new Error(`taskId is required for action "${action}"`);
  }

  const task = tasks[taskId];
  if (!task) {
    throw new Error(`Task "${taskId}" not found`);
  }

  if (action === 'status') {
    const alive = taskAlive(task);
    let dirty = !alive && recordEnd(task);
    if (task.kind === 'agy' && !alive && !task.agySummaryExtracted) {
      applyAgySummary(task);
      dirty = true;
    }
    if (dirty) saveTask(task);

    let logSize = 0;
    try {
      logSize = fs.statSync(task.logFile).size;
    } catch {}

    const extra = {};
    if (task.errLogFile) {
      let errLogSize = 0;
      try {
        errLogSize = fs.statSync(task.errLogFile).size;
      } catch {}
      extra.errLogSize = errLogSize;
      if (errLogSize > 0) {
        extra.errTail = redactText(readLogTail(task.errLogFile, MAX_ERR_TAIL_BYTES));
      }
    }

    return {
      ...task,
      alive,
      logSize,
      ...extra,
    };
  }

  if (action === 'tail_logs') {
    return readLogTail(task.logFile, maxBytes, lines);
  }

  if (action === 'stop') {
    const alive = taskAlive(task);
    // Marked before the signal, so the exit handler records this exit as a stop (an agy run gets no silent-denial hint).
    const marked = alive && task.status === 'running';
    if (marked) {
      task.status = 'stopped';
      saveTask(task);
    }
    const outcome = alive ? await stopVerified(task.pid) : { exited: true };
    // Re-read: the exit handler may have saved exitCode/exitSignal during the wait. A process that outlived SIGKILL goes back to `running`, so stop can be tried again.
    const current = loadTasks()[taskId];
    const next = outcome.exited ? ((alive || current?.status === 'running') && 'stopped') : (marked && 'running');
    if (current && next && current.status !== next) {
      current.status = next;
      saveTask(current);
    }
    return {
      taskId,
      pid: task.pid,
      stopped: outcome.exited,
      wasAlive: alive,
      ...outcome,
    };
  }

  if (action === 'delete') {
    const alive = taskAlive(task);
    if (alive) {
      throw new Error(`Task "${taskId}" is running. Stop it before deleting.`);
    }
    delete tasks[taskId];
    saveTasks(tasks);
    for (const file of [task.logFile, task.errLogFile]) {
      if (!file) continue;
      try {
        if (fs.existsSync(file)) fs.unlinkSync(file);
      } catch {}
    }
    return {
      taskId,
      deleted: true,
    };
  }
}

export const provider = { id: 'task', title: 'Background tasks', register };

export function register(server) {
  const startTask = async ({ command, cwd, taskId, ss }) => {
    try {
      const result = await taskStart({ command, cwd, taskId, ss });
      return ok(JSON.stringify(result, null, 2));
    } catch (e) {
      return fail(e);
    }
  };
  startTask.takesSs = true; // the gate (scripts/rule-gate.js) hands the chat's ss to this handler only, so the record names the chat that started the task

  server.registerTool(
    'task_start',
    {
      title: 'Start Background Task',
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
      description: 'Start an allowlist-approved shell command in the background (detached process). Logs are streamed directly to disk. Returns taskId and pid for tracking with ' + served('task_manage') + '.',
      inputSchema: {
        command: z.string().describe('The shell command to run in background (e.g. "npm test", "git status")'),
        cwd: z.string().optional().describe('Working directory under allowed roots'),
        taskId: z.string().optional().describe('Optional unique identifier for the task (letters, numbers, _, -)'),
      },
      extraRuleFiles: runRulesFor,
    },
    startTask,
  );

  server.registerTool(
    'task_manage',
    {
      title: 'Manage Background Tasks',
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
      description: 'Manage background tasks started with ' + served('task_start') + ' or ' + served('agy_run') + ': inspect status/liveness (with stderr tail and agy JSON summary), tail logs without loading full files into memory, stop process trees cleanly, list tasks, or delete finished records.',
      inputSchema: {
        action: z.enum(['status', 'tail_logs', 'stop', 'list', 'delete']).describe('Task action'),
        taskId: z.string().optional().describe('Task ID (required for status, tail_logs, stop, delete)'),
        maxBytes: z.number().optional().describe('Max bytes to tail from log file (default: 10240)'),
        lines: z.number().optional().describe('Max lines from end of log to return'),
      },
    },
    async ({ action, taskId, maxBytes, lines }) => {
      try {
        const result = await taskManage({ action, taskId, maxBytes, lines });
        if (action === 'tail_logs') {
          return ok(typeof result === 'string' ? result : JSON.stringify(result, null, 2));
        }
        return ok(JSON.stringify(result, null, 2));
      } catch (e) {
        return fail(e);
      }
    },
  );
}
