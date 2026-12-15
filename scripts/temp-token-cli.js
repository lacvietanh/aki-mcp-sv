#!/usr/bin/env node
// `akimcp temp-token <list|mint|rename|extend|revoke>`: local CLI client for the running gateway's loopback panel API.
import { runTempTokenOp } from './temp-token-proxy.js';

const HELP_TEXT = `Usage:
  akimcp temp-token list [--json]
  akimcp temp-token mint [<name> | --name <name>] [--no-self-revoke] [--json | --token-only]
  akimcp temp-token rename (<name|id> | --name <name> | --id <id>) (<new-name> | --clear) [--json]
  akimcp temp-token extend (<name|id> | --name <name> | --id <id>) [--minutes <n>] [--json]
  akimcp temp-token revoke (<name|id> | --name <name> | --id <id> | --all) [--json]

Options:
  --name <name>     Temporary token name (optional on mint, or target selector on rename/extend/revoke)
  --id <id>         Temporary token id or >=8-char hex prefix (for rename/extend/revoke)
  --clear           Clear the temporary token name on rename
  --minutes <n>     Minutes to add on extend (default 30; the token may not end later than 7 days from now)
  --no-self-revoke  Disable self-revoke (DELETE /mcp and revoke_self) for a shared token
  --all             Revoke all active temporary tokens
  --token-only      Print only the raw 64-hex bearer token on mint
  --json            Print single-line JSON response
  --dev             Target the development-mode instance (~/.aki/mcpsv-dev)
  -h, --help        Show this help`;

function parseArgs(argv) {
  const args = argv.filter((a) => a !== '--dev');
  const subIdx = args.indexOf('temp-token');
  const rest = subIdx >= 0 ? args.slice(subIdx + 1) : args;
  let json = false;
  let tokenOnly = false;
  let all = false;
  let clear = false;
  let noSelfRevoke = false;
  let minutes;
  let name;
  let id;
  let help = false;
  const positionals = [];

  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    if (arg === '-h' || arg === '--help') {
      help = true;
    } else if (arg === '--json') {
      json = true;
    } else if (arg === '--token-only') {
      tokenOnly = true;
    } else if (arg === '--all') {
      all = true;
    } else if (arg === '--clear') {
      clear = true;
    } else if (arg === '--no-self-revoke') {
      noSelfRevoke = true;
    } else if (arg === '--minutes' || arg.startsWith('--minutes=')) {
      const raw = arg === '--minutes' ? rest[++i] : arg.slice('--minutes='.length);
      if (raw === undefined) throw new Error('--minutes requires a value');
      if (!/^[1-9]\d*$/.test(raw)) throw new Error('--minutes must be a positive whole number');
      minutes = Number(raw);
    } else if (arg === '--name') {
      if (i + 1 >= rest.length) throw new Error('--name requires a value');
      name = rest[++i];
    } else if (arg.startsWith('--name=')) {
      name = arg.slice('--name='.length);
    } else if (arg === '--id') {
      if (i + 1 >= rest.length) throw new Error('--id requires a value');
      id = rest[++i];
    } else if (arg.startsWith('--id=')) {
      id = arg.slice('--id='.length);
    } else if (arg.startsWith('-')) {
      throw new Error(`unknown option "${arg}"`);
    } else {
      positionals.push(arg);
    }
  }
  return { help, json, tokenOnly, all, clear, noSelfRevoke, minutes, name, id, positionals };
}

async function main() {
  const { help, json, tokenOnly, all, clear, noSelfRevoke, minutes, name, id, positionals } = parseArgs(process.argv.slice(2));
  const [action, posTarget, extraPos, tooMany] = positionals;
  if (help || !action) {
    console.log(HELP_TEXT);
    process.exit(0);
  }
  if (tooMany !== undefined) {
    throw new Error(`unexpected argument "${tooMany}"`);
  }
  if (action !== 'rename' && extraPos !== undefined) {
    throw new Error(`unexpected argument "${extraPos}"`);
  }
  if (action !== 'rename' && clear) {
    throw new Error(`\`akimcp temp-token ${action}\` does not take --clear`);
  }
  if (action !== 'mint' && noSelfRevoke) {
    throw new Error(`\`akimcp temp-token ${action}\` does not take --no-self-revoke`);
  }
  if (action !== 'extend' && minutes !== undefined) {
    throw new Error(`\`akimcp temp-token ${action}\` does not take --minutes`);
  }

  if (action === 'list') {
    if (posTarget !== undefined || name !== undefined || id !== undefined || all || tokenOnly) {
      throw new Error('`akimcp temp-token list` takes only [--json]');
    }
    const data = await runTempTokenOp({ op: 'list', mode: 'proxy' });
    if (json) {
      console.log(JSON.stringify(data));
      return;
    }
    if (!data.tokens.length) {
      console.log('No active temporary tokens.');
      return;
    }
    for (const t of data.tokens) {
      const used = t.lastSeen
        ? `last used ${new Date(t.lastSeen).toISOString()} (${[t.lastAddress, t.lastAgent].filter(Boolean).join(' · ')})`
        : 'not used yet';
      const flags = t.noSelfRevoke ? '  [shared]' : '';
      console.log(`${t.id.slice(0, 12)}  ${(t.name ?? '—').padEnd(20)}${flags}  expires ${new Date(t.expires).toISOString()}  ${used}`);
    }
    return;
  }

  if (action === 'mint') {
    if (id !== undefined || all) throw new Error('`akimcp temp-token mint` does not take --id or --all');
    if (name !== undefined && posTarget !== undefined) {
      throw new Error('specify token name either via --name or positional argument, not both');
    }
    const chosenName = name ?? posTarget;
    const data = await runTempTokenOp({
      op: 'mint',
      ...(chosenName !== undefined ? { name: chosenName } : {}),
      ...(noSelfRevoke ? { noSelfRevoke: true } : {}),
      mode: 'proxy',
    });
    if (json) console.log(JSON.stringify(data));
    else if (tokenOnly) console.log(data.token);
    else console.log(data.kickoff);
    return;
  }

  if (action === 'rename') {
    if (all || tokenOnly) throw new Error('`akimcp temp-token rename` does not take --all or --token-only');
    let target;
    let newName;
    if (name !== undefined || id !== undefined) {
      if (extraPos !== undefined) throw new Error(`unexpected argument "${extraPos}"`);
      if (clear && posTarget !== undefined) throw new Error('specify either a new name or --clear, not both');
      if (!clear && posTarget === undefined) throw new Error('specify a new name or --clear');
      newName = clear ? null : posTarget;
    } else {
      if (posTarget === undefined) throw new Error('specify a token name or id to rename');
      if (clear && extraPos !== undefined) throw new Error('specify either a new name or --clear, not both');
      if (!clear && extraPos === undefined) throw new Error('specify a new name or --clear');
      target = posTarget;
      newName = clear ? null : extraPos;
    }
    const data = await runTempTokenOp({ op: 'rename', name, id, target, newName, mode: 'proxy' });
    if (json) console.log(JSON.stringify(data));
    else console.log(`${data.message}: ${data.id.slice(0, 12)}${data.name ? ` (${data.name})` : ''}`);
    return;
  }

  if (action === 'extend') {
    if (all || tokenOnly) throw new Error('`akimcp temp-token extend` does not take --all or --token-only');
    if (posTarget !== undefined && (name !== undefined || id !== undefined)) {
      throw new Error('specify either a positional target or --name/--id, not both');
    }
    if (posTarget === undefined && name === undefined && id === undefined) {
      throw new Error('specify a token name or id to extend');
    }
    const data = await runTempTokenOp({ op: 'extend', name, id, target: posTarget, minutes, mode: 'proxy' });
    if (json) console.log(JSON.stringify(data));
    else console.log(`${data.message}: ${data.id.slice(0, 12)}${data.name ? ` (${data.name})` : ''} -> ${new Date(data.expires).toISOString()}`);
    return;
  }

  if (action === 'revoke') {
    if (tokenOnly) throw new Error('`akimcp temp-token revoke` does not take --token-only');
    if (posTarget !== undefined && (name !== undefined || id !== undefined)) {
      throw new Error('specify either a positional target or --name/--id, not both');
    }
    const data = await runTempTokenOp({ op: 'revoke', name, id, target: posTarget, all, mode: 'proxy' });
    if (json) console.log(JSON.stringify(data));
    else console.log(data.message);
    return;
  }

  throw new Error(`unknown temp-token subcommand "${action}" (expected: list, mint, rename, extend, revoke)`);
}

try {
  await main();
} catch (e) {
  console.error(`Error: ${e.message}`);
  process.exit(1);
}
