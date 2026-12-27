#!/usr/bin/env node
// The served tool surface as one contract (docs/arch/provider-toolkit.md): size budget, annotations, description length, cross-references, provider on/off and detection.
import './setup.js';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';

// A temp data dir so the owner's setting.json (agy.allowedModes, providers) never shapes the measured surface, and setEnabled below never writes the real one.
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tool-surface-test-')));
process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true }));
fs.mkdirSync(path.join(tmp, 'data'));
fs.writeFileSync(path.join(tmp, 'data', 'setting.json'), JSON.stringify({ folders: [tmp] }));
process.env.AKI_MCP_DATA_DIR = path.join(tmp, 'data');
const { createToolsServer } = await import('../scripts/tools-server.js');
const { PROVIDERS, listProviders, setEnabled, redetect } = await import('../scripts/provider-registry.js');
const { TOOL_BUDGET, DEFAULT_PREFIX, IDENTITY } = await import('../scripts/mcp-name.js');
// What's installed decides what's served, so every probe here says installed — the full surface, on every machine; the real probes return after the PATH check below.
const realDetect = new Map(PROVIDERS.map((p) => [p, p.detect]));
const pretendInstalled = () => { for (const p of PROVIDERS) if (p.detect) p.detect = () => ({ available: true }); };
const restoreDetection = () => { for (const [p, detect] of realDetect) p.detect = detect; };
pretendInstalled();

// JSON.stringify(tools/list .tools).length measured 2026-10-02 at P0 (36 tools, before annotations). Budget = baseline × 1.10; raising it is a deliberate change in the diff, never a silent drift.
const BASELINE_CHARS = 27207;
// Each new tool is a measured raise on top of the baseline budget, so growth stays visible line by line.
const RAISES = [
  { date: '2026-10-02', why: 'P6 aiobox provider (aki__aiobox, aki__aiobox_write) and the devtools hint pointing at it', chars: 2687 },
  { date: '2026-10-03', why: 'aiobox_write op=compose (akipanel compose v2) and the account in aiobox op=read', chars: 214 },
  { date: '2026-10-03', why: 'akidevrule_context: a session named by an AIObox handle drives its own window through aki__aiobox', chars: 278 },
  { date: '2026-10-03', why: 'aiobox: handles are renumbered on AIObox restart, so window takes a chat id, expect guards the target, op=windows names stable ids', chars: 207 },
  { date: '2026-10-03', why: 'aiobox: op=state (guide in the result, not the description), whoami, wait_idle, run_macro, from', chars: 595 },
  { date: '2026-10-03', why: 'aiobox_write op=send (akipanel send v1) and its wait argument', chars: 157 },
  { date: '2026-10-04', why: 'rule receipt gate: every tool that acts takes receipt (docs/plan/done/rule-receipt-gate.md), and akidevrule_context says so', chars: 2285 },
  { date: '2026-10-24', why: 'ss session file: optional ss beside receipt on the 20 acting tools, ss and label on akidevrule_context, SS_STEP replacing the working-file step (docs/plan/ss-session-file.md D5, D7, D10); 35374 before, 36428 after', chars: 1054 },
  { date: '2026-10-25', why: 'ss v2: SS_STEP points at the docs/feat/session-file.md shape (frontmatter + headings) and the one-writer handoff with parent/successor (docs/plan/ss-session-file.md v2 D3, D9); 36717 before, 37110 after', chars: 393 },
  { date: '2026-11-02', why: 'ss: SS_STEP points at the session-file doc by URL and names the successor exception (docs/feat/session-file.md § One writer, chained handoffs); 37304 before, 37428 after', chars: 124 },
  { date: '2026-12-15', why: 'ss: require ss for substantive read-only sessions and verbatim ## Asked (docs/plan/done/ss-for-substantive-readonly-sessions.md P1.1); 37883 before, 38008 after', chars: 125 },
  { date: '2026-12-26', why: 'ss: a chat the owner hands an ss path keeps that file, one writer at a time (docs/plan/done/ss-long-round.md); 38008 before, 38385 after', chars: 377 },
  { date: '2026-12-27', why: '1A+: read_text_file startLine/endLine and search_content context (docs/plan/done/akimcp-4.9-improvements.md); 38385 before, 38666 after', chars: 281 },
];
const BUDGET_CHARS = Math.round(BASELINE_CHARS * 1.1) + RAISES.reduce((sum, r) => sum + r.chars, 0);
// Measured 2026-12-27 on the full surface (39 tools): 38666 chars, 39 under the budget.

const server = createToolsServer();
const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
await server.connect(serverSide);
const client = new Client({ name: 'tool-surface-test', version: '1' });
await client.connect(clientSide);
const served = async () => (await client.listTools()).tools;
const servedNames = async () => (await served()).map((t) => t.name);

// `providers` and `tools` are the default state: agy and kiro are opt-in, so the full surface needs them switched on for one listing.
const providers = listProviders();
const tools = await served();
setEnabled('agy', true);
setEnabled('kiro', true);
const full = await served();
setEnabled('agy', false);
setEnabled('kiro', false);
const json = JSON.stringify(full);
const total = json.length;
const rows = full.map((t) => [t.name, JSON.stringify(t).length, (t.description || '').length]).sort((a, b) => b[1] - a[1]);
// The hash makes "the surface did not change" checkable across a refactor by comparing one line.
console.log(`tool surface: ${full.length} tools, ${total} chars (budget ${BUDGET_CHARS}), sha256 ${createHash('sha256').update(json).digest('hex').slice(0, 16)}`);
for (const [name, size, desc] of rows) console.log(`  ${String(size).padStart(6)}  desc ${String(desc).padStart(4)}  ${name}`);
assert.ok(total <= BUDGET_CHARS, `tools/list is ${total} chars, over the ${BUDGET_CHARS} budget — trim descriptions or raise BASELINE_CHARS deliberately`);

const registered = full;

// readOnlyHint only where the tool cannot write by mechanism; every non-read-only tool also states whether it destroys.
for (const t of registered) {
  assert.equal(typeof t.annotations?.readOnlyHint, 'boolean', `${t.name} lacks annotations.readOnlyHint`);
  // Claude requires both hints on every tool; the registry fills destructiveHint:false for a read-only one.
  assert.equal(typeof t.annotations.destructiveHint, 'boolean', `${t.name} lacks destructiveHint`);
  if (t.annotations.readOnlyHint) assert.equal(t.annotations.destructiveHint, false, `${t.name} is read-only yet destructive`);
}
const readOnly = registered.filter((t) => t.annotations.readOnlyHint).map((t) => t.name);
assert.ok(readOnly.includes('aki__agy_run'), "agy_run is read-only while 'plan' is its only allowed mode");
assert.ok(!readOnly.includes('aki__run_cmd') && !readOnly.includes('aki__write_file'), 'write-capable tools never claim read-only');

// akidevrule_context is the one exception: its description carries the rule-delivery handshake (docs/arch/rule-context-delivery.md, docs/plan/done/rule-context-handshake.md).
for (const t of registered) {
  if (t.name === 'aki__akidevrule_context') continue;
  assert.ok((t.description || '').length <= 700, `${t.name} description is ${t.description.length} chars, over 700`);
}

// No description or parameter text names a model id (except kiro_read's single pinned default id).
const MODEL_ID_SHAPE = /gemini-\d|claude-(sonnet|opus|haiku)-\d|gpt-oss/i;
for (const t of registered) {
  const text = `${t.description || ''} ${Object.values(t.inputSchema?.properties || {}).map((p) => p.description || '').join(' ')}`;
  const hit = text.match(MODEL_ID_SHAPE);
  if (t.name === 'aki__kiro_read') {
    assert.ok(hit, 'kiro_read still names its one pinned, verified model id');
    continue;
  }
  assert.equal(hit, null, `${t.name} names a model id (${hit?.[0]}); read ids from the CLI (list="models"), never hardcode them`);
}

// The README tool count must equal the machine-independent total of tools all providers register.
const registeredCount = providers.flatMap((p) => p.tools).length;
const readme = fs.readFileSync(new URL('../README.md', import.meta.url), 'utf8');
const readmeCounts = [...readme.matchAll(/(\d+)\s+tools/g)].map((m) => Number(m[1]));
assert.ok(readmeCounts.length >= 1, 'README states a tool count');
for (const n of readmeCounts) assert.equal(n, registeredCount, `README says ${n} tools but providers register ${registeredCount}`);

// Every <Tool prefix><name> a description (or the server instructions) points at must be a registered tool, so a rename never leaves a dead reference.
const toolReference = new RegExp(`${IDENTITY.prefix}[a-z0-9_]+`, 'g');
const names = new Set(registered.map((t) => t.name));
const texts = [['instructions', client.getInstructions() || ''], ...registered.map((t) => [t.name, t.description || ''])];
for (const [owner, text] of texts) {
  for (const [ref] of text.matchAll(toolReference)) assert.ok(names.has(ref), `${owner} references ${ref}, which is not a tool`);
}

// Every registered tool belongs to exactly one provider.
assert.deepEqual(providers.flatMap((p) => p.tools).sort(), [...names].sort());

// Every bare tool name fits the tool budget, so any Server ID and Tool prefix inside the name budget keeps the full name under the client ceiling.
for (const toolName of names) assert.ok(toolName.slice(DEFAULT_PREFIX.length).length <= TOOL_BUDGET, `${toolName} is over the ${TOOL_BUDGET}-character tool budget`);

// Switching a provider off hides its tools on the next tools/list and refuses calls; switching back restores them. git is always available (any machine); postman only where installed.
for (const id of ['git', 'postman']) {
  const { tools: own } = providers.find((p) => p.id === id);
  setEnabled(id, false);
  const off = await servedNames();
  assert.ok(own.every((n) => !off.includes(n)), `${id} tools still served after setEnabled(false)`);
  const refused = await client.callTool({ name: own[0], arguments: id === 'git' ? { op: 'status' } : {} }).catch((e) => ({ isError: true, content: [{ text: e.message }] }));
  assert.ok(refused.isError, `${own[0]} must refuse while ${id} is off`);
  assert.equal(JSON.parse(fs.readFileSync(path.join(tmp, 'data', 'setting.json'), 'utf8')).providers[id].enabled, false, 'the switch persists in setting.json');
  setEnabled(id, true);
  const on = await servedNames();
  assert.ok(own.every((n) => on.includes(n)), `${id} tools missing after setEnabled(true)`);
}
// agy and kiro are opt-in: off until the owner switches them on, whether or not the CLI is installed.
for (const id of ['agy', 'kiro']) {
  const { tools: own, enabled } = providers.find((p) => p.id === id);
  assert.equal(enabled, false, `${id} is off by default`);
  assert.ok(own.every((n) => !tools.some((t) => t.name === n)), `${id} tools are not served by default`);
  assert.equal(setEnabled(id, true).enabled, true);
  const on = await servedNames();
  assert.ok(own.every((n) => on.includes(n)), `${id} tools served once switched on`);
  setEnabled(id, false);
}
for (const id of ['rule', 'filesystem', 'search', 'shell']) assert.throws(() => setEnabled(id, false), /always on/, `${id} must refuse to switch off`);
assert.throws(() => setEnabled('nope', false), /unknown provider/);

// Detection follows the machine: with an empty PATH neither CLI is found, so their tools are not served; restoring PATH and re-detecting brings back whatever is installed.
restoreDetection();
redetect();
const beforeBlind = await servedNames();
const savedPath = process.env.PATH;
process.env.PATH = '';
const blind = redetect();
assert.equal(blind.find((p) => p.id === 'agy').available, false);
assert.match(blind.find((p) => p.id === 'kiro').reason, /not on PATH/);
const withoutPath = await servedNames();
assert.ok(!withoutPath.includes('aki__agy_run') && !withoutPath.includes('aki__kiro_read'), 'CLI tools hidden when their binary is not on PATH');
process.env.PATH = savedPath;
redetect();
assert.deepEqual(await servedNames(), beforeBlind, 'the surface is back to where it started');

// The panel's API drives the same registry, so a switch there reaches this live server.
const { ROUTES } = await import('../scripts/panel.js');
assert.deepEqual(await ROUTES['GET /api/providers'](), listProviders());
const afterOff = await ROUTES['POST /api/providers']({ id: 'git', enabled: false });
assert.equal(afterOff.find((p) => p.id === 'git').enabled, false);
assert.ok(!(await servedNames()).includes('aki__git'), 'a panel switch hides the tool on the live server');
await ROUTES['POST /api/providers']({ id: 'git', enabled: true });
await assert.rejects(ROUTES['POST /api/providers']({ id: 'shell', enabled: false }), /always on/);
assert.equal((await ROUTES['POST /api/providers']({ redetect: true })).length, providers.length);
assert.deepEqual(await servedNames(), beforeBlind);

await client.close();
console.log('tool-surface.test.js: ok');
