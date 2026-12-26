#!/usr/bin/env node
import './setup.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// userdata.js reads AKI_MCP_DATA_DIR at import: an empty dir means the DEFAULT allowlist, never the machine owner's edited one.
const tmpData = fs.mkdtempSync(path.join(os.tmpdir(), 'shell-mcp-test-'));
process.env.AKI_MCP_DATA_DIR = tmpData;
process.on('exit', () => fs.rmSync(tmpData, { recursive: true, force: true }));
const { Shell } = await import('../scripts/shell-mcp.js');
const { MAX_SHOWN } = await import('../scripts/output-shape.js');

async function run() {
  const shell = new Shell();

  // Shell metacharacters inside quotes are inert argv literals (execFile never spawns a shell): a quoted `|`/`$` is not rejected and tokenizes to the real bin.
  const parsed = shell.parse("grep -E '^(name|description):' file");
  assert.equal(parsed.bin, 'grep', 'quoted metacharacters must not block the grep command');
  assert.deepEqual(
    parsed.args,
    ['-E', '^(name|description):', 'file'],
    'quotes must be stripped, leaving the pattern as one argv literal',
  );

  // A quoted trailing `$` is likewise inert.
  assert.doesNotThrow(
    () => shell.parse("grep -E 'foo$' file"),
    'a quoted $ must not be rejected',
  );

  // The guard still holds for metacharacters OUTSIDE quotes: real chaining/redirection is rejected.
  assert.throws(
    () => shell.parse('a | b'),
    /chaining\/redirection/,
    'an unquoted pipe must still be rejected',
  );
  assert.throws(
    () => shell.parse('echo $HOME'),
    /chaining\/redirection/,
    'an unquoted $ must still be rejected',
  );

  // Default allowlist: git's write forms are refused, read forms pass, and the refusal says why.
  const allowed = (cmd) => { const { bin, args } = shell.parse(cmd); shell.checkPermission(bin, args); };
  for (const cmd of ['git branch -a', 'git branch', 'git tag', "git tag -l 'v*'", 'git remote -v', 'git remote get-url origin', 'git status', 'git log -5']) {
    assert.doesNotThrow(() => allowed(cmd), cmd);
  }
  for (const cmd of ['git branch -D x', 'git branch newbranch', 'git tag -d v1', 'git tag v9', 'git remote set-url origin x', 'git remote add o x', 'git diff --output=/tmp/x']) {
    assert.throws(() => allowed(cmd), /write form/, cmd);
  }
  assert.throws(() => allowed('git push'), /"git" is limited to: .*status/, 'a blocked subcommand names what is allowed');
  assert.throws(() => allowed('docker ps'), /not in the allowlist.*shell\.allowlist\.added in .*setting\.json \(live on the next call\).*control panel/, 'a blocked binary says where to add it, the file first');
  assert.throws(() => allowed('git tag -f 3.0.0 HEAD'), /write form.*bare "git" to shell\.allowlist\.added in .*setting\.json/, 'a git write form says how to allow it');

  // Bare "git" added to setting.json allows every write form on the next call, no restart, even listed twice beside the default git entry.
  const settingsPath = path.join(tmpData, 'setting.json');
  fs.writeFileSync(settingsPath, JSON.stringify({ shell: { allowlist: { added: ['git', 'rm', 'git'], revoked: [] } } }));
  for (const cmd of ['git tag -f 3.0.0 HEAD', 'git tag -d v1', 'git push', 'git branch -D x']) {
    assert.doesNotThrow(() => allowed(cmd), cmd);
  }
  fs.rmSync(settingsPath);
  assert.throws(() => allowed('git tag -f 3.0.0 HEAD'), /write form/, 'removing the entry restores the read-only default');

  // A git row that also lists commit may make a new tag; deleting or moving one stays refused.
  fs.writeFileSync(settingsPath, JSON.stringify({ shell: { allowlist: { added: [['git', 'status', 'tag', 'branch', 'commit']] } } }));
  const refusal = (cmd) => { try { allowed(cmd); return ''; } catch (e) { return e.message; } };
  const newTags = ['git tag 9.9.9', 'git tag 9.9.9 0123abc', "git tag -a 9.9.9 -m 'v9.9.9: x'", 'git tag --annotate 9.9.9 --message x', 'git tag 9.9.9 --message=x'];
  assert.deepEqual(newTags.map((cmd) => [cmd, refusal(cmd)]).filter(([, why]) => why).map(([cmd]) => cmd), [], 'a new tag runs');
  const notNewTags = ['git tag -d 9.9.9', 'git tag --delete 9.9.9', 'git tag --del 9.9.9', 'git tag -f 9.9.9', 'git tag --force 9.9.9', 'git tag -a -f 9.9.9 -m x', 'git tag -am x 9.9.9', 'git tag -s 9.9.9', 'git tag -m -m -d 9.9.9', 'git tag -a -m x', 'git tag 9.9.9 HEAD extra', 'git branch new'];
  assert.deepEqual(notNewTags.filter((cmd) => !/write form/.test(refusal(cmd))), [], 'anything else stays a refused write form');
  fs.rmSync(settingsPath);

  // A command returns stdout, plus stderr under [stderr] when there is any; a failing one adds why it failed.
  const node = (code) => shell.run(process.execPath, ['-e', code], process.cwd());
  const failed = await node('console.log("OUT-LINE");console.error("ERR-LINE");process.exit(3)');
  assert.equal(failed.isError, true);
  assert.equal(failed.content[0].text, '[exit code 3]\nOUT-LINE\n[stderr]\nERR-LINE', 'stdout, stderr and exit code all survive');
  const silent = await node('process.exit(1)');
  assert.equal(silent.content[0].text, '[exit code 1]', 'no output still says why');
  const passed = await node('console.log("fine");console.error("warn")');
  assert.equal(passed.isError, undefined);
  assert.equal(passed.content[0].text, 'fine\n[stderr]\nwarn', 'stderr of an exit-0 command is returned under [stderr]');
  assert.equal((await node('console.log("fine")')).content[0].text, 'fine\n', 'no stderr, no [stderr] line');
  assert.equal((await node('')).content[0].text, '(no output)');
  const floodLines = Math.ceil(MAX_SHOWN / 36);
  const flood = await node(`for (let i=0;i<${floodLines};i++) console.log("line "+i+" "+"z".repeat(30))`);
  assert.match(flood.content[0].text.split('\n')[0], /^\[output truncated: /, 'a flood is cut and announced on line 1');

  const missing = await shell.run('aki-no-such-binary-xyz', [], process.cwd());
  assert.equal(missing.isError, true);
  assert.match(missing.content[0].text, /^\["aki-no-such-binary-xyz" is not an executable on PATH \(on Windows: grep, tail and the other Unix tools come with Git for Windows/, 'a binary that is not there says so, with the Windows cause');

  // Windows rules, driven here through the platform argument: Git's usr/bin joins PATH once, at the end, and only when it exists.
  const { extendPath, launchOf, launchShim } = await import('../scripts/find-on-path.js');
  const gitRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'git-for-windows-'));
  for (const dir of ['cmd', 'usr/bin']) fs.mkdirSync(path.join(gitRoot, dir), { recursive: true });
  for (const name of ['git', 'git.exe']) fs.writeFileSync(path.join(gitRoot, 'cmd', name), '', { mode: 0o755 });
  const env = { PATH: ['/nowhere', path.join(gitRoot, 'cmd')].join(path.delimiter) };
  assert.deepEqual(extendPath(env, 'win32'), [path.join(gitRoot, 'usr', 'bin')]);
  assert.equal(env.PATH.split(path.delimiter).at(-1), path.join(gitRoot, 'usr', 'bin'), 'appended, so names that already resolve keep their program');
  assert.deepEqual(extendPath(env, 'win32'), [], 'a second call adds nothing');
  assert.deepEqual(extendPath({ PATH: '/nowhere' }, 'win32'), [], 'no Git for Windows, nothing added');
  assert.deepEqual(extendPath({ ...env }, 'linux'), [], 'other platforms add nothing');
  assert.deepEqual(launchOf('git', ['status'], 'win32'), ['git', ['status']], 'a real executable starts as itself');
  fs.rmSync(gitRoot, { recursive: true, force: true });

  // A win32 .cmd shim starts through cmd.exe with one verbatim, fully quoted line; the header argument keeps its space; anything else starts as itself.
  const shimEnv = { ComSpec: 'C:\\Windows\\System32\\cmd.exe' };
  const header = 'Authorization: Bearer abc';
  const viaCmd = launchShim('claude', ['mcp', 'add', '--header', header], { platform: 'win32', env: shimEnv, find: () => 'C:\\Program Files\\nodejs\\claude.cmd' });
  assert.deepEqual(viaCmd, { file: 'C:\\Windows\\System32\\cmd.exe', args: ['/d', '/s', '/c', '""C:\\Program Files\\nodejs\\claude.cmd" mcp add --header "Authorization: Bearer abc""'], options: { windowsVerbatimArguments: true } });
  assert.deepEqual(launchShim('claude', ['--version'], { platform: 'win32', env: shimEnv, find: () => null }), { file: 'claude', args: ['--version'], options: {} }, 'a real executable starts as itself');
  assert.deepEqual(launchShim('claude', ['--version'], { platform: 'linux', find: () => '/x/claude.cmd' }), { file: 'claude', args: ['--version'], options: {} }, 'other platforms never reach cmd.exe');
  // npm leaves claude (sh), claude.cmd and claude.ps1 side by side: the real finder must land on the .cmd, not the bare name.
  const npmBin = fs.mkdtempSync(path.join(os.tmpdir(), 'npm-bin-'));
  for (const name of ['claude', 'claude.cmd', 'claude.ps1']) fs.writeFileSync(path.join(npmBin, name), '', { mode: 0o755 });
  const found = launchShim('claude', ['--version'], { platform: 'win32', env: { PATH: npmBin, ComSpec: 'cmd.exe' } });
  assert.equal(found.args[3], `""${path.join(npmBin, 'claude.cmd')}" --version"`);
  fs.rmSync(path.join(npmBin, 'claude.cmd'));
  assert.deepEqual(launchShim('claude', ['--version'], { platform: 'win32', env: { PATH: npmBin } }), { file: 'claude', args: ['--version'], options: {} }, 'no .cmd or .bat: start the bare name as today');
  fs.rmSync(npmBin, { recursive: true, force: true });
  assert.throws(() => launchShim('claude', ['%PATH%'], { platform: 'win32', env: shimEnv, find: () => 'C:\\n\\claude.cmd' }), /cmd\.exe would reinterpret/);

  // Balanced preset: flag-aware curl/sed/tar/zip and script-path-only node/python3/pytest
  fs.writeFileSync(settingsPath, JSON.stringify({ shell: { allowlist: { preset: 'balanced', added: [], revoked: [] } } }));
  for (const cmd of [
    'curl https://example.com',
    'curl -sS https://example.com',
    'curl -sSL -m 5 https://example.com',
    "sed -n '1,10p' README.md",
    'tar -czf /tmp/out.tgz scripts',
    'zip -rq /tmp/out.zip scripts',
    'node scripts/version.js',
    'node --check scripts/version.js',
    'node -v',
    'python3 scripts/x.py --flag',
    'pytest -q test',
    'git add README.md',
    'git commit -m "msg"',
    'env FOO=1 git status',
  ]) {
    assert.doesNotThrow(() => allowed(cmd), `Balanced should allow: ${cmd}`);
  }
  for (const cmd of [
    'curl -o /tmp/x https://example.com',
    'curl https://example.com -o /tmp/x',
    'curl -O https://example.com/a',
    'curl -d a=1 https://example.com',
    'curl -F f=@a https://example.com',
    'curl -T a https://example.com',
    'curl -K cfg https://example.com',
    "sed -i 's/a/b/' README.md",
    "sed 's/a/b/' -i README.md",
    'tar -xf a.tar --to-command=sh',
    'zip -T -TT sh a.zip',
    'node -e "process.exit(0)"',
    'node --eval="1"',
    'node',
    'node -',
    'python3 -c "print(1)"',
    'python3 -m http.server',
    'python3',
    'git push origin main',
    'git reset --hard',
    'ssh host ls',
  ]) {
    assert.throws(() => allowed(cmd), `Balanced should refuse: ${cmd}`);
  }

  // env de-prefixing (F2) + Safe/Balanced code-loading env guard: env never bypasses the target binary or smuggles code via env vars
  fs.writeFileSync(settingsPath, JSON.stringify({ shell: { allowlist: { preset: 'safe', added: [['env', 'PATH=/usr/bin'], 'env'], revoked: [] } } }));
  assert.doesNotThrow(() => allowed('env FOO=bar git status'), 'env prefix + allowed command passes');
  assert.doesNotThrow(() => allowed('env NODE_OPTIONS=--max-old-space-size=4096 git status'), 'safe NODE_OPTIONS passes on Safe');
  assert.throws(() => allowed('env PATH=/x git status'), /^Error: env PATH /, 'PATH override refused on Safe');
  assert.throws(() => allowed('env GIT_SSH_COMMAND=sh git status'), /^Error: env GIT_SSH_COMMAND /, 'GIT_SSH_COMMAND refused on Safe');
  assert.throws(() => allowed('env NODE_OPTIONS=--import=./x.js git status'), /^Error: env NODE_OPTIONS /, 'code-loading NODE_OPTIONS refused on Safe');
  assert.throws(() => allowed('env PATH=/x docker ps'), /"docker ps" is not in the allowlist/, 'env prefix re-checks real binary');
  assert.throws(() => allowed('env PATH=/x rm -rf /'), /"rm -rf" is not in the allowlist/, 'env prefix cannot smuggle rm on Safe');
  assert.throws(() => allowed('env -S "git status"'), /"env" flags/, 'env flags refused');
  assert.throws(() => allowed('env FOO=1'), /requires a command/, 'bare env refused');

  // Command guard: active across all presets (including Full), one allow + one refuse case per rule (no real command runs here)
  fs.writeFileSync(settingsPath, JSON.stringify({ shell: { allowlist: { preset: 'full', added: ['dd', 'mkfs.ext4', 'fdisk', 'parted', 'wipefs', 'diskutil', 'shutdown', 'reboot', 'halt', 'poweroff', 'killall', 'sudo', 'su', 'doas', 'chown', 'dropdb'], revoked: [] } } }));
  for (const okCmd of [
    'rm -rf dist',
    'chmod -R 755 ./dist',
    'chown -R user ./dist',
    'dd if=/dev/zero of=/tmp/zero.bin count=1',
    'diskutil list',
    'ps aux',
    'whoami',
    'git push origin main',
    'git push --force-with-lease origin main',
    'git reset HEAD~1',
    'git clean -n',
    'npm pack',
    'gh release create v1.0.0',
    'docker system prune -f',
    'kubectl delete pod mypod',
  ]) {
    assert.doesNotThrow(() => allowed(okCmd), `Full command-guard allow case: ${okCmd}`);
  }
  for (const [badCmd, pat] of [
    ['rm -rf /', /\[guard: protected-folder/i],
    ['rm -rf /*', /\[guard: protected-folder/i],
    ['rm -rf ~', /\[guard: protected-folder/i],
    ['rm -rf ..', /\[guard: protected-folder/i],
    [`rm -rf ${path.dirname(os.homedir())}`, /\[guard: protected-folder/i],
    ['rm --no-preserve-root /tmp/x', /\[guard: protected-folder/i],
    ['rm -rf', /\[guard: protected-folder/i],
    ['env PATH=/x rm -rf /', /\[guard: protected-folder/i],
    ['chmod -R 777 /', /\[guard: protected-folder/i],
    ['chmod -R 777 /etc', /\[guard: protected-folder/i],
    ['chown -R root /usr', /\[guard: protected-folder/i],
    ['dd if=/dev/zero of=/dev/disk0', /\[guard: whole-computer/i],
    ['mkfs.ext4 /dev/sda1', /\[guard: whole-computer/i],
    ['fdisk /dev/sda', /\[guard: whole-computer/i],
    ['parted /dev/sda', /\[guard: whole-computer/i],
    ['wipefs -a /dev/sda', /\[guard: whole-computer/i],
    ['diskutil eraseDisk APFS Test disk2', /\[guard: whole-computer/i],
    ['shutdown -h now', /\[guard: whole-computer/i],
    ['reboot', /\[guard: whole-computer/i],
    ['halt', /\[guard: whole-computer/i],
    ['poweroff', /\[guard: whole-computer/i],
    ['killall Finder', /\[guard: whole-computer/i],
    ['sudo ls', /\[guard: whole-computer/i],
    ['su -', /\[guard: whole-computer/i],
    ['doas ls', /\[guard: whole-computer/i],
    ['git push --force origin main', /\[guard: published/i],
    ['git push -f origin main', /\[guard: published/i],
    ['git reset --hard', /\[guard: uncommitted-work/i],
    ['git clean -fdx', /\[guard: uncommitted-work/i],
    ['git clean -fxd', /\[guard: uncommitted-work/i],
    ['git filter-branch --all', /\[guard: published/i],
    ['git filter-repo --force', /\[guard: published/i],
    ['git -c core.sshCommand=sh status', /\[guard: whole-computer/i],
    ['git config user.name test', /\[guard: whole-computer/i],
    ['npm publish', /\[guard: published/i],
    ['npm unpublish pkg@1.0.0', /\[guard: published/i],
    ['gh release delete v1.0.0', /\[guard: published/i],
    ['docker system prune --volumes', /\[guard: stored-data/i],
    ['kubectl delete namespace prod', /\[guard: stored-data/i],
    ['dropdb prod', /\[guard: stored-data/i],
  ]) {
    assert.throws(() => allowed(badCmd), pat, `Full command-guard refuse case: ${badCmd}`);
  }

  // Entry-point wiring for both run_cmd and task_start with a harmless command (even if the guard failed, chmod u+rwX on a temp folder deletes nothing).
  const { taskStart } = await import('../scripts/task-mcp.js');
  const guardedDir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'shell-guard-entry-')));
  try {
    fs.writeFileSync(settingsPath, JSON.stringify({ folders: [guardedDir], shell: { allowlist: { preset: 'balanced', added: [], revoked: [] } } }));
    const harmlessHit = `chmod -R u+rwX ${guardedDir}`;
    const refusedRun = await new Shell().execute(harmlessHit, guardedDir);
    assert.equal(refusedRun.isError, true);
    assert.match(refusedRun.content[0].text, /^rejected: (?!rejected: ).*\[guard: protected-folder/);
    await assert.rejects(taskStart({ command: harmlessHit, cwd: guardedDir }), /\[guard: protected-folder/);

    // Legacy opt-out shell.allowlist.denyGuards: false still disables every guard rule for backwards compatibility.
    fs.writeFileSync(settingsPath, JSON.stringify({ folders: [guardedDir], shell: { allowlist: { preset: 'full', denyGuards: false, added: [], revoked: [] } } }));
    assert.doesNotThrow(() => allowed('git reset --hard'));
    assert.doesNotThrow(() => allowed('npm publish'));
    assert.doesNotThrow(() => allowed(harmlessHit));
  } finally {
    fs.rmSync(guardedDir, { recursive: true, force: true });
    if (fs.existsSync(settingsPath)) fs.rmSync(settingsPath);
  }

  console.log('shell-mcp.test.js: ok');
}

await run();
