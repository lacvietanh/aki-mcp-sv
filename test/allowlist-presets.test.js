#!/usr/bin/env node
// Shell allowlist presets (Safe / Balanced / Full), delta storage, and panel preset switching + Undo.
import './setup.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'allowlist-presets-test-'));
process.env.AKI_MCP_DATA_DIR = tmpDir;
process.on('exit', () => fs.rmSync(tmpDir, { recursive: true, force: true }));

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const href = (name) => pathToFileURL(path.join(repoRoot, 'scripts', name)).href;
const settingsFile = path.join(tmpDir, 'setting.json');

const {
  DEFAULT_ALLOWLIST,
  PRESETS,
  PRESET_NAMES,
  buildPresets,
  loadAllowlist,
  loadAllowlistState,
  resolvePresetName,
  toStored,
} = await import('../scripts/allowlist.js');

const LEGACY_UNIX = [
  'ls', 'cat', 'pwd', 'grep', 'head', 'tail', 'wc', 'file', 'stat', 'tree', 'ps', 'df', 'du',
  'whoami', 'uname', 'uniq', 'cut', 'diff', 'jq',
  'basename', 'dirname', 'realpath', 'which', 'date', 'strings', 'uptime', 'pgrep',
  ['lsof', '-i'],
  ['npm', 'list', 'ls', 'outdated', 'test', 'run'], ['npx', 'vitest'], ['pip', 'freeze', 'list'], ['node', '-v'],
  ['git', 'status', 'log', 'diff', 'show', 'branch', 'remote', 'blame', 'check-ignore', 'ls-files', 'rev-parse', 'tag', 'ls-remote', 'describe', 'shortlog', 'merge-base'],
];
const LEGACY_MAC = ['vm_stat', ['sysctl', '-n'], ['top', '-l'], ['diskutil', 'list', 'info'], 'ifconfig', ['netstat', '-an'], 'sw_vers', 'system_profiler', 'sips', 'open', 'ffmpeg'];
const LEGACY_LINUX = ['free', ['top', '-b'], 'nproc', 'lsblk', ['ip', 'addr'], ['ss', '-tuln']];
const LEGACY_WIN = ['where', 'findstr', 'tasklist', 'hostname', 'systeminfo'];
const legacyExtra = process.platform === 'win32' ? LEGACY_WIN : process.platform === 'darwin' ? LEGACY_MAC : LEGACY_LINUX;
const EXPECTED_SAFE = Object.fromEntries([...LEGACY_UNIX, ...legacyExtra].map((e) => (Array.isArray(e) ? [e[0], e.slice(1)] : [e, null])));

test('Safe preset deep-equals the pre-change DEFAULT_ALLOWLIST and is the fresh-install default', () => {
  if (fs.existsSync(settingsFile)) fs.rmSync(settingsFile);
  assert.deepEqual(PRESET_NAMES, ['safe', 'balanced', 'full']);
  assert.deepEqual(PRESETS.safe, EXPECTED_SAFE);
  assert.deepEqual(DEFAULT_ALLOWLIST, EXPECTED_SAFE);
  assert.deepEqual(loadAllowlist(), EXPECTED_SAFE);
  assert.equal(loadAllowlistState().preset, 'safe');
  assert.equal(loadAllowlistState().edited, false);
});

test('Balanced and Full presets filter by platform, exclude env, and contain no absolute paths', () => {
  for (const plat of ['darwin', 'linux', 'win32']) {
    const p = buildPresets(plat);
    for (const name of ['safe', 'balanced', 'full']) {
      const map = p[name];
      assert.equal('env' in map, false, `${plat}/${name} must never list env`);
      for (const bin of Object.keys(map)) {
        assert.equal(bin.includes('/') || bin.includes('\\'), false, `${plat}/${name} entry "${bin}" must be bare binary name`);
      }
    }
    assert.equal('osascript' in p.full, plat === 'darwin', `${plat} full osascript`);
    assert.equal('apt-get' in p.full, plat === 'linux', `${plat} full apt-get`);
    assert.equal('vm_stat' in p.balanced, plat === 'darwin', `${plat} balanced macOS extra`);
    assert.equal('where' in p.balanced, plat === 'win32', `${plat} balanced win32 extra`);
  }
  assert.equal(typeof PRESETS.balanced.curl, 'object');
  assert.ok(Array.isArray(PRESETS.balanced.curl.flags));
  assert.equal(PRESETS.full.curl, null);
  assert.equal(PRESETS.full.git, null);
  assert.equal(PRESETS.full.node, null);
  assert.equal(PRESETS.full.codex, null);
  assert.equal(PRESETS.full.claude, null);
  assert.equal('codex' in PRESETS.safe, false);
  assert.equal('claude' in PRESETS.safe, false);
  assert.equal('codex' in PRESETS.balanced, false);
  assert.equal('claude' in PRESETS.balanced, false);
});

test('deltas compute against chosen base, legacy { added, revoked } stays unchanged, unknown preset falls back to Safe', () => {
  assert.equal(resolvePresetName(undefined), 'safe');
  assert.equal(resolvePresetName('unknown-tier'), 'safe');
  assert.equal(resolvePresetName('balanced'), 'balanced');

  // Clean balanced round-trips to zero deltas
  const cleanBalanced = toStored({ ...PRESETS.balanced }, 'balanced');
  assert.deepEqual(cleanBalanced, { preset: 'balanced', added: [], revoked: [] });

  // Custom addition + removal against balanced records only deltas
  const editedBalanced = { ...PRESETS.balanced, mytool: null };
  delete editedBalanced.unzip;
  const storedBalanced = toStored(editedBalanced, 'balanced');
  assert.equal(storedBalanced.preset, 'balanced');
  assert.deepEqual(storedBalanced.added, ['mytool']);
  assert.deepEqual(storedBalanced.revoked, ['unzip']);

  fs.writeFileSync(settingsFile, JSON.stringify({ shell: { allowlist: storedBalanced } }));
  const loaded = loadAllowlistState();
  assert.equal(loaded.preset, 'balanced');
  assert.equal(loaded.edited, true);
  assert.equal(loaded.effective.mytool, null);
  assert.equal('unzip' in loaded.effective, false);
  assert.deepEqual(loaded.effective.curl, PRESETS.balanced.curl);

  // Legacy v3 { added, revoked } with no preset key behaves identically to Safe + deltas
  fs.writeFileSync(settingsFile, JSON.stringify({ shell: { allowlist: { added: ['htop'], revoked: ['tree'] } } }));
  const leg = loadAllowlistState();
  assert.equal(leg.preset, 'safe');
  assert.equal(leg.edited, true);
  assert.equal(leg.effective.htop, null);
  assert.equal('tree' in leg.effective, false);
  assert.equal('mkdir' in leg.effective, false);

  // Unknown preset fails closed to Safe
  fs.writeFileSync(settingsFile, JSON.stringify({ shell: { allowlist: { preset: 'reckless', added: ['htop'], revoked: [] } } }));
  const fallback = loadAllowlistState();
  assert.equal(fallback.preset, 'safe');
  assert.equal('ssh' in fallback.effective, false);
  assert.equal(fallback.effective.htop, null);
  fs.rmSync(settingsFile);
});

test('panel /api/allowlist/preset switches base, preserves custom entries, and supports lossless Undo + Save', () => {
  const CHILD = `
    const { ROUTES } = await import(process.env.PANEL_URL);
    const { renderPanel } = await import(process.env.PAGE_URL);
    const s0 = await ROUTES['GET /api/state']({});
    // User adds custom tool 'mycustom' on Safe
    await ROUTES['POST /api/allowlist']({ allowlist: { ...s0.allowlist, mycustom: null } });
    const s1 = await ROUTES['GET /api/state']({});
    // One-click switch to Balanced
    const sw = await ROUTES['POST /api/allowlist/preset']({ preset: 'balanced' });
    const s2 = await ROUTES['GET /api/state']({});
    // Save allowlist while on Balanced (e.g. from panel Save button) must preserve flag-aware rules and preset
    await ROUTES['POST /api/allowlist']({ allowlist: s2.allowlist, preset: s2.preset });
    const s3 = await ROUTES['GET /api/state']({});
    // Undo back to previous Safe + mycustom
    await ROUTES['POST /api/allowlist']({ allowlist: sw.previous.allowlist, preset: sw.previous.preset });
    const s4 = await ROUTES['GET /api/state']({});
    const html = renderPanel({ origin: 'http://127.0.0.1:19999', client: 'test', passphrase: 'p', token: 't', accessToken: 'a', repoRoot: process.cwd(), rulesDir: '/rules', userDir: process.env.AKI_MCP_DATA_DIR, isDev: true });
    console.log('RESULT ' + JSON.stringify({ s0Preset: s0.preset, s1Edited: s1.allowlistEdited, sw, s2Preset: s2.preset, s2Edited: s2.allowlistEdited, s3Curl: s3.allowlist.curl, s4Preset: s4.preset, s4HasMkdir: 'mkdir' in s4.allowlist, s4HasCustom: 'mycustom' in s4.allowlist, hasPresetBtns: html.includes('data-preset="balanced"') && html.includes('data-preset="full"') }));
  `;
  const worldDir = fs.mkdtempSync(path.join(os.tmpdir(), 'panel-preset-world-'));
  try {
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', CHILD], {
      cwd: repoRoot,
      encoding: 'utf8',
      env: {
        ...process.env,
        AKI_MCP_DATA_DIR: worldDir,
        PANEL_URL: href('panel.js'),
        PAGE_URL: href('config-page.js'),
      },
    });
    assert.equal(r.status, 0, r.stderr || r.stdout);
    const line = r.stdout.split('\n').find((l) => l.startsWith('RESULT '));
    assert.ok(line, r.stdout);
    const out = JSON.parse(line.slice('RESULT '.length));
    assert.equal(out.s0Preset, 'safe');
    assert.equal(out.s1Edited, true);
    assert.equal(out.sw.preset, 'balanced');
    assert.ok(out.sw.added > 10, `expected >10 added commands, got ${out.sw.added}`);
    assert.equal(out.sw.removed, 0);
    assert.equal(out.sw.customKept, 1);
    assert.equal(out.s2Preset, 'balanced');
    assert.equal(out.s2Edited, true);
    assert.equal(out.sw.effective.mycustom, null);
    assert.equal(typeof out.s3Curl, 'object', 'flag-aware rule survives panel POST /api/allowlist');
    assert.equal(out.s4Preset, 'safe');
    assert.equal(out.s4HasMkdir, false);
    assert.equal(out.s4HasCustom, true);
    assert.equal(out.hasPresetBtns, true);
  } finally {
    fs.rmSync(worldDir, { recursive: true, force: true });
  }
});
