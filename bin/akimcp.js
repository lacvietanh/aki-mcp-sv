#!/usr/bin/env node
// `akimcp --stdio`: the tools over stdin/stdout for a client that spawns the package (MCP Registry `server.json`, AGY); no gateway, no tunnel, no token. Anything else starts the gateway.

// Without `node:sqlite` the imports below end in a stack trace that names no fix. An old Node must be able to read this file to reach the sentence: no static `import`, `?.` or top-level `await`.
if (!process.getBuiltinModule || !process.getBuiltinModule('node:module').isBuiltin('node:sqlite')) {
  console.error(`Node.js ${process.version} is too old for akimcp. Install the LTS version from https://nodejs.org, then run the same command again.`);
  process.exit(1);
}

const cmd = process.argv.slice(2).find((a) => !a.startsWith('-'));
if (process.argv.includes('--stdio')) import('../scripts/stdio.js');
else if (cmd === 'temp-token') import('../scripts/temp-token-cli.js');
else import('../scripts/start.js');
