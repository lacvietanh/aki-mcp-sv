#!/usr/bin/env node
import { tempRoot, home, dataDir } from './setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import {
  register,
  taskStart,
  taskManage,
  readLogTail,
  pruneTasks,
  taskReminder,
} from '../scripts/task-mcp.js';
import { pidAlive } from '../scripts/pid-alive.js';
import { readSettings, writeSettings } from '../scripts/allowlist.js';
import { USER_DIR } from '../scripts/userdata.js';
import { SS_DIR } from '../scripts/session-file.js';

assert.equal(USER_DIR, dataDir, 'the task store and settings written below belong to the suite');
const TASKS_FILE = path.join(dataDir, 'tasks.json');
const NO_SUCH_PID = 2 ** 31 - 2; // above every system's highest pid
const OWN_START = process.platform === 'win32' ? { pidStart: new Date(Date.now() - process.uptime() * 1000).toISOString() } : {}; // Windows compares it with the real start of a pid

async function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(check, what, deadlineMs = 5000) {
  const deadline = Date.now() + deadlineMs;
  for (;;) {
    const value = await check();
    if (value) return value;
    assert.ok(Date.now() < deadline, `${what} not reached within ${deadlineMs} ms`);
    await sleep(20);
  }
}

async function runTests() {
  console.log('Testing task-mcp...');

  // 1. Verify McpServer registration
  const server = new McpServer({ name: 'test-tasks', version: '2.0.0' });
  register(server);
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  const client = new Client({ name: 'test', version: '0' });
  await client.connect(clientSide);
  const served = (await client.listTools()).tools.map((t) => t.name);
  assert.ok(served.includes('task_start'), 'task_start must be registered');
  assert.ok(served.includes('task_manage'), 'task_manage must be registered');
  await client.close();

  // 2. Test liveness check function
  assert.equal(pidAlive(process.pid), true, 'Current process PID must be alive');
  assert.equal(pidAlive(NO_SUCH_PID), false, 'Non-existent PID must not be alive');
  assert.equal(pidAlive(0), false);
  assert.equal(pidAlive(-1), false);
  assert.equal(pidAlive(1.5), false);
  test('pidAlive treats EPERM on PID 1 as alive', { skip: process.platform === 'win32' ? 'POSIX PID 1 EPERM check not applicable on Windows' : false }, () => {
    assert.equal(pidAlive(1), true, 'pid 1 is not ours to signal (EPERM) and is alive');
  });

  // 3. Test log tailing logic
  const tailDir = fs.mkdtempSync(path.join(tempRoot, 'test-tail-'));
  const tempLog = path.join(tailDir, 'tail.log');
  fs.writeFileSync(tempLog, 'line1\nline2\nline3\nline4\nline5\n', 'utf8');
  try {
    const fullLog = readLogTail(tempLog, 1024);
    assert.equal(fullLog, 'line1\nline2\nline3\nline4\nline5\n');

    const last2Lines = readLogTail(tempLog, 1024, 2);
    assert.equal(last2Lines, 'line4\nline5\n');

    // A window that starts inside the file drops its first, partial line, unless that line is all it holds.
    assert.equal(readLogTail(tempLog, 10), '... [truncated, showing last 10 bytes of 30 total bytes] ...\nline5\n');
    fs.writeFileSync(tempLog, 'abcdefgh', 'utf8');
    assert.equal(readLogTail(tempLog, 4), '... [truncated, showing last 4 bytes of 8 total bytes] ...\nefgh');
    fs.writeFileSync(tempLog, 'abcdefgh\n', 'utf8');
    assert.equal(readLogTail(tempLog, 4), '... [truncated, showing last 4 bytes of 9 total bytes] ...\nfgh\n');
  } finally {
    fs.rmSync(tailDir, { recursive: true, force: true });
  }

  // 3b. Pruning past the cap drops only finished records, oldest first; a live task stays whatever its age (a forgotten dev server must stay listable and stoppable).
  const boot = Date.now() - os.uptime() * 1000;
  const old = (i) => new Date(boot + i * 1000).toISOString();
  const many = { live: { taskId: 'live', pid: process.pid, status: 'running', startTime: old(0), ...OWN_START }, dead: { taskId: 'dead', pid: NO_SUCH_PID, status: 'running', startTime: old(1) } };
  for (let i = 0; i < 101; i++) many[`done${i}`] = { taskId: `done${i}`, pid: NO_SUCH_PID, status: 'completed', startTime: old(10 + i) };
  const kept = pruneTasks(many);
  assert.ok(kept.live, 'a live task is never pruned');
  assert.equal(Object.keys(kept).length, 101, 'the cap of 100 applies to finished records only');
  assert.ok(!kept.dead && !kept.done0 && kept.done1 && kept.done100, 'the oldest finished records go first');

  // 4. Security gates: disallowed commands & malicious task IDs
  await assert.rejects(
    () => taskStart({ command: 'unauthorized_test_cmd --flag' }),
    /not in the allowlist/,
    'Disallowed command must be rejected by allowlist',
  );

  await assert.rejects(
    () => taskStart({ command: 'ls; whoami' }),
    /command chaining/,
    'Command chaining must be rejected',
  );

  await assert.rejects(
    () => taskStart({ command: 'ls', taskId: '../../evil' }),
    /taskId must only contain alphanumeric/,
    'Path traversal in taskId must be rejected',
  );

  // 4b. A failed spawn rejects with its reason instead of crashing the process.
  const missingCwd = path.join(home, `missing-cwd-${Date.now()}`);
  await assert.rejects(
    () => taskStart({ command: 'node -v', cwd: missingCwd, taskId: `test_badcwd_${Date.now()}` }),
    /Failed to spawn background task process: ENOENT/,
    'A missing cwd must be reported, not crash the server',
  );

  // 5. Starting an allowlisted command under the allowed roots. `node -v` is in the default allowlist, is an executable on every OS, and prints a known line.
  const testId = `test_nodev_${Date.now()}`;
  const expectedOutput = `${process.version}\n`;
  const startResult = await taskStart({
    command: 'node -v',
    cwd: home,
    taskId: testId,
  });

  assert.equal(startResult.taskId, testId);
  assert.ok(startResult.pid > 0);
  assert.equal(startResult.status, 'running');
  assert.ok(fs.existsSync(startResult.logFile));

  // 6. Test task_manage: status
  const statusResult = await waitFor(async () => {
    const status = await taskManage({ action: 'status', taskId: testId });
    return status.status !== 'running' && status;
  }, 'the finished task status');
  assert.equal(statusResult.taskId, testId);
  assert.equal(statusResult.status, 'completed');
  assert.equal(statusResult.alive, false);
  assert.equal(statusResult.logSize, Buffer.byteLength(expectedOutput));

  // 7. Test task_manage: tail_logs
  assert.equal(await taskManage({ action: 'tail_logs', taskId: testId }), expectedOutput);

  // 8. Test task_manage: stop with a long-running process
  const stopTestId = `test_stop_${Date.now()}`;
  const settings = readSettings();
  writeSettings({ ...settings, shell: { ...settings.shell, allowlist: { added: [['node', '-v', '-e']] } } });
  try {
    const longTask = await taskStart({
      command: `node -e "setInterval(() => {}, 1000)"`,
      taskId: stopTestId,
    });
    assert.equal(longTask.status, 'running');
    const runningStatus = await taskManage({ action: 'status', taskId: stopTestId });
    assert.equal(runningStatus.alive, true);
    const listed = (await taskManage({ action: 'list' })).find((t) => t.taskId === stopTestId);
    assert.ok(Number.isInteger(listed.ageSeconds) && listed.ageSeconds >= 0, 'a live task shows its age in list');

    const stopRes = await taskManage({ action: 'stop', taskId: stopTestId });
    assert.equal(stopRes.stopped, true);
    assert.equal(stopRes.wasAlive, true);
    assert.equal(stopRes.exited, true, 'stop reports a confirmed exit');

    await waitFor(() => !pidAlive(longTask.pid), 'the stopped process exit');
    const afterStopStatus = await waitFor(async () => {
      const status = await taskManage({ action: 'status', taskId: stopTestId });
      return 'exitSignal' in status && status;
    }, 'the exit record');
    // The exit is recorded whether the stop or the exit handler saved first.
    assert.deepEqual([afterStopStatus.alive, afterStopStatus.status, afterStopStatus.exitSignal], [false, 'stopped', process.platform === 'win32' ? null : 'SIGTERM']);

    await taskManage({ action: 'delete', taskId: stopTestId });
  } finally {
    await taskManage({ action: 'stop', taskId: stopTestId }).catch(() => {});
    writeSettings(settings);
  }

  // 8b-8d. Process groups and signals, POSIX only.
  const posixOnly = process.platform === 'win32' ? 'POSIX process groups and signals' : false;
  const withNodeE = async (body) => {
    const saved = readSettings();
    writeSettings({ ...saved, shell: { ...saved.shell, allowlist: { added: [['node', '-v', '-e']] } } });
    try {
      await body();
    } finally {
      writeSettings(saved);
    }
  };
  const logOf = async (taskId) => String(await taskManage({ action: 'tail_logs', taskId }));

  // Awaited: each changes the allowlist and the task store the steps below also use.
  await test('stop escalates a task that ignores SIGTERM to SIGKILL and reports the exit only once it happened', { skip: posixOnly }, () => withNodeE(async () => {
    const id = `test_stubborn_${Date.now()}`;
    let started = null;
    try {
      started = await taskStart({ command: `node -e "process.on('SIGTERM', () => {}); console.log('ready'); setInterval(() => {}, 1000)"`, taskId: id });
      await waitFor(async () => (await logOf(id)).includes('ready'), 'the SIGTERM handler');
      const res = await taskManage({ action: 'stop', taskId: id });
      assert.deepEqual([res.exited, res.escalated], [true, 'SIGKILL']);
      // An exited process may linger a moment as a zombie until it is reaped.
      await waitFor(() => !pidAlive(started.pid), 'the killed task reaped', 1000);
      await taskManage({ action: 'delete', taskId: id });
    } finally {
      if (started) try { process.kill(-started.pid, 'SIGKILL'); } catch {}
    }
  }));

  await test('stop waits on the whole process group, so a child that outlives its parent is killed too', { skip: posixOnly }, () => withNodeE(async () => {
    const id = `test_orphan_${Date.now()}`;
    let started = null;
    try {
      started = await taskStart({ command: `node -e "const c = require('child_process').spawn(process.execPath, ['-e', 'process.on(process.argv[1], () => {}); console.log(process.argv[1]); setInterval(() => {}, 1000)', 'SIGTERM'], { stdio: ['ignore', 'inherit', 'ignore'] }); console.log('child ' + c.pid); setInterval(() => {}, 1000)"`, taskId: id });
      const log = await waitFor(async () => { const text = await logOf(id); return /child \d+/.test(text) && text.includes('SIGTERM') && text; }, 'the child and its SIGTERM handler');
      const childPid = Number(/child (\d+)/.exec(log)[1]);
      const res = await taskManage({ action: 'stop', taskId: id });
      assert.deepEqual([res.exited, res.escalated], [true, 'SIGKILL'], 'the parent dies on SIGTERM; its child holds the group open until SIGKILL');
      await waitFor(() => !pidAlive(childPid), 'the killed child reaped', 1000);
      await taskManage({ action: 'delete', taskId: id });
    } finally {
      if (started) try { process.kill(-started.pid, 'SIGKILL'); } catch {}
    }
  }));

  await test('stop leaves alone a pid whose start time no longer matches the task record', { skip: posixOnly }, () => withNodeE(async () => {
    const id = `test_reused_${Date.now()}`;
    let started = null;
    try {
      started = await taskStart({ command: 'node -e "setInterval(() => {}, 1000)"', taskId: id });
      const tasks = JSON.parse(fs.readFileSync(TASKS_FILE, 'utf8'));
      assert.match(tasks[id].pidStart, / \d{4}$/, 'the record keeps the start time ps reports');
      Object.assign(tasks[id], { pidStart: 'Thu Jan  1 00:00:00 1970', ...(tasks[id].pidTicks && { pidTicks: 1 }) });
      fs.writeFileSync(TASKS_FILE, JSON.stringify(tasks));
      const res = await taskManage({ action: 'stop', taskId: id });
      assert.deepEqual([res.wasAlive, pidAlive(started.pid)], [false, true], 'a process now under that pid is never signalled');
    } finally {
      if (started) try { process.kill(-started.pid, 'SIGKILL'); } catch {}
      if (started) await waitFor(() => !pidAlive(started.pid), 'the killed task exit').then(() => taskManage({ action: 'delete', taskId: id })).catch(() => {});
    }
  }));

  // 8e-8f. Reminders of tasks left running, on a clock the test moves; the live records point at this test's own process.
  const HOUR = 3600_000;
  const beforeBoot = () => new Date(Date.now() - (os.uptime() + 3600) * 1000).toISOString();
  const chat = path.join(SS_DIR, 'demo', '2026.12.06-1030-dev.md');
  const seedTasks = (records) => fs.writeFileSync(TASKS_FILE, JSON.stringify(Object.fromEntries(records.map((r) => [r.taskId, { cwd: '/w', command: 'npm run dev', status: 'running', pid: process.pid, ...OWN_START, ...r }]))));

  await test('a task left running is named at 1, 2, 4 and 8 days, with at most one read of the task file a day in between', () => {
    const saved = fs.readFileSync(TASKS_FILE);
    const realRead = fs.readFileSync;
    const start = Date.now();
    const startTime = new Date(start).toISOString();
    // The reminder skips the process it runs in, so the records it should name point at another live one.
    const standIn = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
    const seedReminded = (records) => seedTasks(records.map((r) => ({ pid: standIn.pid, ...(process.platform === 'win32' && { pidStart: new Date().toISOString() }), ...r })));
    try {
      seedReminded([{ taskId: 'dev', startTime, ss: chat }, { taskId: 'gone', startTime, pid: NO_SUCH_PID }, { taskId: 'ended', startTime, status: 'completed' }]);
      let reads = 0;
      fs.readFileSync = (file, ...rest) => { if (file === TASKS_FILE) reads++; return realRead(file, ...rest); };
      const lines = {};
      const readAt = [];
      for (let hour = 5; hour <= 200; hour++) {
        const before = reads;
        const line = taskReminder(chat, start + hour * HOUR);
        if (line) lines[hour] = line;
        if (reads > before) readAt.push(hour);
      }
      assert.deepEqual(Object.keys(lines), ['24', '48', '96', '192']);
      assert.deepEqual(readAt, [5, 24, 48, 72, 96, 120, 144, 168, 192]);
      assert.equal(lines[48], "still running in the background: dev (`npm run dev` in /w, started 2 days ago by this chat). Possibly still in use; the owner does not see this line, and a task this chat did not start is the owner's to end (aki__task_manage action=stop taskId=<id>).");
      seedReminded(['t1', 't2', 't3', 't4', 't5'].map((taskId) => ({ taskId, startTime })));
      const several = taskReminder(undefined, start + 300 * HOUR);
      assert.deepEqual(['t1', 't2', 't3', 't4', 't5', '2 more in aki__task_manage action=list', '\n'].map((part) => several.includes(part)), [true, true, true, false, false, true, false], several);
      seedReminded([{ taskId: 'db', startTime, command: `node run.js ${'x'.repeat(80)} --db postgres://app:${'pw'.repeat(8)}@h/d` }]);
      const cutInSecret = taskReminder(undefined, start + 400 * HOUR);
      assert.ok(cutInSecret?.includes('db (`node run.js') && !cutInSecret.includes('pw'), cutInSecret);
      seedReminded([{ taskId: 'stale', startTime: beforeBoot(), pidStart: undefined }]);
      assert.equal(taskReminder(undefined, start + 500 * HOUR), null, 'started before the last restart of the computer, so its pid names another program');
      seedTasks([{ taskId: 'akimcp', startTime }]);
      assert.equal(taskReminder(undefined, start + 600 * HOUR), null, 'AkiMCP started by task_start is a task itself and is not named');
    } finally {
      standIn.kill('SIGKILL');
      fs.readFileSync = realRead;
      fs.writeFileSync(TASKS_FILE, saved);
    }
  });

  await test('a task that ended while AkiMCP was not running still counts the processes it left, until the computer restarts', { skip: posixOnly }, () => withNodeE(async () => {
    const id = `test_unseen_${Date.now()}`;
    const recorded = (change) => {
      const tasks = JSON.parse(fs.readFileSync(TASKS_FILE, 'utf8'));
      if (change) fs.writeFileSync(TASKS_FILE, JSON.stringify({ ...tasks, [id]: { ...tasks[id], ...change } }));
      return tasks[id];
    };
    const listed = async () => (await taskManage({ action: 'list' })).find((task) => task.taskId === id);
    let started = null;
    try {
      started = await taskStart({ command: `node -e "require('child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' }).unref()"`, taskId: id });
      await waitFor(() => 'exitCode' in recorded(), 'the exit of the main process');
      recorded({ status: 'running', exitCode: undefined });
      assert.deepEqual((({ status, alive }) => ({ status, alive }))(await listed()), { status: 'running', alive: true });
      await assert.rejects(taskManage({ action: 'delete', taskId: id }), /is running/, 'its record is the only way to stop them');
      await assert.rejects(taskStart({ command: 'node -v', taskId: id }), /ended but left processes running/, 'a second start would replace that record');
      recorded({ bootId: undefined, startTime: beforeBoot() });
      assert.equal((await listed()).alive, true, 'started by this very process, so since the last boot, whatever the clock says');
      const earlier = `${id}_earlier`;
      fs.writeFileSync(TASKS_FILE, JSON.stringify({ ...JSON.parse(fs.readFileSync(TASKS_FILE, 'utf8')), [earlier]: { ...recorded(), taskId: earlier } }));
      assert.equal((await taskManage({ action: 'status', taskId: earlier })).alive, false, 'after a restart the group id may name any program');
      await taskManage({ action: 'delete', taskId: earlier });
    } finally {
      if (started) try { process.kill(-started.pid, 'SIGKILL'); } catch {}
      await taskManage({ action: 'delete', taskId: id }).catch(() => {});
    }
  }));

  await test('a reminder follows processes that outlived their task and skips a pid that now names another process', { skip: posixOnly }, () => withNodeE(async () => {
    const id = `test_left_${Date.now()}`;
    const stranger = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { detached: true, stdio: 'ignore' });
    let started = null;
    try {
      started = await taskStart({ command: `node -e "require('child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' }).unref()"`, taskId: id });
      const record = await waitFor(async () => { const status = await taskManage({ action: 'status', taskId: id }); return 'exitCode' in status && status; }, 'the exit of the main process');
      assert.equal((await taskManage({ action: 'list' })).find((task) => task.taskId === id)?.alive, true, 'the list shows it as running, as the reminder does');
      await assert.rejects(taskManage({ action: 'delete', taskId: id }), /is running/, 'its record is the only way to stop them');
      const tasks = JSON.parse(fs.readFileSync(TASKS_FILE, 'utf8'));
      tasks.reused = { ...record, taskId: 'reused', pid: stranger.pid, status: 'running', pidStart: 'Thu Jan  1 00:00:00 1970', ...(record.pidTicks && { pidTicks: 1 }) };
      fs.writeFileSync(TASKS_FILE, JSON.stringify(tasks));
      const line = taskReminder(undefined, Date.now() + 1000 * HOUR);
      assert.ok(line?.includes(`${id} (`) && line.includes('its main process ended but processes it started still run'), line);
      assert.ok(!line.includes('reused ('), line);
      const running = { ...record, status: 'running', pid: stranger.pid };
      const strangerStart = execFileSync('ps', ['-o', 'lstart=', '-p', String(stranger.pid)], { encoding: 'utf8', env: { ...process.env, LC_ALL: 'C', TZ: 'UTC' } });
      const others = {
        'ended, its id now names a program': [{ ...record, pid: stranger.pid }, false],
        'ended and left nothing, its id now names a group': [{ ...record, allExited: true }, false],
        'started before the last restart of the computer': [{ ...running, pidStart: undefined, bootId: undefined, startTime: beforeBoot() }, false],
        'started by 4.7.0, whose start time ps now reports 2 s earlier': [{ ...running, bootId: undefined, pidStart: new Date(Date.parse(strangerStart) + 2000).toString().slice(0, 24) }, true],
      };
      for (const [taskId, [other]] of Object.entries(others)) tasks[taskId] = { ...other, taskId };
      fs.writeFileSync(TASKS_FILE, JSON.stringify(tasks));
      const listed = Object.fromEntries((await taskManage({ action: 'list' })).map((task) => [task.taskId, task.alive]));
      assert.deepEqual(Object.keys(others).map((taskId) => [taskId, listed[taskId]]), Object.entries(others).map(([taskId, [, alive]]) => [taskId, alive]));
      assert.equal(listed.reused, false);
      assert.equal((await taskManage({ action: 'stop', taskId: 'ended and left nothing, its id now names a group' })).wasAlive, false);
      assert.ok(process.kill(-record.pid, 0), 'a stop signals nothing that the list calls ended');
      const crowd = Object.fromEntries(Array.from({ length: 101 }, (_, i) => [`later${i}`, { status: 'completed', pid: NO_SUCH_PID, startTime: new Date(Date.now() + HOUR).toISOString() }]));
      assert.ok(pruneTasks({ [id]: record, ...crowd })[id], 'its record is not pruned while they live');
    } finally {
      stranger.kill('SIGKILL');
      if (started) try { process.kill(-started.pid, 'SIGKILL'); } catch {}
      const tasks = JSON.parse(fs.readFileSync(TASKS_FILE, 'utf8'));
      for (const [taskId, task] of Object.entries(tasks)) if ([started?.pid, stranger.pid, process.pid].includes(task.pid)) delete tasks[taskId];
      fs.writeFileSync(TASKS_FILE, JSON.stringify(tasks));
    }
  }));

  await test('the exit of a task that left nothing is final before anyone lists it', async () => {
    const id = `test_final_${Date.now()}`;
    await taskStart({ command: 'node -v', taskId: id });
    const record = await waitFor(() => { const task = JSON.parse(fs.readFileSync(TASKS_FILE, 'utf8'))[id]; return 'exitCode' in task && task; }, 'the exit');
    assert.deepEqual([record.status, record.allExited], ['completed', true]);
    await taskManage({ action: 'delete', taskId: id });
  });

  await test('on Linux a task is told from others by its boot and its tick, whatever the clock says', { skip: process.platform !== 'linux' && 'only Linux reports them' }, () => withNodeE(async () => {
    const saved = fs.readFileSync(TASKS_FILE);
    const pids = [];
    try {
      const start = async (taskId, script) => { const { pid } = await taskStart({ command: `node -e "${script}"`, taskId }); pids.push(pid); return pid; };
      await start('live', 'setInterval(() => {}, 1000)');
      const parent = await start('parent', "require('child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' }).unref()");
      await waitFor(() => !pidAlive(parent), 'the exit of the main process');
      const { live, parent: left } = JSON.parse(fs.readFileSync(TASKS_FILE, 'utf8'));
      const others = {
        'runs, the clock was set forward': [{ ...live, startTime: beforeBoot(), pidStart: 'Thu Jan  1 00:00:00 1970' }, true],
        'left processes, the clock was set forward': [{ ...left, startTime: beforeBoot() }, true],
        'its id went to a program started a moment later': [{ ...live, pidTicks: live.pidTicks - 100 }, false],
        'left processes in an earlier boot': [{ ...left, bootId: '00000000' }, false],
      };
      fs.writeFileSync(TASKS_FILE, JSON.stringify(Object.fromEntries(Object.entries(others).map(([taskId, [task]]) => [taskId, { ...task, taskId }]))));
      const listed = await taskManage({ action: 'list' });
      assert.deepEqual(Object.fromEntries(listed.map((task) => [task.taskId, task.alive])), Object.fromEntries(Object.entries(others).map(([taskId, [, alive]]) => [taskId, alive])));
    } finally {
      for (const pid of pids) try { process.kill(-pid, 'SIGKILL'); } catch {}
      fs.writeFileSync(TASKS_FILE, saved);
    }
  }));

  await test('on Windows a task an earlier AkiMCP started is told from others by the start time PowerShell reports', { skip: process.platform === 'win32' && 'a stand-in answers for PowerShell' }, async () => {
    const saved = fs.readFileSync(TASKS_FILE);
    const { PATH } = process.env;
    const platform = Object.getOwnPropertyDescriptor(process, 'platform');
    const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'powershell-'));
    const asked = path.join(bin, 'asked');
    const started = Date.now() - 2 * HOUR;
    const at = (ms) => new Date(ms).toISOString();
    try {
      fs.writeFileSync(path.join(bin, 'powershell'), `#!/bin/sh\necho "$*" >> '${asked}'\ncase "$*" in *"-Id ${process.pid})"*) echo ${at(started).replace('Z', '0000Z')} ;; *"-Id ${process.ppid})"*) echo none ;; esac\n`, { mode: 0o755 });
      process.env.PATH = `${bin}${path.delimiter}${PATH}`;
      Object.defineProperty(process, 'platform', { value: 'win32', configurable: true });
      const id = `test_windows_${Date.now()}`;
      await taskStart({ command: 'node -v', taskId: id });
      await waitFor(() => 'exitCode' in JSON.parse(fs.readFileSync(TASKS_FILE, 'utf8'))[id], 'the exit');
      assert.equal(fs.existsSync(asked), false, 'a launch does not wait for PowerShell');
      const others = {
        'still the same program': [{ startTime: at(started + 1000) }, true],
        'its id went to a program started a day later': [{ startTime: at(started - 24 * HOUR) }, false],
        'its id went to a program of another user': [{ startTime: at(Date.now()), pid: process.ppid }, false],
        'PowerShell gives no answer': [{ startTime: at(Date.now()), pid: 1 }, true],
      };
      seedTasks(Object.entries(others).map(([taskId, [task]]) => ({ taskId, ...task })));
      const listed = await taskManage({ action: 'list' });
      assert.deepEqual(Object.fromEntries(listed.map((task) => [task.taskId, task.alive])), Object.fromEntries(Object.entries(others).map(([taskId, [, alive]]) => [taskId, alive])));
    } finally {
      Object.defineProperty(process, 'platform', platform);
      process.env.PATH = PATH;
      fs.writeFileSync(TASKS_FILE, saved);
      fs.rmSync(bin, { recursive: true, force: true });
    }
  });

  await test('a task that 4.7.0 recorded as completed is stopped with the processes it left', { skip: posixOnly }, () => withNodeE(async () => {
    const id = `test_upgrade_${Date.now()}`;
    let started = null;
    try {
      started = await taskStart({ command: `node -e "require('child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' }).unref()"`, taskId: id });
      await waitFor(async () => 'exitCode' in (await taskManage({ action: 'status', taskId: id })), 'the exit of the main process');
      const tasks = JSON.parse(fs.readFileSync(TASKS_FILE, 'utf8'));
      const { taskId, pid, pidStart, command, bin, cwd, startTime, status, logFile, exitCode, exitSignal } = tasks[id];
      fs.writeFileSync(TASKS_FILE, JSON.stringify({ ...tasks, [id]: { taskId, pid, pidStart, command, bin, cwd, startTime, status, logFile, exitCode, exitSignal } }));
      const stopped = await taskManage({ action: 'stop', taskId: id });
      assert.deepEqual([status, stopped.wasAlive, stopped.exited], ['completed', true, true]);
      assert.throws(() => process.kill(-pid, 0), 'nothing of it is left');
      await taskManage({ action: 'list' });
      const { status: kept, allExited } = await taskManage({ action: 'status', taskId: id });
      assert.deepEqual([kept, allExited], ['stopped', true], 'its record can no longer name another program');
    } finally {
      if (started) try { process.kill(-started.pid, 'SIGKILL'); } catch {}
      await taskManage({ action: 'delete', taskId: id }).catch(() => {});
    }
  }));

  // 9. Test task_manage: list
  const listResult = await taskManage({ action: 'list' });
  const found = listResult.find((t) => t.taskId === testId);
  assert.deepEqual([found?.command, found?.status, found?.alive], ['node -v', 'completed', false], 'the finished task is listed as it ended');

  // 10. Test task_manage: delete
  const delResult = await taskManage({ action: 'delete', taskId: testId });
  assert.equal(delResult.deleted, true);
  const afterDeleteList = await taskManage({ action: 'list' });
  assert.ok(!afterDeleteList.find((t) => t.taskId === testId), 'Task must be removed after delete');

  console.log('task-mcp.test.js: ok');
}

await runTests();
