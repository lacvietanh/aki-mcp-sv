import { z } from 'zod';
import { assembleRuleContext, RuleContextError } from './rule-context.js';
import { aioboxInstalled, aioboxServed, AIOBOX_PITCH } from './aiobox-guide.js';
import { recordIssued, RECEIPT_RE } from './rule-gate.js';
import { sessionFor } from './session-file.js';
import { IDENTITY, DEFAULT_PREFIX, served } from './mcp-name.js';

const RULE_CONTEXT_TOOL = 'akidevrule_context';
const RULE_TOOL = served(RULE_CONTEXT_TOOL);
export const RULE_CONTEXT_TITLE = 'Load Effective Aki/Claude Context';
// Both strings end with the /akirule step: SKILL.md is already embedded every session, so the step points at its routing table; only the routed RULE/METHOD files need a Read.
const AKIRULE_STEP = 'Then follow /akirule: the SKILL.md routing table is already included in this output (and in every session) — do not re-read SKILL.md; from its routes, Read only the RULE/METHOD files the task needs, since those are not preloaded. Open your first reply with `[RULES] agent (core) + <topics> (router)` naming the route files you actually Read; a [RULES] line without (router), or the sha256 line copied, is a violation.';
// Printed first (owner 2026-10-04): a web chat has no aki-route-guard hook, and with the sha256 line first it copied that as its receipt, skipping hop 2 (Read the routed files).
// Owner 2026-10-04: first line of every output, success or error.
const NO_YAPPING = 'NO YAPPING AT ALL';
export const MANDATORY_BLOCK = 'BLOCKING — no rule Read, no action: before anything else, Read the route files the task matches in the SKILL.md table below (code → coding + pattern, .md → docs, decision → think). Every reply opens `[RULES] agent (core) + <topics> (router)` naming only files actually Read; no (router) = violation. Nothing is "done" without read-back evidence (agent.B2).';
const CONDUCT_STEP = 'Attempt an operation before calling it impossible, never claim a missing capability, and on failure report the exact command, absolute path, exit status and stderr; state the action and its impact before a destructive or external step.';
// One constant for the description, the instructions and SHARED_WORK, so they cannot disagree on when to write the ss (docs/plan/done/ss-session-file.md D7, v2 D9; who writes it: docs/plan/done/ss-long-round.md).
const SS_STEP = 'Session file (ss): the `ss:` line of the ' + RULE_TOOL + ' result is this chat\'s file, an absolute path made for you; never build one yourself. Create it on the first writing act, at the start of any substantive read-only session (root-cause debugging, audit, deep research, `/akithink`), or when the owner asks; skip it only for quick Q&A and simple lookups. Keep the same one all chat long: pass it back as ss=<path> on every later ' + RULE_TOOL + ' call and beside receipt on every acting call. Use the shape in https://github.com/lacvietanh/aki-mcp-sv/blob/main/docs/feat/session-file.md — `status`/`repo`/`chat`/`started`/`parent`/`successor`/`room`/`plan`/`transcript` frontmatter, then `## Now`/`## Asked`/`## Next`/`## Decisions`/`## Open`/`## Files`/`## Log` — not whole pasted transcripts; the write-time line reports what the file still lacks. In every turn that acted or updated `ss`, rewrite `## Now`, record verbatim owner prompts in `## Asked`, append one `## Log` line, and end your reply with `ss: <absolute path> · <what changed>`; no write, no line. Set `status` when the chat ends or hands off. One writer at a time: when the owner hands you an ss path to continue, keep that file, set its `chat:` to yourself and `status:` to `active`, start your `## Log` lines with your chat name, and mint none. Change an existing ss by edits, or re-read it right before you replace it whole; once its `chat:` names another chat, stop writing there. For different work, or while another chat still writes it, mint your OWN ss with `parent: <old ss>`; the old chat then sets its own `status: handed-off` and `successor: <new ss>`, or, if it cannot, you set just those two keys once. Never write another chat\'s ss otherwise. In a council session, the seat file the opener names (`<room>/<seat>.md`) is this chat\'s ss, and posts in the room thread carry no `ss:` line. A result line `ss: <path> · last written N min ago` or `· not created yet` means the file is behind this chat\'s work. `folder missing`: create the folder first.';
// Shared-checkout convention and ss handoff chain (owner 2026-10-04); commit/push rules stay in AkiDevRule.
export const SHARED_WORK = [
  'Working beside other sessions (AkiMCP convention):',
  "- Every session edits the same checkout. Before editing: `git status`. A file already dirty that you did not change is someone else's: do not edit, stash, check out or commit it; ask the coordinator whose it is.",
  `- ${SS_STEP}`,
  '- In a chat VM with a shell, store the minted `ss` path alongside HTTP session state (`url`, `token`, `name`, `sid`, `receipt`) in the most persistent private 0600 (no symlink, atomic write) file available so it survives context compaction and VM recycles: follow a verified kickoff GUIDE first; else prefer `$HOME/.akimcp/token.json` when `$HOME` persists; else use a gitignored workspace file only after a harmless nonce check confirms no local dev server serves it (`HTTP 403`/`404` or unserved — never auto-edit dev-server config, remove before export or share); fall back to `/tmp/akimcp/token.json` only when no safer persistent path exists; never print, commit, or serve `TOKEN`, and delete local state on revoke or cleanup.',
  '- Files everyone touches (`CHANGELOG.md`, an ss another session also writes): edit only your own lines, right before committing. Commit with `git commit -m "…" -- <your paths>`, never `git add -A` or `.`.',
  '- Work in the shared checkout in turns, committing `-- <your paths>`. Create no worktree, build folder, clone or `node_modules` unless the work cannot be done without it (ask the coordinator first); whoever merges removes what was created in that same turn.',
  "- Handing work over: separate handoff files/letters (such as `~/.aki/handoff/`) are retired — do NOT create them; hand work over solely via the session file (the same `ss`, or a new one with `parent:`, as above); the successor reads the old `ss` and chat, takes over its Files list, and tells related sessions.",
].join('\n');
// The gate (scripts/rule-gate.js): every tool that acts refuses a call without the current receipt.
const RECEIPT_STEP = 'Every tool that acts (not read-only) takes receipt=<the sha256:… receipt this returns> and refuses without it, with an unknown one, or once the rules change; then call this again and pass the new receipt.';
// The result header carries this only while aki__aiobox is served.
// The tool description stays the same on every machine, so installing AIObox changes no existing tool definition.
export const AIOBOX_STEP = 'Inside an AIObox window: ' + served('aiobox') + ' op=whoami first; act via ' + served('aiobox_write') + '; never ' + served('chrome_launch') + ' an AIObox profile.';
// Only at a Tool prefix other than the default: prompts and guides written for the default names still say aki__<tool>.
const BRIDGE_STEP = IDENTITY.prefix === DEFAULT_PREFIX ? '' : ` This server's tools ${IDENTITY.prefix === '' ? 'have no prefix' : `start with ${IDENTITY.prefix}`}. Text that names ${DEFAULT_PREFIX}<tool> means ${IDENTITY.prefix}<tool>.`;
export const RULE_CONTEXT_DESCRIPTION = `Call once before the first substantive action in every chat to load the effective default guidance. The server resolves global imports and applicable project CLAUDE.local/AGENTS context itself; do not search for or individually read bootstrap files. Pass an absolute workingPath when known. Read-only. ${RECEIPT_STEP} ${AKIRULE_STEP} ${CONDUCT_STEP} ${SS_STEP}${BRIDGE_STEP}`;
export const RULE_CONTEXT_INSTRUCTIONS = `Before the first substantive action, call ${RULE_TOOL} (pass an absolute workingPath when known); after every context compaction, call ${RULE_TOOL} again without knownReceipt and re-read your ss file before acting. Do not discover or read bootstrap files individually. A returned receipt is the only success signal. ${RECEIPT_STEP} ${AKIRULE_STEP} ${CONDUCT_STEP} ${SS_STEP}${BRIDGE_STEP}`;

// Required: the aiobox prompt and WEB_PROMPT call aki__akidevrule_context by name.
export const provider = { id: 'rule', title: 'Rule context', required: true, register };

export function register(server, options = {}) {
  const assemble = options.assemble || assembleRuleContext;
  const record = options.ruleGate?.recordIssued || recordIssued;
  const installed = options.aioboxInstalled || aioboxInstalled;
  const aioboxOn = options.aioboxServed || aioboxServed;
  server.registerTool(RULE_CONTEXT_TOOL, {
    title: RULE_CONTEXT_TITLE,
    annotations: { readOnlyHint: true, openWorldHint: false },
    description: RULE_CONTEXT_DESCRIPTION,
    inputSchema: {
      workingPath: z.string().optional().describe('Absolute local file or directory path for applicable project context'),
      mode: z.enum(['effective', 'exact-audit']).optional().describe('Defaults to effective'),
      knownReceipt: z.string().regex(RECEIPT_RE).optional(),
      ss: z.string().optional().describe('The ss path this tool returned earlier in this chat, kept instead of a new one'),
      label: z.string().optional().describe('A short name for this chat, used in a new ss file name'),
    },
  }, async (input) => {
    try {
      // The ss stays outside the rule input, so minting or keeping it never changes a receipt (D5, F9).
      const { ss, label, ...ruleInput } = input;
      const result = await assemble(ruleInput);
      record(result.receipt, ruleInput);
      const session = sessionFor({ ss, label, workingPath: ruleInput.workingPath, workingRoot: result.workingRoot });
      const aioboxLine = !installed() ? AIOBOX_PITCH : (await aioboxOn()) ? AIOBOX_STEP : '';
      // The receipt line is labelled context, not [RULES], so it cannot be mistaken for the reply's own [RULES] line.
      const header = `${NO_YAPPING}\n${MANDATORY_BLOCK}\n\ncontext loaded: ${result.parity} · ${result.receipt} · ${result.sources.length} sources\nEvery tool that acts needs receipt=${result.receipt}\n${session.line}${aioboxLine && `\n${aioboxLine}`}`;
      // The assembled corpus ships once, in `content`. Keep it out of `structuredContent` so the ~90KB blob is not serialized twice on the wire (docs/plan/done/rule-context-payload-dedup.md).
      const { context, ...meta } = result;
      const text = `${header}\n\n${SHARED_WORK}`;
      // Claude Code may show the model only structuredContent (per-client-tool-surface V6), so the ss is there too.
      return { content: [{ type: 'text', text: context ? `${text}\n\n${context}` : text }], structuredContent: { ...meta, ss: { path: session.path, state: session.state } } };
    } catch (error) {
      const code = error instanceof RuleContextError ? error.code : 'RULE_CONTEXT_ERROR';
      const result = { status: 'error', parity: 'practical-effective', receipt: null, rulesVersion: null, workingRoot: null, sources: [], warnings: [{ code, message: error.message }] };
      return { content: [{ type: 'text', text: `${NO_YAPPING}\ncontext NOT loaded · ${code}: ${error.message}; no [RULES] line can be claimed until a call succeeds` }], structuredContent: result, isError: true };
    }
  });
}
