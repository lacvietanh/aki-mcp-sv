#!/usr/bin/env node
// A credential value never leaves through a tool result, whatever route reached its bytes: a directory search over the data dir, or a copy in a file the tools may read (a task log, a spilled output).
import './setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'credential-redaction-test-')));
const dataDir = path.join(tmp, 'data');
fs.mkdirSync(dataDir);
fs.writeFileSync(path.join(dataDir, 'setting.json'), JSON.stringify({ folders: [tmp] }));
process.env.AKI_MCP_DATA_DIR = dataDir;

const token = '0123456789abcdef'.repeat(4);
const passphrase = 'Kq7-mW2x-Rt9v';
fs.writeFileSync(path.join(dataDir, 'tokens.json'), JSON.stringify({ access: { [token]: { exp: 1 } } }));
fs.writeFileSync(path.join(dataDir, 'passphrase.txt'), `${passphrase}\n`);
fs.writeFileSync(path.join(tmp, 'copy.log'), `token=${token} pass=${passphrase}\n`);
const panelToken = 'a1b2c3d4'.repeat(4);
fs.writeFileSync(path.join(dataDir, 'instance.json'), JSON.stringify({ pid: 1, panelPort: 2, token: panelToken, version: '3.0.0', origin: 'https://x.example' }));

const { createToolsServer } = await import('../scripts/tools-server.js');
const { redactError, redactText } = await import('../scripts/roots.js');
const server = createToolsServer();
const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
await server.connect(serverSide);
const client = new Client({ name: 'credential-redaction-test', version: '1' });
await client.connect(clientSide);
try {
  const text = async (name, args) => (await client.callTool({ name, arguments: args })).content.map((c) => c.text).join('\n');
  // run_cmd acts, so it needs the rule receipt (scripts/rule-gate.js).
  const { receipt } = (await client.callTool({ name: 'aki__akidevrule_context', arguments: {} })).structuredContent;

  const grep = await text('aki__run_cmd', { command: `grep -r ${token.slice(0, 16)} .`, cwd: dataDir, receipt });
  assert.ok(grep.includes('tokens.json') && grep.includes('[redacted]'), `grep -r over the data dir still finds the file: ${grep}`);
  assert.ok(!grep.includes(token), 'but the token itself comes back as [redacted]');

  const copy = await text('aki__read_text_file', { path: path.join(tmp, 'copy.log') });
  assert.equal(copy, 'token=[redacted] pass=[redacted]\n', 'a copy in an ordinary file is redacted too, passphrase included');

  // instance.json stays readable for its ports and origin, but the panel token (it opens the panel) is redacted.
  const instance = JSON.parse(await text('aki__read_text_file', { path: path.join(dataDir, 'instance.json') }));
  assert.deepEqual([instance.token, instance.panelPort, instance.origin], ['[redacted]', 2, 'https://x.example']);

  const plain = await text('aki__read_text_file', { path: path.join(dataDir, 'setting.json') });
  assert.ok(plain.includes(tmp), 'text with no credential in it passes unchanged');

  // An oversized one-line output is cut at a code point; the cut must not split the token into halves the result pass misses.
  const { shapeForModel, SHOWN_HEAD } = await import('../scripts/output-shape.js');
  const cut = shapeForModel(`${'x'.repeat(SHOWN_HEAD - 10)}${token}${'y'.repeat(30_000)}`);
  assert.ok(cut.startsWith('[output truncated:') && !cut.includes(token.slice(0, 10)), 'no half token survives the cut');

  // A handler that throws skips the result pass; its message is redacted before the SDK turns it into the error result.
  assert.equal(redactError(new Error(`Unexpected token in ${token}`)).message, 'Unexpected token in [redacted]');

  // The secrets are cached between results, so a roll, written at once and at the same size, must count on the very next result, and a deleted file must drop out.
  const rolled = 'fedcba9876543210'.repeat(4);
  fs.writeFileSync(path.join(dataDir, 'tokens.json'), JSON.stringify({ access: { [rolled]: { exp: 1 } } }));
  assert.equal(redactText(`new ${rolled}`), 'new [redacted]', 'a rolled token is hidden on the next result');
  const tokensFile = path.join(dataDir, 'tokens.json');
  const renamed = `${tokensFile}.tmp`;
  fs.writeFileSync(renamed, JSON.stringify({ access: { [token]: { exp: 1 } } }));
  fs.renameSync(renamed, tokensFile);
  assert.equal(redactText(`back ${token}`), 'back [redacted]', 'an atomic rename-over counts too');
  fs.renameSync(path.join(dataDir, 'passphrase.txt'), path.join(tmp, 'passphrase.moved'));
  assert.equal(redactText(`pass ${passphrase}`), `pass ${passphrase}`, 'a removed credential file no longer feeds the filter');
  fs.renameSync(path.join(tmp, 'passphrase.moved'), path.join(dataDir, 'passphrase.txt'));
  assert.equal(redactText(`pass ${passphrase}`), 'pass [redacted]');

  // A project's .env is no akimcp file: its secrets are known by shape, through each tool that reaches them. Fixtures are built at run time so this file reads unredacted.
  const project = path.join(tmp, 'project');
  fs.mkdirSync(project);
  const botToken = `${'12345678'}:${'Ab-_'.repeat(8)}xyz`;
  const envFile = path.join(project, '.env');
  fs.writeFileSync(envFile, [`AKIDEV_TG_BOT_TOKEN=${botToken}`, 'PORT=3000', `DB_${'PASSWORD'}="hunter 2"`, 'export GH_TOKEN="$(gh auth token)"', ''].join('\n'));
  const env = await text('aki__read_text_file', { path: envFile });
  assert.equal(env, ['AKIDEV_TG_BOT_TOKEN=[redacted]', 'PORT=3000', 'DB_PASSWORD=[redacted]', 'export GH_TOKEN="$(gh auth token)"', ''].join('\n'), 'a secret-named value is hidden; a plain value and a $reference stay');
  const found = await text('aki__search_content', { query: 'AKIDEV_TG', path: project });
  assert.ok(found.includes('.env:1:AKIDEV_TG_BOT_TOKEN=[redacted]') && !found.includes(botToken), `search_content hides it too: ${found}`);
  const grepped = await text('aki__run_cmd', { command: 'grep -r DB_ .', cwd: project, receipt });
  assert.ok(grepped.includes('DB_PASSWORD=[redacted]') && !grepped.includes('hunter'), `and so does run_cmd: ${grepped}`);

  const [pemBegin, pemEnd] = ['BEGIN', 'END'].map((edge) => `-----${edge} RSA PRIVATE KEY-----`);
  fs.writeFileSync(path.join(tmp, 'notes.md'), [
    `bot ${botToken}`,
    `key sk-${'a1B2'.repeat(6)}`,
    `gh ghp_${'a1B2'.repeat(9)}`,
    `Authorization: Bearer ${'z9Y8'.repeat(5)}`,
    `postgres://app:${'pw'.repeat(4)}@db.local/app`,
    `${pemBegin}\nMIIEabc\n${pemEnd}`,
    'plain text stays: a Bearer header, task-1793772142200, PORT=3000',
  ].join('\n'));
  assert.equal(await text('aki__read_text_file', { path: path.join(tmp, 'notes.md') }), [
    'bot [redacted]',
    'key [redacted]',
    'gh [redacted]',
    'Authorization: Bearer [redacted]',
    'postgres://app:[redacted]@db.local/app',
    '[redacted]',
    'plain text stays: a Bearer header, task-1793772142200, PORT=3000',
  ].join('\n'), 'a bare token shape is hidden in any file');

  // The AI saw only [redacted]: writing that back would replace the real value, so the write is refused and the file keeps its bytes.
  const write = async (name, args) => (await client.callTool({ name, arguments: { ...args, path: envFile, receipt } })).content.map((c) => c.text).join('\n');
  assert.ok((await write('aki__write_file', { content: env })).includes('holds values the tools show as [redacted]'), 'write_file of the redacted text is refused');
  assert.ok((await write('aki__edit_file', { edits: [{ oldText: 'PORT=3000', newText: 'PORT=3000\nAPI_KEY=[redacted]' }] })).includes('holds values the tools show as [redacted]'), 'so is an edit that adds the marker');
  await write('aki__edit_file', { edits: [{ oldText: 'PORT=3000', newText: 'PORT=3001' }] });
  const onDisk = fs.readFileSync(envFile, 'utf8');
  assert.ok(onDisk.includes(botToken) && onDisk.includes('PORT=3001\n'), 'a plain line stays editable and the token survives');

  // aki__temp_token is the one tool whose result may carry a temp token (its mint); every other tool shows that token as [redacted].
  const minted = JSON.parse(await text('aki__temp_token', { op: 'mint', name: 'redaction-check', receipt }));
  const tempToken = /^TOKEN: (\S+)$/m.exec(minted.kickoff)?.[1] ?? '';
  const stored = JSON.parse(fs.readFileSync(path.join(dataDir, 'temp-tokens.json'), 'utf8')).tokens;
  assert.deepEqual(Object.keys(stored), [createHash('sha256').update(tempToken).digest('hex')], 'the mint result carries the live token itself');
  fs.writeFileSync(path.join(tmp, 'temp.log'), `temp=${tempToken}\n`);
  assert.equal(await text('aki__read_text_file', { path: path.join(tmp, 'temp.log') }), 'temp=[redacted]\n', 'read_text_file hides a live temp token');
  assert.equal(await text('aki__run_cmd', { command: 'cat temp.log', cwd: tmp, receipt }), 'temp=[redacted]\n', 'run_cmd hides it too');
} finally {
  await client.close();
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log('PASS: credential values are redacted from every tool result');

const repoFile = (rel) => fs.readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
for (const rel of ['public/guide/mcp-http.md', 'README.md']) {
  test(`${rel} reads back as written`, () => assert.equal(redactText(repoFile(rel)), repoFile(rel)));
}

const secretName = `DB_${'PASSWORD'}`;
for (const value of ['...', '…', '...`)', '"..."', "'<token>'", '<temporary token>', '<YOUR_TOKEN>.', '{self.token}', '{env_path}\\n', '{}', '%s\\n', '\\"<token>\\"', '\\"$OTHER\\"', 'true', 'false', 'null', '0', '12345', '"8080"', '{hex64}', '{0}', '{t:?}', '{n:02x}', '...\\nPORT=3000']) {
  test(`a value that is only a placeholder or a reference stays visible: ${value}`, () => assert.equal(redactText(`run ${secretName}=${value} now`), `run ${secretName}=${value} now`));
}
for (const value of ['....abc', '...,Abc123', '"... hunter2"', '<abc>def', '<a1b2c3d4>', 'abc...', '{a1b2c3d4}', '{token}abc', '1abc', 'true1', '123456']) {
  test(`a value that only contains a placeholder is hidden: ${value}`, () => assert.equal(redactText(`run ${secretName}=${value} now`), `run ${secretName}=[redacted] now`));
}
for (const value of ['" hunter2"', '\\"hunter2\\"']) {
  test(`a quoted value is hidden: ${value}`, () => assert.equal(redactText(`run ${secretName}=${value} now`), `run ${secretName}=[redacted] now`));
}
for (const code of [`"${secretName}=" in open(p, encoding="utf-8")`, `'${secretName}=' + token + '\\n'`, `["${secretName}=", token, "x"]`, `the \`${secretName}=\` line`, `grep '^${secretName}=' .env | cut -d'=' -f2`, `grep '^${secretName}='|cut -d'=' -f2`, `\`grep '^${secretName}='\` in a file's text`, `f.write("export ${secretName}=" + t + "\\n")`, `{"run":"grep \\"${secretName}=\\" a.txt \\"b\\""}`, `f.write("\\n${secretName}=" + t + "\\n")`]) {
  test(`a string that ends at the name stays visible: ${code}`, () => assert.equal(redactText(code), code));
}
test('a Bearer challenge names its parameters and stays visible', () => {
  const challenge = 'WWW-Authenticate: Bearer resource_metadata="https://host.example/.well-known/oauth-protected-resource"';
  assert.equal(redactText(challenge), challenge);
});
test('a quoted value after another one is hidden', () => assert.equal(redactText(`A="1" ${secretName}="+hunter2"`), `A="1" ${secretName}=[redacted]`));
test('a value glued to the string that ends at its name is hidden', () => assert.equal(redactText(`echo "${secretName}="hunter2""`), `echo "${secretName}=[redacted]"`));
for (const [shape, text, expected = text] of [['KEY_KEY_…=...', `${'KEY_'.repeat(25_000)}KEY=...`], ['a.a.a.…', 'a.'.repeat(50_000)], ['___…', `${'_'.repeat(100_000)}KEY=${'...'}`], ['unterminated "\\\\\\…', `KEY="${'\\'.repeat(100_000)}`], ['x://a:a:…', `x://${'a:'.repeat(50_000)}`], ['x://??…', `x://a:${'?'.repeat(100_000)}`], ['\\\\n\\\\n…', `${secretName}=x${'\\n'.repeat(50_000)}z`, `${secretName}=[${'redacted'}]`]]) {
  test(`100 KB of ${shape} is checked in under a second`, () => {
    const started = performance.now();
    assert.equal(redactText(text), expected);
    assert.ok(performance.now() - started < 1000, `took ${Math.round(performance.now() - started)} ms`);
  });
}
test('a Bearer token that only starts like a placeholder is hidden', () => assert.equal(redactText(`Bearer ${'YOUR_'}TOKEN_9f8e7d6c5b4a`), 'Bearer [redacted]'));

// A `\\n` below is the two characters a JSON string holds, not a line break.
const hidden = `[${'redacted'}]`;
const set = `${secretName}=`;
const chars = (length) => 'a1B2'.repeat(length).slice(0, length);
const telegram = `${'12345678'}:${chars(35)}`;
const password = 'pw'.repeat(4);
const shapes = [
  ['a name after an escaped newline', `"A=1\\n${set}hunter2"`, `"A=1\\n${set}${hidden}"`],
  ['a GitHub token after an escaped newline', `x\\nghp_${chars(36)}`, `x\\n${hidden}`],
  ['an OpenAI key after an escaped tab', `x\\tsk-${chars(24)}`, `x\\t${hidden}`],
  ['an AWS key id after an escaped newline', `x\\nAKIA${'A1'.repeat(8)}`, `x\\n${hidden}`],
  ['a Bearer token after an escaped return', `x\\rBearer ${chars(20)}`, `x\\rBearer ${hidden}`],
  ['a Telegram token after an escaped newline', `x\\n${telegram}`, `x\\n${hidden}`],
  ['a Telegram token after bot in a URL', `https://api.telegram.org/bot${telegram}/getMe`, `https://api.telegram.org/bot${hidden}/getMe`],
  ['a value that stops at an escaped newline', `"${set}abc\\nPORT=3000\\nHOST=local"`, `"${set}${hidden}\\nPORT=3000\\nHOST=local"`],
  ['a value that stops at an escaped quote', `{"run":"echo \\"${set}hunter2\\""}`, `{"run":"echo \\"${set}${hidden}\\""}`],
  ['an escape that keeps all its backslashes', `${set}abc\\\\\\tPORT=1`, `${set}${hidden}\\\\\\tPORT=1`],
  ...['Ab3\\t9xQ', 'Ab3\\t#9xQ', 'Ab3\\n\\n9xQ', '12\\tAb39xQ', 'true\\nAb39xQ'].map((value) => [`a value that holds a backslash and a letter: ${value}`, `${set}${value}`, `${set}${hidden}`]),
  ['a value in front of an empty line and a comment', `"${set}Ab39xQ\\n\\n# note"`, `"${set}${hidden}\\n\\n# note"`],
  ['a value that stops at an escaped return or single quote', `${set}abc\\r ${set}abc\\'`, `${set}${hidden}\\r ${set}${hidden}\\'`],
  ['a double-quoted value that holds an escaped quote', `${set}"ab\\"hunter2" z`, `${set}${hidden} z`],
  ...[`DB__${'PASSWORD'}`, `AIRFLOW__CORE__FERNET_${'KEY'}`, `_AUTH_${'TOKEN'}`].map((name) => [`the name ${name}`, `${name}=hunter2`, `${name}=${hidden}`]),
  ['a URL password with an empty user', `redis://:${password}@db.local`, `redis://:${hidden}@db.local`],
  ...['#', '?', '"', "'", '`'].map((mark) => [`a URL password that holds ${mark}`, `postgres://u:Ab3${mark}9xQ@db.local/app`, `postgres://u:${hidden}@db.local/app`]),
  ...["o'brien", 'app#ro', 'app?ro'].map((user) => [`the URL password of the user ${user}`, `mysql://${user}:${password}@db.local/app`, `mysql://${user}:${hidden}@db.local/app`]),
  ['the URL password of a user name that holds an @', `smtp://me@x.example:${password}@smtp.x.example:587`, `smtp://me@x.example:${hidden}@smtp.x.example:587`],
  ...["2024'Ab39xQ", '12?k=Ab39xQ', '12345', 'Ab3@9"xQ', 'Ab3",9xQ'].map((value) => [`the URL password ${value}`, `postgres://u:${value}@db.local/app`, `postgres://u:${hidden}@db.local/app`]),
  ['a URL password in front of a query that holds an @', `redis://u:${password}@db.local?mail=a@b.example`, `redis://u:${hidden}@db.local?mail=a@b.example`],
  ['a URL password that holds an @', `postgres://u:${'ab'}@${password}@db.local/app`, `postgres://u:${hidden}@db.local/app`],
  ...[
    ['npm', `npm_${chars(36)}`], ['Stripe secret', `sk_live_${chars(24)}`], ['Stripe restricted', `rk_live_${chars(24)}`], ['GitLab', `glpat-${chars(20)}`],
    ['Hugging Face', `hf_${chars(34)}`], ['Stripe webhook', `whsec_${chars(32)}`], ['Tailscale auth', 'tskey-auth-' + 'kAb1CNTRL-' + chars(32)], ['Tailscale API', 'tskey-api-' + 'kAb1CNTRL-' + chars(32)],
  ].map(([owner, key]) => [`a ${owner} key`, `use ${key} now`, `use ${hidden} now`]),
];
for (const [what, text, expected] of shapes) {
  test(`hides ${what}`, () => assert.equal(redactText(text), expected));
}
for (const text of [
  `{"url":"http://localhost:${3000}","mail":"a@b.example"}`,
  `{\\"url\\":\\"http://localhost:${3000}\\",\\"mail\\":\\"a@b.example\\"}`,
  '{"url":"http://localhost","mail":"a@b.example"}',
  `<a href="http://localhost:${3000}">a@b.example</a>`,
  `http://localhost:${3000}?email=a@b.example`,
  `http://me@localhost:${3000}?email=a@b.example`,
  `smtp://relay@mail.example:${25}?from=ops@x.example`,
  `redis://default@10.0.0.1:${6379},default@10.0.0.2:${6379}`,
  `f"${set}{token}\\nthen a line of text"`,
  ...['$DB_PW', '<password>', '{password}', '...'].map((value) => `redis://user:${value}@db.local`),
  'npm_config_registry hf_hub_download sk_live_example glpat-token-guide whsec_your_secret tskey-auth-key-rotation-guide.md',
]) {
  test(`leaves as it is: ${text}`, () => assert.equal(redactText(text), text));
}
