#!/usr/bin/env node
import './setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import {
  register,
  taskStart,
  taskManage,
  readLogTail,
  pruneTasks,
} from '../scripts/task-mcp.js';
import { pidAlive } from '../scripts/pid-alive.js';
import { readSettings, writeSettings } from '../scripts/allowlist.js';
import { USER_DIR } from '../scripts/userdata.js';

const TASKS_FILE = path.join(USER_DIR, 'tasks.json');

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
  assert.equal(pidAlive(999999), false, 'Non-existent PID must not be alive');
  assert.equal(pidAlive(0), false);
  assert.equal(pidAlive(-1), false);
  assert.equal(pidAlive(1.5), false);
  test('pidAlive treats EPERM on PID 1 as alive', { skip: process.platform === 'win32' ? 'POSIX PID 1 EPERM check not applicable on Windows' : false }, () => {
    assert.equal(pidAlive(1), true, 'pid 1 is not ours to signal (EPERM) and is alive');
  });

  // 3. Test log tailing logic
  const tempLog = path.join(os.tmpdir(), `test-tail-${Date.now()}.log`);
  fs.writeFileSync(tempLog, 'line1\nline2\nline3\nline4\nline5\n', 'utf8');
  try {
    const fullLog = readLogTail(tempLog, 1024);
    assert.equal(fullLog, 'line1\nline2\nline3\nline4\nline5\n');

    const last2Lines = readLogTail(tempLog, 1024, 2);
    assert.equal(last2Lines, 'line4\nline5\n');

    const smallByteTail = readLogTail(tempLog, 10);
    assert.ok(smallByteTail.includes('truncated'));
  } finally {
    try { fs.unlinkSync(tempLog); } catch {}
  }

  // 3b. Pruning past the cap drops only finished records, oldest first; a live task stays whatever its age (a forgotten dev server must stay listable and stoppable).
  const old = (i) => new Date(Date.UTC(2020, 0, 1, 0, 0, i)).toISOString();
  const many = { live: { taskId: 'live', pid: process.pid, status: 'running', startTime: old(0) }, dead: { taskId: 'dead', pid: 999999, status: 'running', startTime: old(1) } };
  for (let i = 0; i < 101; i++) many[`done${i}`] = { taskId: `done${i}`, pid: 999999, status: 'completed', startTime: old(10 + i) };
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
  const missingCwd = path.join(os.homedir(), `missing-cwd-${Date.now()}`);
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
    cwd: os.homedir(),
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
      tasks[id].pidStart = 'Thu Jan  1 00:00:00 1970';
      fs.writeFileSync(TASKS_FILE, JSON.stringify(tasks));
      const res = await taskManage({ action: 'stop', taskId: id });
      assert.deepEqual([res.wasAlive, pidAlive(started.pid)], [false, true], 'a process now under that pid is never signalled');
    } finally {
      if (started) try { process.kill(-started.pid, 'SIGKILL'); } catch {}
      if (started) await waitFor(() => !pidAlive(started.pid), 'the killed task exit').then(() => taskManage({ action: 'delete', taskId: id })).catch(() => {});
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
