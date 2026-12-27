/**
 * Codex's app-server messages as the runtime's engine events (pure; ./codex.ts drives the process). The shapes are the
 * app-server's own protocol (`codex app-server generate-ts` on 0.171.0), checked against the real binary on
 * 2026-11-29 (a local stand-in model provider, no account) and replayed by the stand-in (./testing/stand-in-codex.ts):
 *
 *  - `item/agentMessage/delta`: the answer's words; `item/reasoning/summaryTextDelta` and `…/textDelta`: its reasoning;
 *  - `item/started` / `item/completed`: a tool call (`commandExecution`, `fileChange`, `mcpToolCall`, `webSearch`,
 *    `dynamicToolCall`, `collabAgentToolCall`, `imageView`), first as running, then with how it went; a `userMessage`
 *    item is a message Codex took into the conversation (the run's own, then each one steered in: `replayed`);
 *  - `thread/tokenUsage/updated`: the thread's running total; the turn's own tokens are its growth, so an update sent
 *    again unchanged (Codex re-sends the total when a turn fails) counts nothing;
 *  - `turn/completed`: `completed` is the answer (a `cost` event, which ends the turn), `failed` an error (a usage limit
 *    when `codexErrorInfo` says `usageLimitExceeded`), `interrupted` a stop;
 *  - `account/rateLimits/updated`: the account's usage windows, kept so a usage limit can say when it resets.
 *
 * Its questions (server requests that wait for an answer) become permission cards: a command, a file change, an MCP
 * tool call (an elicitation whose `_meta.codex_approval_kind` is `mcp_tool_call`), a permission grant; its
 * `item/tool/requestUserInput` becomes question cards. `answerFor` turns the person's decision into the answer
 * Codex takes for that kind of question.
 *
 * Every string that leaves goes through `scrub`. Anything unrecognised is skipped, never thrown.
 */
import type { EngineEvent, EngineQuestion, PersonDecision } from '@cuckcode/agent-runtime';
import { targetOf } from './process.ts';

type Json = Record<string, unknown>;
const obj = (value: unknown): Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Json) : {};
const str = (value: unknown): string | null => (typeof value === 'string' ? value : null);
const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);
const list = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : []);
const firstLine = (text: string, max = 300): string => (text.split('\n')[0] ?? '').slice(0, max);

/** What one of Codex's questions is, kept by the adapter until the person answers it. */
export type CodexAsk =
  | { readonly kind: 'command'; readonly tool: string; readonly decisions: readonly unknown[] | null }
  | { readonly kind: 'file-change'; readonly tool: string; readonly decisions: readonly unknown[] | null }
  | { readonly kind: 'mcp-tool'; readonly tool: string }
  | { readonly kind: 'permissions'; readonly tool: string; readonly permissions: unknown }
  | { readonly kind: 'legacy-exec'; readonly tool: string }
  | { readonly kind: 'legacy-patch'; readonly tool: string };

/** The tool names a Codex run's steps and cards carry (the cards read `shell` as a command, the rest as edits). */
export const CODEX_TOOLS = {
  command: 'shell',
  fileChange: 'apply_patch',
  webSearch: 'web_search',
  imageView: 'view_image',
  agent: 'spawn_agent',
} as const;

/** An MCP tool's name as a Claude Code run names one of this app's lent tools: `mcp__<server>__<tool>`. */
export const mcpToolName = (server: string, tool: string): string => `mcp__${server}__${tool}`;

/** What the mapper says of a request: the events it makes, and the question to keep (null: answered at once). */
export interface MappedRequest {
  readonly events: readonly EngineEvent[];
  readonly ask: CodexAsk | null;
  /** An answer to send at once (a question no card can carry, said so to Codex). */
  readonly answer?: unknown;
}

/** What the person was told a question card is for, sent to Codex as each question's answer. */
export const QUESTIONS_SHOWN =
  'The person sees these questions as answer cards in the chat. Do not guess the answers: end your turn now with one ' +
  'short line saying you are waiting for their answers. Their answers arrive as their next message. (questions_shown)';

interface ToolSeen {
  readonly name: string;
  readonly target: string;
  readonly by?: string;
}

/** A token count as the ledger keeps it: the fresh input, the cached part apart, and the output. */
interface Tokens {
  readonly total: number;
  readonly input: number;
  readonly cached: number;
  readonly cacheWrite: number;
  readonly output: number;
}

function tokensOf(value: unknown): Tokens | null {
  const t = obj(value);
  const total = num(t['totalTokens']);
  const input = num(t['inputTokens']);
  const output = num(t['outputTokens']);
  if (total === null || input === null || output === null) return null;
  return {
    total,
    input,
    cached: num(t['cachedInputTokens']) ?? 0,
    cacheWrite: num(t['cacheWriteInputTokens']) ?? 0,
    output,
  };
}

const ZERO: Tokens = { total: 0, input: 0, cached: 0, cacheWrite: 0, output: 0 };
const add = (a: Tokens, b: Tokens): Tokens => ({
  total: a.total + b.total,
  input: a.input + b.input,
  cached: a.cached + b.cached,
  cacheWrite: a.cacheWrite + b.cacheWrite,
  output: a.output + b.output,
});
const minus = (a: Tokens, b: Tokens): Tokens => ({
  total: a.total - b.total,
  input: Math.max(0, a.input - b.input),
  cached: Math.max(0, a.cached - b.cached),
  cacheWrite: Math.max(0, a.cacheWrite - b.cacheWrite),
  output: Math.max(0, a.output - b.output),
});

/** Epoch seconds (or milliseconds) as an ISO time; null when it is not one. */
export function epochIso(value: unknown): string | null {
  const n = num(value);
  if (n === null || n <= 0) return null;
  return new Date(n < 1e12 ? n * 1000 : n).toISOString();
}

/**
 * When an account out of usage comes back, from its last usage windows: the latest reset of a window that is full,
 * else the soonest reset of any window; null when Codex said none (an API key has no windows).
 */
export function resetOfLimits(snapshot: Json | null): string | null {
  if (snapshot === null) return null;
  const windows = ['primary', 'secondary'].map((key) => obj(snapshot[key])).filter((w) => num(w['resetsAt']) !== null);
  const full = windows.filter((w) => (num(w['usedPercent']) ?? 0) >= 100);
  const pick = full.length > 0 ? full : windows;
  const resets = pick.map((w) => num(w['resetsAt']) ?? 0).sort((a, b) => a - b);
  const at = full.length > 0 ? resets.at(-1) : resets[0];
  return at === undefined ? null : epochIso(at);
}

/** Whether a turn's error is the account running out of usage (its own code, or its plan's words). */
export function isUsageLimit(error: Json): boolean {
  const info = error['codexErrorInfo'];
  if (info === 'usageLimitExceeded' || info === 'sessionBudgetExceeded') return true;
  const message = str(error['message']) ?? '';
  return /hit your usage limit|usage limit (has been )?reached/i.test(message);
}

export class CodexEventMapper {
  readonly #scrub: (text: string) => string;
  /** The run's own thread (set when it is started or resumed); every other thread's events are a subagent's or skipped. */
  threadId: string | null = null;
  /** The turn Codex is working on now (what a steered message names), or null between turns. */
  activeTurn: string | null = null;
  model: string | null = null;
  /** The account's last usage windows (`account/rateLimits/updated`). */
  limits: Json | null = null;
  readonly #tools = new Map<string, ToolSeen>();
  /** Subagents' threads, each to the call that started it (their tool calls carry its id as `by`). */
  readonly #children = new Map<string, string>();
  readonly #textSeen = new Map<string, number>();
  #lastTextItem: string | null = null;
  #lastTotal: Tokens | null = null;
  #turnTokens: Tokens = ZERO;
  /** File changes Codex is about to make, by item id (a file-change card names their paths). */
  readonly #changes = new Map<string, string>();

  constructor(scrub: (text: string) => string) {
    this.#scrub = scrub;
  }

  /** One notification to events. */
  notification(method: string, params: Json): EngineEvent[] {
    switch (method) {
      case 'thread/started': {
        const thread = obj(params['thread']);
        const id = str(thread['id']);
        if (id === null || this.threadId !== null) return [];
        return this.started(id, str(thread['model']));
      }
      case 'model/rerouted':
        if (str(params['threadId']) === this.threadId) this.model = str(params['toModel']) ?? this.model;
        return [];
      case 'account/rateLimits/updated':
        this.limits = obj(params['rateLimits']);
        return [];
      case 'turn/started':
        if (str(params['threadId']) !== this.threadId) return [];
        this.activeTurn = str(obj(params['turn'])['id']);
        this.#turnTokens = ZERO;
        this.#lastTextItem = null;
        return [];
      case 'thread/tokenUsage/updated':
        if (str(params['threadId']) === this.threadId) this.#tokens(obj(params['tokenUsage']));
        return [];
      case 'item/agentMessage/delta':
        return this.#delta(params);
      case 'item/reasoning/summaryTextDelta':
      case 'item/reasoning/textDelta': {
        if (str(params['threadId']) !== this.threadId) return [];
        const delta = str(params['delta']) ?? '';
        return delta === '' ? [] : [{ type: 'thinking.delta', text: this.#scrub(delta) }];
      }
      case 'item/started':
        return this.#item(obj(params['item']), str(params['threadId']), false);
      case 'item/completed':
        return this.#item(obj(params['item']), str(params['threadId']), true);
      case 'turn/completed':
        return this.#turnEnded(params);
      default:
        return [];
    }
  }

  /** The thread the run works in is known (its start or resume answered, or `thread/started`). */
  started(threadId: string, model: string | null): EngineEvent[] {
    this.threadId = threadId;
    if (model !== null) this.model = model;
    return [{ type: 'started', engineSessionId: threadId, modelId: this.model }];
  }

  /** One of Codex's questions: its card (or question cards), and what to keep to answer it. */
  request(method: string, id: string, params: Json): MappedRequest {
    switch (method) {
      case 'item/commandExecution/requestApproval': {
        const command = this.#scrub(firstLine(str(params['command']) ?? str(params['reason']) ?? ''));
        return this.#card(id, { kind: 'command', tool: CODEX_TOOLS.command, decisions: decisionsOf(params) }, command);
      }
      case 'item/fileChange/requestApproval': {
        const item = str(params['itemId']) ?? '';
        const target =
          this.#changes.get(item) ?? this.#scrub(firstLine(str(params['grantRoot']) ?? str(params['reason']) ?? ''));
        return this.#card(
          id,
          { kind: 'file-change', tool: CODEX_TOOLS.fileChange, decisions: decisionsOf(params) },
          target,
        );
      }
      case 'mcpServer/elicitation/request': {
        const meta = obj(params['_meta']);
        // Only a tool call's approval is a card; any other form (a server asking the person for data) is declined.
        if (meta['codex_approval_kind'] !== 'mcp_tool_call')
          return { events: [], ask: null, answer: { action: 'decline', content: null, _meta: null } };
        const tool = mcpToolName(str(params['serverName']) ?? 'mcp', str(meta['tool_name']) ?? 'tool');
        return this.#card(id, { kind: 'mcp-tool', tool }, this.#scrub(targetOf(meta['tool_params'])));
      }
      case 'item/permissions/requestApproval':
        return this.#card(
          id,
          { kind: 'permissions', tool: 'permissions', permissions: params['permissions'] ?? null },
          this.#scrub(firstLine(str(params['reason']) ?? JSON.stringify(params['permissions'] ?? null))),
        );
      case 'execCommandApproval': {
        const command = list(params['command']).filter((part): part is string => typeof part === 'string');
        return this.#card(
          id,
          { kind: 'legacy-exec', tool: CODEX_TOOLS.command },
          this.#scrub(firstLine(command.join(' '))),
        );
      }
      case 'applyPatchApproval':
        return this.#card(
          id,
          { kind: 'legacy-patch', tool: CODEX_TOOLS.fileChange },
          this.#scrub(Object.keys(obj(params['fileChanges'])).join(' ').slice(0, 300)),
        );
      case 'item/tool/requestUserInput': {
        const questions = questionsOf(params, this.#scrub);
        const answers = Object.fromEntries(
          list(params['questions']).map((q) => [str(obj(q)['id']) ?? '', { answers: [QUESTIONS_SHOWN] }]),
        );
        return {
          events: questions.length === 0 ? [] : [{ type: 'question', requestId: id, questions }],
          ask: null,
          answer: { answers },
        };
      }
      default:
        return { events: [], ask: null };
    }
  }

  #card(id: string, ask: CodexAsk, target: string): MappedRequest {
    return { events: [{ type: 'permission', requestId: id, tool: ask.tool, target }], ask };
  }

  #delta(params: Json): EngineEvent[] {
    if (str(params['threadId']) !== this.threadId) return [];
    const item = str(params['itemId']) ?? '';
    const delta = str(params['delta']) ?? '';
    if (delta === '') return [];
    this.#textSeen.set(item, (this.#textSeen.get(item) ?? 0) + delta.length);
    return [{ type: 'text.delta', text: this.#separated(item, this.#scrub(delta)) }];
  }

  /** Two of Codex's messages in a row, with no tool call between them, are two paragraphs. */
  #separated(item: string, text: string): string {
    const before = this.#lastTextItem;
    this.#lastTextItem = item;
    return before !== null && before !== item ? `\n\n${text}` : text;
  }

  #item(item: Json, threadId: string | null, done: boolean): EngineEvent[] {
    const type = str(item['type']);
    const id = str(item['id']) ?? '';
    const main = threadId === this.threadId;
    const by = threadId === null ? undefined : this.#children.get(threadId);
    if (!main && by === undefined) return [];
    if (type === 'userMessage') {
      if (!main || !done) return [];
      const text = list(item['content'])
        .map((part) => str(obj(part)['text']) ?? '')
        .join('\n');
      return [{ type: 'replayed', text: this.#scrub(text) }];
    }
    if (type === 'agentMessage') {
      // A message whose words never came as deltas (a resumed turn, an older server) is said whole when it completes.
      if (!main || !done) return [];
      const text = str(item['text']) ?? '';
      const rest = text.slice(this.#textSeen.get(id) ?? 0);
      this.#textSeen.set(id, text.length);
      return rest === '' ? [] : [{ type: 'text.delta', text: this.#separated(id, this.#scrub(rest)) }];
    }
    if (type === 'collabAgentToolCall')
      for (const child of list(item['receiverThreadIds'])) if (typeof child === 'string') this.#children.set(child, id);
    if (type === 'fileChange' && !done) {
      const paths = list(item['changes'])
        .map((change) => str(obj(change)['path']) ?? '')
        .filter((path) => path !== '');
      this.#changes.set(id, this.#scrub(paths.join(' ').slice(0, 300)));
    }
    const seen = this.#toolOf(type, item, by);
    if (seen === null) return [];
    if (!done) {
      if (this.#tools.has(id)) return [];
      this.#tools.set(id, seen);
      this.#lastTextItem = null;
      return [{ type: 'tool', name: seen.name, target: seen.target, ok: null, ...(by === undefined ? {} : { by }) }];
    }
    this.#tools.delete(id);
    this.#changes.delete(id);
    this.#lastTextItem = null;
    const outcome = outcomeOf(type, item);
    return [
      {
        type: 'tool',
        name: seen.name,
        target: seen.target,
        ok: outcome.ok,
        ...(outcome.detail === null ? {} : { detail: this.#scrub(outcome.detail) }),
        ...(by === undefined ? {} : { by }),
      },
    ];
  }

  #toolOf(type: string | null, item: Json, by: string | undefined): ToolSeen | null {
    const seen = (name: string, target: string): ToolSeen => ({
      name,
      target: this.#scrub(firstLine(target)),
      ...(by === undefined ? {} : { by }),
    });
    switch (type) {
      case 'commandExecution':
        return seen(CODEX_TOOLS.command, str(item['command']) ?? '');
      case 'fileChange':
        return seen(
          CODEX_TOOLS.fileChange,
          list(item['changes'])
            .map((change) => str(obj(change)['path']) ?? '')
            .join(' '),
        );
      case 'mcpToolCall':
        return seen(
          mcpToolName(str(item['server']) ?? 'mcp', str(item['tool']) ?? 'tool'),
          targetOf(item['arguments']),
        );
      case 'dynamicToolCall':
        return seen(str(item['tool']) ?? 'tool', targetOf(item['arguments']));
      case 'webSearch':
        return seen(CODEX_TOOLS.webSearch, str(item['query']) ?? '');
      case 'imageView':
        return seen(CODEX_TOOLS.imageView, str(item['path']) ?? '');
      case 'collabAgentToolCall':
        return seen(CODEX_TOOLS.agent, str(item['prompt']) ?? str(item['tool']) ?? '');
      default:
        return null;
    }
  }

  #tokens(usage: Json): void {
    const total = tokensOf(usage['total']);
    const last = tokensOf(usage['last']);
    if (total === null) return;
    // The growth since the last update counts; the first one this run sees counts its `last` (a resumed thread's total
    // holds every earlier turn's).
    const grew = this.#lastTotal === null ? (last ?? ZERO) : minus(total, this.#lastTotal);
    this.#lastTotal = total;
    if (grew.total > 0) this.#turnTokens = add(this.#turnTokens, grew);
  }

  #turnEnded(params: Json): EngineEvent[] {
    if (str(params['threadId']) !== this.threadId) return [];
    const turn = obj(params['turn']);
    this.activeTurn = null;
    const status = str(turn['status']);
    const tokens = this.#turnTokens;
    this.#turnTokens = ZERO;
    const cost = (more: boolean): EngineEvent => ({
      type: 'cost',
      // Codex reports tokens, never a price: the ledger names the gap (a subscription is a flat price anyway).
      costUsd: null,
      inputTokens: Math.max(0, tokens.input - tokens.cached),
      outputTokens: tokens.output,
      cacheReadTokens: tokens.cached,
      cacheWriteTokens: tokens.cacheWrite,
      durationMs: num(turn['durationMs']),
      modelId: this.model,
      ...(more ? { more: true } : {}),
    });
    if (status === 'completed') return [cost(false)];
    // What a failed or stopped turn used is still kept, marked as not the answer (`more`), before the run's end.
    const spent = tokens.total > 0 ? [cost(true)] : [];
    if (status === 'interrupted') return [...spent, { type: 'ended', reason: 'stopped', error: null }];
    const error = obj(turn['error']);
    const message = this.#scrub(str(error['message']) ?? 'Codex ended the turn with an error');
    if (isUsageLimit(error))
      return [
        ...spent,
        { type: 'ended', reason: 'failed', error: message, limit: { resetsAt: resetOfLimits(this.limits) } },
      ];
    return [...spent, { type: 'ended', reason: 'failed', error: message }];
  }
}

/** The decisions Codex offers for a question (`availableDecisions`), or null when it does not say. */
function decisionsOf(params: Json): readonly unknown[] | null {
  return Array.isArray(params['availableDecisions']) ? params['availableDecisions'] : null;
}

/** Whether Codex offers `name` (a plain decision, or the key of an object one); a question that lists none offers all. */
const offers = (decisions: readonly unknown[] | null, name: string): boolean =>
  decisions === null || decisions.some((d) => d === name || (typeof d === 'object' && d !== null && name in d));

/**
 * The answer Codex takes for a question of `ask`'s kind, given the person's decision. `allow_session` is Codex's own
 * "for this session" where it offers one (never an amendment, which Codex would write to the account's rules for good);
 * the adapter also remembers it, so the tool is not asked about again in this run.
 */
export function answerFor(ask: CodexAsk, decision: PersonDecision): unknown {
  const allow = decision !== 'deny';
  switch (ask.kind) {
    case 'command':
    case 'file-change': {
      if (!allow) return { decision: offers(ask.decisions, 'decline') ? 'decline' : 'cancel' };
      const session = decision === 'allow_session' && offers(ask.decisions, 'acceptForSession');
      return { decision: session ? 'acceptForSession' : 'accept' };
    }
    case 'mcp-tool':
      return { action: allow ? 'accept' : 'decline', content: null, _meta: null };
    case 'permissions':
      return allow
        ? { permissions: ask.permissions ?? {}, scope: decision === 'allow_session' ? 'session' : 'turn' }
        : { permissions: {}, scope: 'turn' };
    case 'legacy-exec':
    case 'legacy-patch':
      return {
        decision: !allow
          ? { denied: { rejection: 'The person declined this; do not retry it unchanged. (declined_by_person)' } }
          : decision === 'allow_session'
            ? 'approved_for_session'
            : 'approved',
      };
  }
}

const MAX_QUESTIONS = 4;
const MAX_OPTIONS = 6;

/** `item/tool/requestUserInput`'s questions, scrubbed and bounded (as Claude Code's `AskUserQuestion`'s are). */
function questionsOf(params: Json, scrub: (text: string) => string): EngineQuestion[] {
  return list(params['questions'])
    .slice(0, MAX_QUESTIONS)
    .flatMap((value): EngineQuestion[] => {
      const q = obj(value);
      if (q['isSecret'] === true) return []; // never a card: a secret is never typed into the chat
      const question = scrub((str(q['question']) ?? '').slice(0, 2_000)).trim();
      if (question === '') return [];
      const options = list(q['options'])
        .slice(0, MAX_OPTIONS)
        .flatMap((option) => {
          const o = obj(option);
          const label = scrub((str(o['label']) ?? '').slice(0, 200)).trim();
          const description = scrub((str(o['description']) ?? '').slice(0, 500)).trim();
          return label === '' ? [] : [{ label, description: description === '' ? null : description }];
        });
      return [{ question, header: scrub((str(q['header']) ?? '').slice(0, 40)).trim(), options, multiple: false }];
    });
}

/** How a finished tool item went, and why it failed when it did. */
function outcomeOf(type: string | null, item: Json): { readonly ok: boolean; readonly detail: string | null } {
  const status = str(item['status']);
  const tail = (text: string | null): string | null =>
    text === null || text.trim() === '' ? null : text.trim().slice(-1_000);
  switch (type) {
    case 'commandExecution': {
      const exit = num(item['exitCode']);
      const ok = status === 'completed' && (exit === null || exit === 0);
      if (ok) return { ok, detail: null };
      if (status === 'declined') return { ok, detail: 'declined' };
      return { ok, detail: tail(str(item['aggregatedOutput'])) ?? (exit === null ? null : `exit ${String(exit)}`) };
    }
    case 'mcpToolCall': {
      const ok = status === 'completed' && item['error'] === null;
      return { ok, detail: ok ? null : tail(str(obj(item['error'])['message'])) };
    }
    case 'dynamicToolCall':
      return { ok: item['success'] !== false && status !== 'failed', detail: null };
    case 'fileChange':
      return { ok: status === 'completed', detail: status === 'completed' ? null : status };
    default:
      return { ok: status === null || status === 'completed', detail: null };
  }
}
