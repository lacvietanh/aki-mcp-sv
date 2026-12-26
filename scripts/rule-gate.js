// Every tool that acts refuses a call without the receipt of the rules in force (docs/plan/done/rule-receipt-gate.md); a receipt proves issuance, not presence in context, so the refusal text tells the AI to reload without knownReceipt.
// A gated call that touches a project whose rule files, or writes a file whose type's rules (the AkiDevRule route map), the receipt does not cover is not run: the result carries those rules and a new receipt (D23 in docs/plan/done/akimcp-tool-refactor.md, Stage A in docs/plan/done/rule-presence-check.md). Read tools always run and append one line naming the project rule files.
// A receipt counts only when this server issued it (aki__akidevrule_context records it here, in memory) and the same call made now still returns it: a changed rule file changes the receipt, so the old one is refused.
// Beside receipt every acting tool takes the chat's optional `ss`; a call that ran ends with one line when that file is missing or behind (D10 in docs/plan/done/ss-session-file.md). The server stores nothing per chat: it reads one mtime.
import { z } from 'zod';
import { served } from './mcp-name.js';
import { assembleRuleContext } from './rule-context.js';
import { pathsOf, filePathsOf, rulesFor, routeRulesFor, rulesBlock, rulesLine, contentSha } from './project-rules.js';
import { staleLine } from './session-file.js';
import { taskReminder } from './task-mcp.js';

const RECEIPT_ARG = 'receipt';
const SS_ARG = 'ss';
// No description: SS_STEP in the rule says what it is, and a description here would repeat on every acting tool.
const ssSchema = z.string().optional();
export const RECEIPT_RE = /^sha256:[a-f0-9]{64}$/;
// Room for many repos and file types at once before a chat is asked to reload (docs/plan/done/core-io-concurrency-hardening.md P5); each entry is a few short strings.
const MAX_ISSUED = 1000;
const receiptSchema = z.string().optional().describe(`required: sha256:… receipt from ${served('akidevrule_context')}`);

const SHOWN_MS = 10_000;
const DEFAULT_RECHECK_MS = 90 * 60_000;
const AGAIN = `call ${served('akidevrule_context')} (without knownReceipt if the rules are no longer in your context), then call this tool again with receipt=<the sha256:… it returns> (a schema of this tool without receipt is stale: reconnect AkiMCP first)`;

function defaultRecheckMs() {
  const raw = process.env.AKIMCP_RULE_RECHECK_MS;
  if (raw === undefined || raw.trim() === '') return DEFAULT_RECHECK_MS;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : DEFAULT_RECHECK_MS;
}

// A tool is gated unless it declares it cannot write (readOnlyHint true, the same flag clients use to skip confirmation).
export const isGated = (config) => config?.annotations?.readOnlyHint !== true;

// The tool's input schema with receipt and ss added: a raw shape, a zod object, or none at all.
export function withReceipt(inputSchema) {
  const added = { [RECEIPT_ARG]: receiptSchema, [SS_ARG]: ssSchema };
  if (inputSchema === undefined) return added;
  const own = typeof inputSchema?.extend === 'function' ? inputSchema.shape : inputSchema;
  for (const name of Object.keys(added)) if (own?.[name]) throw new Error(`a gated tool already has an input named ${name}`);
  return typeof inputSchema?.extend === 'function' ? inputSchema.extend(added) : { ...inputSchema, ...added };
}

// A ran call that names its chat's ss gets the stale line when the file is missing or behind; a fresh file, a refused call or a rule push gets nothing.
function withSsLine(result, ss) {
  if (ss === undefined || ss === '' || !Array.isArray(result?.content)) return result;
  const line = staleLine(ss);
  return line ? { ...result, content: [...result.content, { type: 'text', text: line }] } : result;
}

// A ran call also ends with the one line naming background tasks that reached a reminder; a call this gate turns away or a rule push never spends it.
function withTaskReminder(result, ss, now) {
  const line = Array.isArray(result?.content) ? taskReminder(ss, now) : null;
  return line ? { ...result, content: [...result.content, { type: 'text', text: line }] } : result;
}

// Isolated receipt/dedup gate instance; production uses the module default below, tests pass custom assemble/now/recheckMs via options.ruleGate.
export function createRuleGate({ assemble = assembleRuleContext, now = () => Date.now(), recheckMs } = {}) {
  const recheckInterval = typeof recheckMs === 'number' && Number.isFinite(recheckMs) && recheckMs >= 0 ? recheckMs : defaultRecheckMs();
  const issued = new Map(); // receipt → { mode, workingPath, extraFiles, checkedAt }, least recently issued or used first
  const evicted = new Set(); // receipts dropped from issued past MAX_ISSUED, oldest first: a call with one is told why
  // Calls made together with the same receipt into a project it does not cover: the first result carries the rule file, the others for SHOWN_MS only point at it.
  const shown = new Map(); // `${receipt}|${rule file sha256}` → ms its text went out in a result, oldest first

  // Called by aki__akidevrule_context with the receipt it returned and the input that produced it, so a check can make the same call again.
  function recordIssued(receipt, input = {}) {
    if (typeof receipt !== 'string' || !RECEIPT_RE.test(receipt)) return;
    const prev = issued.get(receipt);
    issued.delete(receipt);
    evicted.delete(receipt);
    const extraFiles = [...new Set(Array.isArray(input.extraFiles) ? input.extraFiles : [])].sort();
    issued.set(receipt, { mode: input.mode || 'effective', workingPath: input.workingPath ?? null, extraFiles, checkedAt: prev ? prev.checkedAt : now() });
    while (issued.size > MAX_ISSUED) {
      const oldest = issued.keys().next().value;
      issued.delete(oldest);
      evicted.add(oldest);
    }
    while (evicted.size > MAX_ISSUED) evicted.delete(evicted.values().next().value);
  }

  // { refused: { code, message } } or { entry, current } with the rules the receipt stands for now.
  async function verify(receipt) {
  if (receipt === undefined || receipt === '') return { refused: { code: 'RULE_RECEIPT_MISSING', message: `no rule receipt: ${AGAIN}` } };
  if (!RECEIPT_RE.test(receipt)) return { refused: { code: 'RULE_RECEIPT_INVALID', message: `receipt must be sha256:<64 hex>: ${AGAIN}` } };
  const entry = issued.get(receipt);
  if (!entry && evicted.has(receipt)) return { refused: { code: 'RULE_RECEIPT_EVICTED', message: `this AkiMCP keeps only the ${MAX_ISSUED} receipts issued or used most recently, and that one has dropped out: ${AGAIN}` } };
  if (!entry) return { refused: { code: 'RULE_RECEIPT_UNKNOWN', message: `this AkiMCP never issued that receipt, or restarted since: ${AGAIN}` } };
  let current;
  try {
    current = await assemble({ mode: entry.mode, workingPath: entry.workingPath, extraFiles: entry.extraFiles });
  } catch (error) {
    return { refused: { code: 'RULE_RECEIPT_UNCHECKED', message: `the rules could not be read to check the receipt (${error.message}): ${AGAIN}` } };
  }
  if (current?.receipt !== receipt) return { refused: { code: 'RULE_RECEIPT_STALE', message: `the rules changed since that receipt: ${AGAIN}` } };
  issued.delete(receipt);
  issued.set(receipt, entry);
  return { entry, current };
}

  // null = the receipt is current; otherwise { code, message } for the refusal.
  async function checkReceipt(receipt) {
    return (await verify(receipt)).refused || null;
  }

// Rule files this call touches not yet covered by the receipt: a new covering receipt plus the text to show, or null to just run. A same-bytes file as one covered counts as covered (S6).
async function uncovered(own, entry, current, extraRuleFiles) {
  const known = new Set((current.sources || []).map((s) => s.path));
  const knownSha = new Set((current.sources || []).map((s) => s.sha256).filter(Boolean));
  const missing = [];
  const shaOf = new Map();
  let extra = [];
  try { if (typeof extraRuleFiles === 'function') extra = await extraRuleFiles(own); } catch {}
  for (const f of [...await rulesFor(pathsOf(own)), ...await routeRulesFor(filePathsOf(own)), ...(Array.isArray(extra) ? extra : [])]) {
    if (typeof f !== 'string' || !f || known.has(f) || missing.includes(f)) continue;
    const sha = await contentSha(f);
    if (knownSha.has(sha)) continue;
    missing.push(f);
    if (sha) shaOf.set(f, sha);
  }
  if (!missing.length) return null;
  const extraFiles = [...new Set([...(entry.extraFiles || []), ...missing])].sort();
  let next;
  try { next = await assemble({ mode: entry.mode, workingPath: entry.workingPath, extraFiles }); } catch { return null; }
  const paths = (next?.sources || []).map((s) => s.path);
  if (!next?.receipt || !missing.every((f) => paths.includes(f))) return null; // could not load them (size limit, unreadable): run rather than loop
  recordIssued(next.receipt, { mode: entry.mode, workingPath: entry.workingPath, extraFiles });
  return { receipt: next.receipt, files: paths.filter((p) => !known.has(p)), shaOf };
}

// Splits files into ones no result showed with this receipt in the last SHOWN_MS (now marked shown) vs ones just shown; synchronous, so of simultaneous calls the first here wins.
function claimShown(receipt, files, shaOf) {
  const t = now();
  const fresh = [];
  const recent = [];
  for (const f of files) {
    const key = shaOf.has(f) ? `${receipt}|${shaOf.get(f)}` : null;
    if (key && t - (shown.get(key) ?? -Infinity) < SHOWN_MS) { recent.push(f); continue; }
    fresh.push(f);
    if (key) { shown.delete(key); shown.set(key, t); }
  }
  while (shown.size > MAX_ISSUED) shown.delete(shown.keys().next().value);
  return { fresh, recent };
}

  // Wraps a gated tool's handler: checks and strips receipt and ss, then calls the tool as it was registered (a tool registered without an input schema gets only `extra`).
  function gate(handler, hadSchema, extraRuleFiles) {
  return async (input, ...rest) => {
    const { [RECEIPT_ARG]: receipt, [SS_ARG]: ss, ...own } = input || {};
    const { refused, entry, current } = await verify(receipt);
    if (refused) return { content: [{ type: 'text', text: `${refused.code}: ${refused.message}` }], isError: true };
    const pending = hadSchema ? await uncovered(own, entry, current, extraRuleFiles) : null;
    if (pending) {
      const { fresh, recent } = claimShown(receipt, pending.files, pending.shaOf);
      const again = `Call again with receipt=${pending.receipt}.`;
      const elsewhere = recent.length ? `${recent.map((f) => `${f} (sha256 ${pending.shaOf.get(f).slice(0, 12)})`).join(', ')} went with another call a moment ago; if no result in this turn shows ${recent.length > 1 ? 'them' : 'it'}, read ${recent.length > 1 ? 'them' : 'it'} with ${served('read_text_file')} first. ` : '';
      if (!fresh.length) return { content: [{ type: 'text', text: `RULE_PUSH: Not run yet: the rules for this path, ${elsewhere}${again}` }] };
      return { content: [
        { type: 'text', text: `RULE_PUSH: Not run yet: rules for this path are below. ${elsewhere}${again}` },
        { type: 'text', text: await rulesBlock(fresh) },
      ] };
    }
    const t = now();
    if (recheckInterval > 0 && t - entry.checkedAt >= recheckInterval) {
      const elapsedMin = Math.round((t - entry.checkedAt) / 60_000);
      entry.checkedAt = t;
      const active = (current?.sources || []).map((s) => (s.sha256 ? `${s.path} (sha256 ${s.sha256.slice(0, 12)})` : s.path)).join(', ');
      return { content: [
        { type: 'text', text: `RULE_PUSH: Not run yet: rules re-anchor after long session (${elapsedMin} min since last check). Call again with receipt=${receipt}.` },
        { type: 'text', text: `Core reminder: scope strictly to the request, verify before claiming done, keep \`ss\` current, and open replies with \`[RULES]\` naming rules actually read.${active ? ` Active rule files (readable with ${served('read_text_file')}, or call ${served('akidevrule_context')} without knownReceipt): ${active}.` : ` Call ${served('akidevrule_context')} without knownReceipt to reload full rules.`}` },
      ] };
    }
    const result = await (hadSchema ? handler(handler.takesSs ? { ...own, ss } : own, ...rest) : handler(...rest));
    return withTaskReminder(withSsLine(result, ss), ss, now());
  };
}

  // Wraps a read tool's handler: it always runs; when it touched a project with rule files, one line naming them is appended (structuredContent stays as the tool made it).
  function withRules(handler, hadSchema) {
    return async (...args) => {
      const result = await handler(...args);
      if (!hadSchema || !Array.isArray(result?.content) || result.isError) return result;
      try {
        const line = await rulesLine(await rulesFor(pathsOf(args[0])));
        return line ? { ...result, content: [...result.content, { type: 'text', text: line }] } : result;
      } catch {
        return result; // a rule lookup never breaks a read
      }
    };
  }

  return { recordIssued, checkReceipt, gate, withRules };
}

const defaultGate = createRuleGate();
export const { recordIssued, checkReceipt, gate, withRules } = defaultGate;
