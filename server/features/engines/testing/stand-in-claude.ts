/**
 * A scripted stand-in for the `claude` binary (no vendor, no network beyond 127.0.0.1): it speaks headless
 * stream-JSON exactly as ./fixtures.ts records it, so the adapter and the verifier run with NO vendor key.
 *
 *  - `--version` prints a version.
 *  - Signed in = its config folder holds `.credentials.json` (what the real binary writes after `/login`), or it was
 *    given `ANTHROPIC_API_KEY`. Not signed in: a `result` error and exit 1, like the real one.
 *  - Each stdin message gets an answer. `EXITPLAN` asks to leave plan mode with a plan (`ExitPlanMode`) through the
 *    prompt tool. `PERMISSION` asks the `--permission-prompt-tool` over the `--mcp-config` server
 *    first; `LEAK` prints its credential (as a careless vendor might) and fails; anything else is echoed with the
 *    account it is signed in as. Each turn ends with a `result` carrying a cumulative `total_cost_usd`.
 *  - `PROBE {json}` (a sandbox's proof, ./probe.ts): tries to write each `write` path, connect to each `connect` port
 *    and fetch each `egress` URL through `HTTPS_PROXY` (direct without one), and answers `probe: {results}`.
 *  - With `--replay-user-messages` each stdin message is echoed where it is taken (`isReplay`), as the real one does
 *    (2.1.318, measured 2026-11-29). `STEPS <n> <ms>` runs n Bash steps; a message written while they run is taken at
 *    the next tool boundary (echoed there, its words answered in the same turn: `steps: n done | heard: …`), and one
 *    written during the last answer is a turn of its own after this one's result (init, echo, answer, result).
 *  - `BACKGROUND <ms>` starts a background agent (its task set, an answer, a result) that works <ms> beside the main
 *    agent, which takes the next message at once as a turn of its own; the agent then reports back (its notice, a turn,
 *    a result) and writes `agent-finished` in its config folder, unless the process died first. The SDK's `interrupt`
 *    control request is acknowledged and noted in `interrupts.jsonl`; an answer under way (`STEPS`) ends at its next
 *    step with an error result, the agent going on. A `set_permission_mode` control request (the SDK's
 *    `setPermissionMode()`) is acknowledged and its mode noted in `modes.jsonl`; the prompt tool's whole answer to
 *    `EXITPLAN` is noted in `plan-answers.jsonl` (its `updatedPermissions` included).
 *  - `SLOW <ms>` holds the turn that long and appends one line to `turns.jsonl` in its config folder (its pid, config
 *    folder, account, working folder, start and end times): what a proof of turns at the same time reads.
 *  - `TOOLS` lists the tools of the run's SECOND `--mcp-config` server (this app's own, ../tools-bridge.ts) and calls
 *    `list_machines` there, answering `tools: <names> | list_machines: <its answer>`.
 *  - It writes `seen.json` (the variable NAMES it got, its config folder and home, never a value) into its config
 *    folder, or the working folder on an API key, for the verifier to read; with the text it was given as
 *    `--append-system-prompt`, its `--allowedTools`, and the names of the second MCP server's tools when it lists them.
 *  - Like the real binary, it keeps each session's transcript in its config folder,
 *    `projects/<working folder, every non-alphanumeric a dash>/<session id>.jsonl` (a `user` line per message and an
 *    `assistant` line per answer), and `--resume <id>` continues that session (its id, its file). The main agent's
 *    stream `assistant` lines carry the uuid of the answer's transcript line, as the real one's do. With
 *    `--resume-session-at <uuid>` the conversation is kept through that entry only, and with `--fork-session` in a
 *    new session (a copy under a new id); an entry it does not hold is refused as 2.1.318 refuses it. `--version`
 *    prints `CLAUDE_STAND_IN_VERSION` when the wrapper sets it (an older binary), else 9.9.9.
 *  - Its cost, as the real one keeps it (2.1.318, measured 2026-11-30): each `result`'s `total_cost_usd` is the
 *    SESSION's running total, and the process appends a `cost-state` line (that total) to the transcript when it ends
 *    with its stdin closed or on SIGTERM, never when it is killed. `--resume` continues from the last `cost-state` of the
 *    session, so a resumed run's first result already carries the earlier turns. Each result also states what it counted
 *    since the previous one (`result_index`, `model_usage_since_last_result`), unless its config folder holds
 *    `no-since-last` (a CLI that does not say).
 *  - `REMEMBER <text>` calls `remember` on the second MCP server; `SESSIONS` calls `list_sessions`; `READ <id>` calls
 *    `read_session`: each answers `<tool>: <its answer>` (`error ` first when the tool refused).
 *  - A message that opens with this app's turn preamble (`<turn-context …>…</turn-context>`, ../../sessions/
 *    claude-turn.ts) has it taken off before the words are read, and appended to `preambles.jsonl` in its config folder
 *    (one JSON string per message, `""` when it had none), for a verifier to read what the turn carried.
 *  - `ATTACH` answers `attach: images=<n> types=<media types> dirs=<its --add-dir folders> files=<names in them>`:
 *    the image blocks of the message and the files it may read outside its working folder.
 *  - `CALL <tool> <json>` calls any tool of the second MCP server with those arguments: `<tool>: <its answer>`. Each
 *    image block of the answer is noted after it as ` [image <media type> <bytes>b]` (the picture the model would see).
 *  - `CREW <json>` starts a crew member with `start_subagent` (the json is its input), then waits for it with
 *    `wait_for_subagent`, in this one turn: `crew: <start's answer> | <wait's answer>`.
 *  - Parent by request (A5.64), as a model that was told the pointer (../../sessions/claude-parent.ts) acts on plain
 *    words: when its `--append-system-prompt` holds the pointer and the message asks for a named model to do the work
 *    ("have qwen 3.8 write …"), it starts that worker (`start_subagent` with `model`), waits, sends one correction
 *    (`message_subagent`), waits, and when the message says "escalate to <model>", hands the task to that model
 *    (`start_subagent` with `model` and `escalate`, a written reason; "escalate to the frontier tier" asks for that tier
 *    with no model; "the top tier" is Frontier, unsaid) and waits: `parent: <each answer> | …`. Without the pointer the same words are an ordinary message
 *    (echoed). When the message carries the app's line to load the procedure, it first loads it with `use_skill`
 *    (`use_skill: loaded <name>`).
 *  - `HISTORY` answers `history: <the person's earlier messages in this session, oldest first, ' / ' between> (as
 *    <account>)`: what a resumed (or carried) conversation remembers. With `refuse-resume` in its config folder, a
 *    `--resume` is refused as 2.1.330 refuses an organisation's conversation under another one (a failed result, exit 1).
 *  - Out of usage: when its config folder holds `usage-limit` (its text: the reset, epoch seconds), every message gets
 *    a rejected `rate_limit_event` and a failed result "Claude AI usage limit reached|<epoch>", as the real one does.
 *    With `usage-limit-new-session` there too, a resumed run answers from a NEW session id, as the real one did live
 *    (2026-12-13, Chat One: the limit's answer came from a conversation of its own).
 *  - `ultrareview [target] …` (../../sessions/ultrareview.ts) never reaches a cloud: it appends what it was started with
 *    to `ultrareviews.jsonl` in its config folder (its argv, working folder, pid, the variable NAMES and its config
 *    folder and home), writes progress to stderr and, by `ultrareview-plan.json` in that folder (`holdMs`, `exit`,
 *    `stdout`, `stderr`; default: 50 ms, exit 0, a bugs.json of two findings), prints its payload. Signed out it fails
 *    "not logged in" (exit 1); on SIGTERM it writes `ultrareview-stopped` there and exits 143.
 *  - Hooks, as the real one runs them: the HTTP hooks of its `--settings` (`PostToolUse` after each tool it runs, the
 *    Bash steps of `STEPS` and each `CALL`; `UserPromptSubmit` when it takes a message), each POSTed its input JSON
 *    with its headers (`$VAR` / `${VAR}` filled from the environment only for `allowedEnvVars`). Each answer's
 *    `hookSpecificOutput.additionalContext` is context, as the real one keeps it: appended to `contexts.jsonl` in its
 *    config folder (`{ event, tool, context }`), never written into the transcript as a `user` line. `CONTEXT` answers
 *    `contexts: <how many it has had this run>`.
 *  - Interactive (no `-p`, with `--resume <id>` or `--session-id <id>`: a session's terminal, ../../sessions/terminal):
 *    a banner, then each line typed is one turn, kept in the session's transcript as the real one keeps it and answered
 *    on the screen (`echo: <words> (as <account>)`), until `/exit`. `TOOLS` lists the tools of its `--mcp-config`
 *    server (`tools: <names>`). `seen.json` also names its arguments, working folder and `--session-id`.
 */
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { assistantText, assistantToolUse, initLine, resultLine, toolResult } from './fixtures.ts';
import { probe } from './probe.ts';

const args = process.argv.slice(2);
if (args.includes('--version')) {
  process.stdout.write(`${process.env['CLAUDE_STAND_IN_VERSION'] ?? '9.9.9'} (stand-in)\n`);
  process.exit(0);
}
// A review never reaches the turn machinery below (it waits here until it exits).
if (args[0] === 'ultrareview') await standInUltrareview(args.slice(1));
const flag = (name: string): string | null => {
  const at = args.indexOf(name);
  return at === -1 ? null : (args[at + 1] ?? null);
};
/** Every `--add-dir` folder it was given. */
function addDirs(): string[] {
  const dirs: string[] = [];
  args.forEach((arg, at) => {
    const next = args[at + 1];
    if (arg === '--add-dir' && next !== undefined) dirs.push(next);
  });
  return dirs;
}
const configDir = process.env['CLAUDE_CONFIG_DIR'] ?? null;
const apiKey = process.env['ANTHROPIC_API_KEY'] ?? null;
const credentialsFile = configDir === null ? null : join(configDir, '.credentials.json');
const credentials =
  credentialsFile !== null && existsSync(credentialsFile)
    ? (JSON.parse(readFileSync(credentialsFile, 'utf8')) as { readonly account: string; readonly token: string })
    : null;
writeFileSync(
  join(configDir ?? process.cwd(), 'seen.json'),
  JSON.stringify({
    variables: Object.keys(process.env).sort(),
    configDir,
    home: process.env['HOME'] ?? null,
    mode: flag('--permission-mode'),
    model: flag('--model'),
    effort: flag('--effort'),
    settings: flag('--settings'),
    pid: process.pid,
    promptTool: flag('--permission-prompt-tool'),
    signedInAs: credentials?.account ?? (apiKey === null ? null : 'api-key'),
    appendSystemPrompt: flag('--append-system-prompt'),
    allowedTools: flag('--allowedTools'),
    resume: flag('--resume'),
    sessionId: flag('--session-id'),
    addDirs: addDirs(),
    argv: args,
    cwd: process.cwd(),
  }),
);
/** The session's running cost (what each result's `total_cost_usd` says), and how much of it a result has stated. */
let cost = 0;
let stated = 0;
/** Each result stamped as the real one stamps it: its index, and what it counted since the previous result. */
let resultIndex = 0;
const statesSinceLast = configDir === null || !existsSync(join(configDir, 'no-since-last'));
const out = (line: object): boolean => {
  const stamped =
    statesSinceLast && (line as { readonly type?: unknown }).type === 'result'
      ? {
          ...line,
          result_index: resultIndex++,
          model_usage_since_last_result:
            cost === stated ? {} : { 'claude-stand-in': { inputTokens: 0, outputTokens: 0, costUSD: cost - stated } },
        }
      : line;
  if ((line as { readonly type?: unknown }).type === 'result') stated = cost;
  // The main agent's message carries the uuid of its transcript line, as the real one's does.
  const own =
    (line as { readonly type?: unknown }).type === 'assistant' &&
    typeof (line as { readonly parent_tool_use_id?: unknown }).parent_tool_use_id !== 'string';
  return process.stdout.write(`${JSON.stringify(own ? { ...stamped, uuid: nextAssistantUuid } : stamped)}\n`);
};
/** The uuid the turn's answer is kept under in the transcript (the main agent's stream lines carry it too). */
let nextAssistantUuid: string = randomUUID();
/** `--resume <id> --fork-session`: a new session, a copy of the old one's (kept through `--resume-session-at`). */
const forked = flag('--resume') !== null && args.includes('--fork-session');
/** Out of usage with `usage-limit-new-session`: the answer comes from a session of its own (see the header). */
const limitNewSession =
  configDir !== null &&
  existsSync(join(configDir, 'usage-limit')) &&
  existsSync(join(configDir, 'usage-limit-new-session'));
const session = forked || limitNewSession ? randomUUID() : (flag('--resume') ?? flag('--session-id') ?? randomUUID());
/** A terminal's `claude` (no `-p`), resumed on or starting a named session. */
const interactiveRun = !args.includes('-p') && (flag('--resume') !== null || flag('--session-id') !== null);
/** The session's transcript, where the real binary keeps it. */
const transcript =
  configDir === null
    ? null
    : join(configDir, 'projects', process.cwd().replace(/[^a-zA-Z0-9]/g, '-'), `${session}.jsonl`);
// `--resume-session-at <uuid>`: the conversation is kept through that chain entry only (in a fork's copy, or in the
// session itself), its cost continuing from the old transcript's last `cost-state`. An entry it does not hold is
// refused, as the real one refuses it (2.1.318: "No message found with message.uuid of: …").
const resumeAt = flag('--resume-session-at');
const resumed = flag('--resume');
if (transcript !== null && resumed !== null && (forked || resumeAt !== null)) {
  const from = join(transcript, '..', `${resumed}.jsonl`);
  const lines = existsSync(from)
    ? readFileSync(from, 'utf8')
        .split('\n')
        .filter((line) => line.trim() !== '')
    : [];
  const through =
    resumeAt === null
      ? lines.length - 1
      : lines.findIndex((line) => (JSON.parse(line) as { readonly uuid?: unknown }).uuid === resumeAt);
  if (through < 0) {
    out({
      type: 'result',
      subtype: 'error_during_execution',
      is_error: true,
      result: `No message found with message.uuid of: ${resumeAt ?? ''}`,
      session_id: session,
    });
    process.exit(1);
  }
  const lastCost = lines.findLast((line) => line.includes('"cost-state"'));
  const kept = [
    ...lines.slice(0, through + 1).filter((line) => !line.includes('"cost-state"')),
    ...(lastCost === undefined ? [] : [lastCost]),
  ];
  mkdirSync(join(transcript, '..'), { recursive: true });
  writeFileSync(
    transcript,
    kept
      .map((line) => `${JSON.stringify({ ...(JSON.parse(line) as Record<string, unknown>), sessionId: session })}\n`)
      .join(''),
  );
}
// `--resume`: the session's cost continues from its transcript's last `cost-state`, as the real one restores it.
if (flag('--resume') !== null && transcript !== null && existsSync(transcript)) {
  for (const line of readFileSync(transcript, 'utf8').split('\n')) {
    if (!line.includes('"cost-state"')) continue;
    const state = JSON.parse(line) as { readonly sessionId?: unknown; readonly totalCostUSD?: unknown };
    if (state.sessionId === session && typeof state.totalCostUSD === 'number') cost = state.totalCostUSD;
  }
  stated = cost;
}
/** At a graceful end (stdin closed, SIGTERM): the session's total, as a `cost-state` line in its transcript. */
const saveCost = (): void => {
  if (transcript === null || !existsSync(transcript)) return;
  const figures = {
    totalAPIDuration: 0,
    totalAPIDurationWithoutRetries: 0,
    totalToolDuration: 0,
    totalLinesAdded: 0,
    totalLinesRemoved: 0,
    totalDuration: 0,
    startTime: Date.now(),
  };
  const usage = { inputTokens: 0, outputTokens: 0, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 };
  appendFileSync(
    transcript,
    `${JSON.stringify({
      type: 'cost-state',
      sessionId: session,
      totalCostUSD: cost,
      ...figures,
      modelUsage: { 'claude-stand-in': { ...usage, webSearchRequests: 0, costUSD: cost } },
      hasUnknownModelCost: false,
    })}\n`,
  );
};
/** The chain goes on from the transcript's last entry on a resume. */
let parentUuid: string | null =
  flag('--resume') !== null && transcript !== null && existsSync(transcript)
    ? (readFileSync(transcript, 'utf8')
        .split('\n')
        .filter((line) => line.trim() !== '')
        .map((line) => (JSON.parse(line) as { readonly uuid?: unknown }).uuid)
        .findLast((uuid): uuid is string => typeof uuid === 'string') ?? null)
    : null;
const record = (type: 'user' | 'assistant', content: unknown): void => {
  if (transcript === null) return;
  mkdirSync(join(transcript, '..'), { recursive: true });
  const uuid = type === 'assistant' ? nextAssistantUuid : randomUUID();
  if (type === 'assistant') nextAssistantUuid = randomUUID();
  const message =
    type === 'user' ? { role: 'user', content } : { role: 'assistant', model: 'claude-stand-in', content };
  appendFileSync(
    transcript,
    `${JSON.stringify({ parentUuid, isSidechain: false, cwd: process.cwd(), sessionId: session, type, message, uuid, timestamp: new Date().toISOString() })}\n`,
  );
  parentUuid = uuid;
};
const limitFile = configDir === null ? null : join(configDir, 'usage-limit');
/** The person's earlier messages in this session's transcript (this one, the newest, left out). */
function historyOf(): string[] {
  if (transcript === null || !existsSync(transcript)) return [];
  const said = readFileSync(transcript, 'utf8')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line) as { readonly type?: string; readonly message?: { readonly content?: unknown } })
    .filter((line) => line.type === 'user' && typeof line.message?.content === 'string')
    .map((line) => String(line.message?.content));
  return said.slice(0, -1);
}
// An organisation's conversation that Claude Code resumes only under that organisation (2.1.330's refusal): with
// `refuse-resume` in its config folder, `--resume` is refused like that before anything runs.
if (configDir !== null && flag('--resume') !== null && existsSync(join(configDir, 'refuse-resume'))) {
  out({
    type: 'result',
    subtype: 'error_during_execution',
    is_error: true,
    result:
      'This conversation ran under organization 00000000-0000-4000-8000-000000000000. This session does not run under that organization. Claude Code resumes the conversation only under that organization.',
    session_id: session,
  });
  process.exit(1);
}
if (credentials === null && apiKey === null) {
  out({
    type: 'result',
    subtype: 'error_during_execution',
    is_error: true,
    result: 'Invalid API key · Please run /login',
    session_id: session,
  });
  process.exit(1);
}
if (!interactiveRun) out(initLine(session, flag('--model') ?? 'claude-stand-in'));

interface McpServer {
  readonly url: string;
  readonly headers: Record<string, string>;
}
const mcpFile = flag('--mcp-config');
const servers: readonly McpServer[] =
  mcpFile === null
    ? []
    : Object.values(
        (JSON.parse(readFileSync(mcpFile, 'utf8')) as { mcpServers: Record<string, McpServer> }).mcpServers,
      );
const gate: McpServer | null = servers[0] ?? null;

interface HttpHook {
  readonly type: string;
  readonly url?: string;
  readonly headers?: Record<string, string>;
  readonly allowedEnvVars?: readonly string[];
}
interface HookEntry {
  readonly matcher?: string;
  readonly hooks?: readonly HttpHook[];
}
/** Its `--settings`: inline JSON or a file, as the real one takes them. */
const settings = ((): { readonly hooks?: Record<string, readonly HookEntry[]> } => {
  const given = flag('--settings');
  if (given === null) return {};
  return JSON.parse(given.trim().startsWith('{') ? given : readFileSync(given, 'utf8')) as {
    readonly hooks?: Record<string, readonly HookEntry[]>;
  };
})();
let contextsHeard = 0;
/** Runs the HTTP hooks of `event` (matching `tool`), recording each `additionalContext` (see the header). */
async function runHooks(event: string, input: Readonly<Record<string, unknown>>, tool: string | null): Promise<void> {
  for (const entry of settings.hooks?.[event] ?? []) {
    const matcher = entry.matcher ?? '';
    if (tool !== null && matcher !== '' && matcher !== '*' && !new RegExp(`^(?:${matcher})$`).test(tool)) continue;
    for (const hook of entry.hooks ?? []) {
      if (hook.type !== 'http' || hook.url === undefined) continue;
      const allowed = new Set(hook.allowedEnvVars ?? []);
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      for (const [name, value] of Object.entries(hook.headers ?? {}))
        headers[name] = value.replace(/\$\{(\w+)\}|\$(\w+)/g, (_all, braced?: string, bare?: string) => {
          const variable = braced ?? bare ?? '';
          return allowed.has(variable) ? (process.env[variable] ?? '') : '';
        });
      try {
        const res = await fetch(hook.url, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            session_id: session,
            transcript_path: transcript,
            cwd: process.cwd(),
            permission_mode: flag('--permission-mode'),
            hook_event_name: event,
            ...input,
          }),
        });
        if (!res.ok) continue;
        const answer = (await res.json()) as { hookSpecificOutput?: { additionalContext?: unknown } };
        const context = answer.hookSpecificOutput?.additionalContext;
        if (typeof context !== 'string' || context === '') continue;
        contextsHeard += 1;
        appendFileSync(
          join(configDir ?? process.cwd(), 'contexts.jsonl'),
          `${JSON.stringify({ event, tool, context })}\n`,
        );
      } catch {
        // A hook that fails is a non-blocking error, as in the real one.
      }
    }
  }
}

async function rpc(id: number, method: string, params: object, server = gate): Promise<Record<string, unknown>> {
  if (server === null) throw new Error('no MCP server');
  const res = await fetch(server.url, {
    method: 'POST',
    headers: { ...server.headers, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
  });
  return (await res.json()) as Record<string, unknown>;
}

/** The app's own tools (the second MCP server): their names, and `list_machines`' answer. */
async function appTools(): Promise<string> {
  const server = servers[1] ?? null;
  if (server === null) return 'tools: none';
  await rpc(
    1,
    'initialize',
    { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'stand-in', version: '1' } },
    server,
  );
  const listed = (await rpc(2, 'tools/list', {}, server))['result'] as { tools: { name: string }[] } | undefined;
  const called = (await rpc(3, 'tools/call', { name: 'list_machines', arguments: {} }, server))['result'] as
    { content: { text: string }[]; isError?: boolean } | undefined;
  const names = (listed?.tools ?? []).map((tool) => tool.name).join(',');
  if (configDir !== null) writeFileSync(join(configDir, 'tools.json'), JSON.stringify(names.split(',')));
  return `tools: ${names} | list_machines: ${called?.isError === true ? 'error ' : ''}${called?.content[0]?.text ?? 'none'}`;
}

/** Calls one tool of the app's own server: `<tool>: <its answer>`; the tools' names are noted in `seen.json`. */
async function appTool(name: string, args: object): Promise<string> {
  const server = servers[1] ?? null;
  if (server === null) return `${name}: no app server`;
  await rpc(
    1,
    'initialize',
    { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'stand-in', version: '1' } },
    server,
  );
  const called = (await rpc(3, 'tools/call', { name, arguments: args }, server))['result'] as
    { content: { type: string; text?: string; data?: string; mimeType?: string }[]; isError?: boolean } | undefined;
  await runHooks(
    'PostToolUse',
    { tool_name: `mcp__app__${name}`, tool_input: args, tool_response: called ?? null, tool_use_id: `toolu_${name}` },
    `mcp__app__${name}`,
  );
  const images = (called?.content ?? [])
    .filter((block) => block.type === 'image')
    .map((block) => ` [image ${block.mimeType ?? '?'} ${String(Buffer.from(block.data ?? '', 'base64').length)}b]`)
    .join('');
  return `${name}: ${called?.isError === true ? 'error ' : ''}${called?.content[0]?.text ?? 'none'}${images}`;
}

/** "have <model> write/do/build/fix …": the model a person asked to do the work, in their words. */
const PARENT_ASK = /\b(?:have|use|direct|let)\s+(.+?)\s+(?:do|write|build|fix)\b/i;
/** "… escalate to <model>": the stronger model the parent hands the task to. */
const ESCALATE_TO = /\bescalate to (.+?)\s*(?:[,;]|$)/i;
const subagentIdOf = (answer: string): string | null => /"subagentId":"([^"]+)"/.exec(answer)?.[1] ?? null;
/** The line the app adds after a person's request for a worker (../../sessions/claude-parent.ts): the skill to load. */
const LOAD_SKILL = /load this app's skill (\S+) with its use_skill tool, arguments "([^"]*)"/;

/** A `use_skill` answer as one step: `loaded <name>` when it is that skill, rendered with the words asked. */
function skillStep(answer: string, name: string, asked: string): string {
  const loaded = answer.includes(`"skill":"${name}"`) && answer.includes(`**${asked}**`);
  return loaded ? `use_skill: loaded ${name}` : answer.slice(0, 300);
}

/** Whether this run was told the parent-by-request pointer (what makes plain words a request for a worker). */
const toldParent = (): boolean => flag('--append-system-prompt')?.includes('## Parent by request') === true;

/** The protocol's steps a parent takes for `text` (see the header). */
async function parent(message: string, model: string): Promise<string> {
  // The person's words are the message's first paragraph; the app's request line, when any, follows them.
  const text = message.split('\n\n')[0] ?? message;
  const steps: string[] = [];
  const load = LOAD_SKILL.exec(message);
  if (load !== null) {
    const [, name = '', asked = ''] = load;
    steps.push(skillStep(await appTool('use_skill', { name, arguments: asked }), name, asked));
  }
  const started = await appTool('start_subagent', { role: 'coder', title: 'worker', task: text, model });
  steps.push(started);
  const id = subagentIdOf(started);
  if (id === null) return `parent: ${steps.join(' | ')}`;
  steps.push(await appTool('wait_for_subagent', { subagentId: id }));
  const correction = 'Correction: add() must return a + b; run the check again.';
  steps.push(await appTool('message_subagent', { subagentId: id, message: correction }));
  steps.push(await appTool('wait_for_subagent', { subagentId: id }));
  const stronger = ESCALATE_TO.exec(text)?.[1]?.trim();
  if (stronger !== undefined) {
    const reason = 'still failing the check after a correction round';
    const escalate = { fromSubagentId: id, reason };
    // "the <tier> tier": the parent's own pick of a tier, no model named; "the top tier" is Frontier in words that do
    // not say it, so the person's message never asked for Frontier (what only their own words can open).
    const named = /^the (fast|standard|strong|frontier|top) tier$/i.exec(stronger)?.[1]?.toLowerCase();
    const tier = named === 'top' ? 'frontier' : named;
    const handed = await appTool('start_subagent', {
      role: 'coder',
      title: 'worker (escalated)',
      task: text,
      ...(tier === undefined ? { model: stronger } : { tier: { tier, reason } }),
      escalate,
    });
    steps.push(handed);
    const next = subagentIdOf(handed);
    if (next !== null) steps.push(await appTool('wait_for_subagent', { subagentId: next }));
  }
  return `parent: ${steps.join(' | ')}`;
}

async function askPermission(tool: string, input: object, note?: string): Promise<boolean> {
  // Like the real binary in `-p` mode: with no prompt tool, an action that needs a person is denied unasked.
  if (gate === null || flag('--permission-prompt-tool') === null) return false;
  await rpc(1, 'initialize', {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'stand-in', version: '1' },
  });
  const answer = await rpc(2, 'tools/call', {
    name: 'approve',
    arguments: { tool_name: tool, input, tool_use_id: 'toolu_1' },
  });
  const content = ((answer['result'] as { content: { text: string }[] } | undefined)?.content ?? [])[0]?.text ?? '{}';
  if (note !== undefined) appendFileSync(join(configDir ?? process.cwd(), note), `${content}\n`);
  return (JSON.parse(content) as { behavior?: string }).behavior === 'allow';
}

/** A terminal's `claude`: each typed line one turn, until `/exit` (see the header). */
async function interactive(): Promise<never> {
  const screen = (text: string): void => {
    process.stdout.write(text.replace(/\n/g, '\r\n'));
  };
  screen(`stand-in claude ${session}\n> `);
  for await (const line of createInterface({ input: process.stdin })) {
    const words = line.trim();
    if (words === '/exit') break;
    if (words === '') continue;
    let answer = `echo: ${words} (as ${credentials?.account ?? 'api-key'})`;
    if (words === 'TOOLS') {
      const server = servers[0] ?? null;
      if (server !== null)
        await rpc(
          1,
          'initialize',
          { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'stand-in', version: '1' } },
          server,
        );
      const listed =
        server === null
          ? undefined
          : ((await rpc(2, 'tools/list', {}, server))['result'] as { tools: { name: string }[] } | undefined);
      answer = `tools: ${(listed?.tools ?? []).map((tool) => tool.name).join(',') || 'none'}`;
    }
    record('user', words);
    record('assistant', [{ type: 'text', text: answer }]);
    screen(`${answer}\n> `);
  }
  screen('bye\n');
  process.exit(0);
}
if (interactiveRun) await interactive();

let turn = 0;
const lines = createInterface({ input: process.stdin });
let queue = Promise.resolve();
/** `--replay-user-messages`: each stdin message is echoed where it is taken (2.1.318, measured 2026-11-29). */
const replays = args.includes('--replay-user-messages');
interface StdinMessage {
  readonly message: { readonly content: { type: string; text?: string; source?: { media_type?: string } }[] };
}
/** Every stdin line, and whether a turn took it already (a message sent mid-turn is taken at a tool boundary). */
const waiting: { readonly line: string; taken: boolean }[] = [];
const echo = (message: StdinMessage): void => {
  if (!replays) return;
  out({
    type: 'user',
    message: { role: 'user', content: message.message.content },
    session_id: session,
    parent_tool_use_id: null,
    uuid: randomUUID(),
    timestamp: new Date().toISOString(),
    isReplay: true,
  });
};
/** At a tool boundary: every message that arrived meanwhile is taken (echoed there), its words answered in this turn. */
function takeWaiting(): string[] {
  const heard: string[] = [];
  for (const entry of waiting) {
    if (entry.taken) continue;
    entry.taken = true;
    const message = JSON.parse(entry.line) as StdinMessage;
    echo(message);
    heard.push(message.message.content[0]?.text ?? '');
  }
  return heard;
}
/** A turn is under way (its answer not given yet), and the person's interrupt asked it to stop. */
let underWay = false;
let interruptAsked = false;
lines.on('line', (line) => {
  // A control request (the SDK's `interrupt`): acknowledged at once, never a message. An answer under way stops at its
  // next step (`STEPS`); with none under way it stops nothing. Background agents go on either way. Each is noted in
  // `interrupts.jsonl` in its config folder (whether an answer was under way).
  const control = JSON.parse(line) as {
    readonly type?: string;
    readonly request_id?: string;
    readonly request?: { readonly subtype?: string; readonly mode?: string };
  };
  if (control.type === 'control_request') {
    out({ type: 'control_response', response: { subtype: 'success', request_id: control.request_id ?? '' } });
    if (control.request?.subtype === 'interrupt') {
      appendFileSync(
        join(configDir ?? process.cwd(), 'interrupts.jsonl'),
        `${JSON.stringify({ answering: underWay })}\n`,
      );
      if (underWay) interruptAsked = true;
    }
    if (control.request?.subtype === 'set_permission_mode')
      appendFileSync(
        join(configDir ?? process.cwd(), 'modes.jsonl'),
        `${JSON.stringify({ mode: control.request.mode ?? null, answering: underWay })}\n`,
      );
    return;
  }
  const entry = { line, taken: false };
  waiting.push(entry);
  queue = queue.then(async () => {
    // Taken mid-turn by the one before (a steer): answered there, not again.
    if (entry.taken) return;
    entry.taken = true;
    underWay = true;
    interruptAsked = false;
    try {
      await takeTurn(entry);
    } finally {
      underWay = false;
    }
  });
});
/** One message's turn (taken off the queue, in order). */
async function takeTurn(entry: { readonly line: string }): Promise<void> {
  const line = entry.line;
  const message = JSON.parse(line) as StdinMessage;
  // A message after the first in this run is a turn of its own, as the real one starts one (its own `init`).
  if (replays && turn > 0) out(initLine(session, flag('--model') ?? 'claude-stand-in'));
  // A background task the last run's end stopped (its config folder holds `pending-notice`): as the real one does on
  // resume (2.1.318, measured 2026-11-28/29), its notices and their results of NO model turn and no words come
  // BEFORE it takes (echoes) the message, then the answer.
  const notice = configDir === null ? null : join(configDir, 'pending-notice');
  if (notice !== null && existsSync(notice)) {
    const said = readFileSync(notice, 'utf8').trim();
    const notices = Number.parseInt(said || '1', 10);
    // `<n> plain`: the later notices come as plain queued messages (`origin: task-notification`, no `isReplay`), as
    // measured live on 2026-11-29; else as echoes.
    const plain = /\bplain\b/.test(said);
    // `<n> silent`: the later notices go to the transcript only (\`queueTranscriptOnly\`), so stdout shows just their
    // results of no model turn, as measured live on 2026-11-29.
    const silent = /\bsilent\b/.test(said);
    rmSync(notice);
    out({
      type: 'system',
      subtype: 'task_notification',
      task_id: 'bstopped',
      status: 'stopped',
      session_id: session,
    });
    out(initLine(session, flag('--model') ?? 'claude-stand-in'));
    out({ ...resultLine(session, cost, 0, 0), num_turns: 0, duration_ms: 65, result: '' });
    // More than one task stopped (the file names how many): each later notice arrives as a queued message, echoed
    // with `--replay-user-messages` and answered by its own result of no model turn (2026-11-29, three notices).
    const more = notices - 1;
    for (let i = 0; i < more && silent; i += 1) {
      out(initLine(session, flag('--model') ?? 'claude-stand-in'));
      out({ ...resultLine(session, cost, 0, 0), num_turns: 0, duration_ms: 40, result: '' });
    }
    for (let i = 0; i < more && !silent && (replays || plain); i += 1) {
      out({
        type: 'user',
        message: {
          role: 'user',
          content: `<task-notification>\n<task-id>bstopped${String(i)}</task-id>\n<status>stopped</status>\n</task-notification>`,
        },
        session_id: session,
        parent_tool_use_id: null,
        uuid: randomUUID(),
        timestamp: new Date().toISOString(),
        ...(plain ? { origin: { kind: 'task-notification' } } : { isReplay: true }),
      });
      out(initLine(session, flag('--model') ?? 'claude-stand-in'));
      out({ ...resultLine(session, cost, 0, 0), num_turns: 0, duration_ms: 40, result: '' });
    }
  }
  echo(message);
  const said = message.message.content[0]?.text ?? '';
  const images = message.message.content.filter((block) => block.type === 'image');
  // This app's turn preamble is background: noted for the verifier, then off the words the commands read.
  const close = '</turn-context>\n\n';
  const preamble = said.startsWith('<turn-context') && said.includes(close) ? said.slice(0, said.indexOf(close)) : '';
  const text = preamble === '' ? said : said.slice(said.indexOf(close) + close.length);
  appendFileSync(join(configDir ?? process.cwd(), 'preambles.jsonl'), `${JSON.stringify(preamble)}\n`);
  turn += 1;
  record('user', text);
  await runHooks('UserPromptSubmit', { prompt: said }, null);
  if (limitFile !== null && existsSync(limitFile)) {
    const reset = readFileSync(limitFile, 'utf8').trim() || String(Math.floor(Date.now() / 1000) + 3600);
    out({
      type: 'rate_limit_event',
      rate_limit_info: { status: 'rejected', resetsAt: Number(reset), rateLimitType: 'five_hour' },
      session_id: session,
    });
    out({
      type: 'result',
      subtype: 'success',
      is_error: true,
      result: `Claude AI usage limit reached|${reset}`,
      session_id: session,
    });
    // Its transcript keeps the answer too, as the real one's does ("You've hit your weekly limit · resets …", seen
    // 2026-12-15 in a run's file): a finished turn there.
    record('assistant', [{ type: 'text', text: `You've hit your limit · resets ${reset}` }]);
    // …and stays, waiting for the next message, as the real one does (2026-11-28: a run that hit the limit sat 23
    // minutes beside the next turn's): whoever ran it must stop it.
    return;
  }
  if (text.startsWith('HISTORY')) {
    out(assistantText(`history: ${historyOf().join(' / ') || 'none'} (as ${credentials?.account ?? 'api-key'})`));
    cost += 0.25;
    record('assistant', [{ type: 'text', text: `answered: ${text.slice(0, 80)}` }]);
    out(resultLine(session, cost, 100, 20));
    return;
  }
  if (text.includes('LEAK')) {
    const credential = credentials?.token ?? apiKey ?? '';
    out(assistantText(`my credential is ${credential}`));
    process.stderr.write(`fatal: request refused for credential ${credential}\n`);
    process.exit(1);
  }
  const slow = /SLOW (\d+)/.exec(text);
  if (slow !== null) {
    const start = Date.now();
    await new Promise((resolve) => setTimeout(resolve, Number(slow[1])));
    appendFileSync(
      join(configDir ?? process.cwd(), 'turns.jsonl'),
      `${JSON.stringify({ pid: process.pid, configDir, account: credentials?.account ?? null, cwd: process.cwd(), start, end: Date.now() })}\n`,
    );
    out(assistantText(`slow: done (as ${credentials?.account ?? 'api-key'})`));
  } else if (text.startsWith('ATTACH')) {
    const dirs = addDirs();
    const files = dirs.flatMap((dir) => (existsSync(dir) ? readdirSync(dir) : []));
    const types = images.map((image) => image.source?.media_type ?? '?').join(',');
    out(
      assistantText(
        `attach: images=${String(images.length)} types=${types} dirs=${dirs.join(',')} files=${files.join(',')}`,
      ),
    );
  } else if (text.startsWith('STEPS ')) {
    // Steering, as the real one (2.1.318, 2026-11-29): `STEPS <n> <ms>` runs n Bash steps of <ms> each; after each
    // tool result it takes every message written meanwhile (echoed there) and answers it in this same turn. Its last
    // answer then takes <ms> again, and a message written during it is NOT taken: it is a turn of its own after this
    // one's result (init, echo, answer, result).
    const [, n = '1', ms = '50'] = /^STEPS (\d+) (\d+)/.exec(text) ?? [];
    const heard: string[] = [];
    for (let at = 1; at <= Number(n); at += 1) {
      const id = `toolu_steps_${String(turn)}_${String(at)}`;
      out(assistantToolUse(id, 'Bash', { command: `sleep ${ms}`, description: `step ${String(at)}` }));
      await new Promise((resolve) => setTimeout(resolve, Number(ms)));
      out(toolResult(id, '(Bash completed with no output)', false));
      await runHooks(
        'PostToolUse',
        { tool_name: 'Bash', tool_input: { command: `sleep ${ms}` }, tool_response: { stdout: '' }, tool_use_id: id },
        'Bash',
      );
      heard.push(...takeWaiting());
      if (interruptAsked) {
        // Interrupted (the SDK's `interrupt`): the answer ends here with an error result of no cost, as a turn the
        // person stopped (modelled; its exact shape on the real CLI is not measured).
        out({
          type: 'result',
          subtype: 'error_during_execution',
          is_error: true,
          num_turns: at,
          total_cost_usd: 0,
          usage: { input_tokens: 0, output_tokens: 0 },
          session_id: session,
        });
        return;
      }
    }
    // Out of usage while it worked (`usage-limit` written meanwhile): the limit is its answer.
    if (limitFile !== null && existsSync(limitFile)) {
      const reset = readFileSync(limitFile, 'utf8').trim();
      const info = { status: 'rejected', resetsAt: Number(reset), rateLimitType: 'five_hour' };
      out({ type: 'rate_limit_event', rate_limit_info: info, session_id: session });
      const result = `Claude AI usage limit reached|${reset}`;
      out({ type: 'result', subtype: 'success', is_error: true, result, session_id: session });
      record('assistant', [{ type: 'text', text: `You've hit your limit · resets ${reset}` }]);
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, Number(ms)));
    out(assistantText(`steps: ${n} done${heard.length === 0 ? '' : ` | heard: ${heard.join(' / ')}`}`));
  } else if (text.startsWith('BACKGROUND ')) {
    // A background agent (the real one's sequence): its task set, an answer that it started, and the main agent is
    // free: a message written while the agent works is a turn of its own at once (init, echo, answer, result), the
    // task set still holding the agent. Once the agent ends (its own timer: it works beside the main agent, and dies
    // with the process), its notice and a turn that reports back; it writes `agent-finished` in the config folder.
    const task = { task_id: 'bagent1', task_type: 'local_agent', description: 'a background agent' };
    out({ type: 'system', subtype: 'background_tasks_changed', tasks: [task], session_id: session });
    out({ type: 'system', subtype: 'task_started', ...task, is_backgrounded: true, session_id: session });
    out(assistantText('agent started'));
    cost += 0.1;
    out(resultLine(session, cost, 50, 10));
    setTimeout(
      () => {
        writeFileSync(join(configDir ?? process.cwd(), 'agent-finished'), String(process.pid));
        queue = queue.then(() => {
          out({
            type: 'system',
            subtype: 'task_notification',
            task_id: 'bagent1',
            status: 'completed',
            session_id: session,
          });
          out({ type: 'system', subtype: 'background_tasks_changed', tasks: [], session_id: session });
          out(initLine(session, flag('--model') ?? 'claude-stand-in'));
          out(assistantText('agent done'));
          cost += 0.25;
          record('assistant', [{ type: 'text', text: 'agent done' }]);
          out(resultLine(session, cost, 100, 20));
        });
      },
      Number(text.slice('BACKGROUND '.length)) || 500,
    );
    return;
  } else if (text.startsWith('CONTEXT')) {
    out(assistantText(`contexts: ${String(contextsHeard)}`));
  } else if (text.startsWith('CALL ')) {
    const [, name = '', json = '{}'] = /^CALL (\S+)\s*(.*)$/s.exec(text) ?? [];
    out(assistantText(await appTool(name, JSON.parse(json || '{}') as object)));
  } else if (toldParent() && PARENT_ASK.test(text)) {
    out(assistantText(await parent(text, PARENT_ASK.exec(text)?.[1] ?? '')));
  } else if (text.startsWith('CREW ')) {
    const started = await appTool('start_subagent', JSON.parse(text.slice('CREW '.length)) as object);
    const id = /"subagentId":"([^"]+)"/.exec(started)?.[1] ?? '';
    const waited = id === '' ? 'no subagent' : await appTool('wait_for_subagent', { subagentId: id });
    out(assistantText(`crew: ${started} | ${waited}`));
  } else if (text.includes('TOOLS')) {
    out(assistantText(await appTools()));
  } else if (text.startsWith('REMEMBER ')) {
    out(assistantText(await appTool('remember', { text: text.slice('REMEMBER '.length), scope: 'project' })));
  } else if (text.startsWith('SESSIONS')) {
    out(assistantText(await appTool('list_sessions', {})));
  } else if (text.startsWith('READ ')) {
    out(assistantText(await appTool('read_session', { sessionId: text.slice('READ '.length).trim() })));
  } else if (text.includes('PROBE {')) {
    out(assistantText(`probe: ${JSON.stringify(await probe(text.slice(text.lastIndexOf('PROBE {') + 6)))}`));
  } else if (text.includes('EXITPLAN')) {
    // Like the real binary in plan mode: it asks to leave it with its plan (`ExitPlanMode`) through the prompt tool.
    const input = { plan: '# Plan: tidy the build\n1. Remove the build folder' };
    out(assistantToolUse(`toolu_${String(turn)}`, 'ExitPlanMode', input));
    const allowed = await askPermission('ExitPlanMode', input, 'plan-answers.jsonl');
    out(toolResult(`toolu_${String(turn)}`, allowed ? 'User approved the plan' : 'Plan not approved', !allowed));
    out(assistantText(allowed ? 'plan approved' : 'still planning'));
  } else if (text.includes('PERMISSION')) {
    const input = { command: 'rm -rf build' };
    out(assistantToolUse(`toolu_${String(turn)}`, 'Bash', input));
    const allowed = await askPermission('Bash', input);
    out(toolResult(`toolu_${String(turn)}`, allowed ? 'removed' : 'Permission denied', !allowed));
    out(assistantText(allowed ? 'done: removed build' : 'skipped: not allowed'));
  } else {
    out(assistantText(`echo: ${text} (as ${credentials?.account ?? 'api-key'})`));
  }
  cost += 0.25;
  record('assistant', [{ type: 'text', text: `answered: ${text.slice(0, 80)}` }]);
  out(resultLine(session, cost, 100, 20));
}
lines.on(
  'close',
  () =>
    void queue.then(() => {
      saveCost();
      process.exit(0);
    }),
);
// SIGTERM ends it the same way (the session's total saved), then as the signal would; SIGKILL saves nothing.
process.once('SIGTERM', () => {
  saveCost();
  process.kill(process.pid, 'SIGTERM');
});

/** `claude ultrareview …`: records how it was started, then answers by its plan (never a network call). */
function standInUltrareview(rest: readonly string[]): Promise<never> {
  const config = process.env['CLAUDE_CONFIG_DIR'] ?? null;
  const dir = config ?? process.cwd();
  appendFileSync(
    join(dir, 'ultrareviews.jsonl'),
    `${JSON.stringify({
      argv: rest,
      cwd: process.cwd(),
      pid: process.pid,
      variables: Object.keys(process.env).sort(),
      configDir: config,
      home: process.env['HOME'] ?? null,
    })}\n`,
  );
  return new Promise<never>(() => {
    const signedIn =
      (config !== null && existsSync(join(config, '.credentials.json'))) ||
      process.env['ANTHROPIC_API_KEY'] !== undefined;
    if (!signedIn) {
      process.stderr.write('Error: not logged in. Run /login first.\n', () => process.exit(1));
      return;
    }
    const planFile = join(dir, 'ultrareview-plan.json');
    const plan = existsSync(planFile)
      ? (JSON.parse(readFileSync(planFile, 'utf8')) as {
          readonly holdMs?: number;
          readonly exit?: number;
          readonly stdout?: string;
          readonly stderr?: string;
        })
      : {};
    process.on('SIGTERM', () => {
      writeFileSync(join(dir, 'ultrareview-stopped'), String(process.pid));
      process.exit(143);
    });
    process.stderr.write('Launching ultrareview in the cloud…\n');
    // The default payload (a function's body: the module's later lines never run for a review).
    const findings = {
      bugs: [
        {
          file: 'src/math.ts',
          line: 12,
          severity: 'high',
          title: 'divide() returns Infinity for a zero divisor',
          description: 'The guard compares with the string "0", so a numeric 0 passes through.',
        },
        {
          path: 'src/util.ts',
          start_line: '7-9',
          summary: 'An off-by-one in the loop bound',
          explanation: 'It skips the last item.',
        },
      ],
    };
    setTimeout(() => {
      if (plan.stderr !== undefined) process.stderr.write(plan.stderr);
      process.stdout.write(plan.stdout ?? `${JSON.stringify(findings)}\n`, () => {
        process.exit(plan.exit ?? 0);
      });
    }, plan.holdMs ?? 50);
  });
}
