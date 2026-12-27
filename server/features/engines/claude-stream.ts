/**
 * Claude Code's stream-JSON, both ways (`claude -p --input-format stream-json --output-format stream-json --verbose`).
 * Pure: no process here. The shapes are the CLI's documented headless output: a `system` `init` line carrying the
 * engine's session id and model, `assistant` lines whose content blocks are text, `thinking` or `tool_use`, `user` lines carrying
 * `tool_result`s, and one `result` line per finished turn with the cost and usage the CLI reports.
 *
 * Checked against the stream-JSON fixtures in ./testing (the real binary is checked when A4b.3 ships it). Anything
 * unrecognised is skipped, never thrown: a newer CLI adding a line type does not end a run.
 *
 * Running out of usage (2026-11-20: use the account): the CLI says
 * so in two ways, both read here. A `rate_limit_event` whose `rate_limit_info.status` is `rejected` (with `resetsAt`,
 * epoch seconds), and a failed `result` whose text is the limit message (,
 *). Either makes the run's end carry `limit`, so the session can follow the
 * project's setting instead of treating it as any other error.
 */
import { createHash } from 'node:crypto';
import type { EngineEvent } from '@cuckcode/agent-runtime';
import { costOf, servicePrice } from '@cuckcode/model-routing';
import { targetOf } from './process.ts';

/** A message's usage as booked so far (the four counts and the hour-long part of the cache writes). */
interface StepTokens {
  readonly input: number;
  readonly output: number;
  readonly read: number;
  readonly write: number;
  readonly write1h: number;
}

/** Where Anthropic ran the message (`usage.inference_geo`: `us` or `global`), when the line says. */
function inferenceGeoOf(usage: unknown): string | null {
  const geo = typeof usage === 'object' && usage !== null ? (usage as Record<string, unknown>)['inference_geo'] : null;
  return typeof geo === 'string' ? geo : null;
}

const ZERO_STEP: StepTokens = { input: 0, output: 0, read: 0, write: 0, write1h: 0 };

/** An `assistant` line's message usage (`message.usage`, with `cache_creation`'s 5-minute / 1-hour split). */
function stepTokensOf(usage: unknown): StepTokens | null {
  if (typeof usage !== 'object' || usage === null) return null;
  const u = usage as Record<string, unknown>;
  const n = (value: unknown): number => count(value) ?? 0;
  const split = typeof u['cache_creation'] === 'object' && u['cache_creation'] !== null ? u['cache_creation'] : {};
  return {
    input: n(u['input_tokens']),
    output: n(u['output_tokens']),
    read: n(u['cache_read_input_tokens']),
    write: n(u['cache_creation_input_tokens']),
    write1h: n((split as Record<string, unknown>)['ephemeral_1h_input_tokens']),
  };
}

/** A picture in a person's message (an image content block of the stream-JSON user message). */
export interface StreamImage {
  readonly mediaType: 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp';
  /** Base64. */
  readonly data: string;
}

/** One line of stdin: a person's message, its words first, then its pictures as image blocks. */
export function userMessageLine(text: string, images: readonly StreamImage[] = []): string {
  const content = [
    { type: 'text', text },
    ...images.map((image) => ({
      type: 'image',
      source: { type: 'base64', media_type: image.mediaType, data: image.data },
    })),
  ];
  return `${JSON.stringify({ type: 'user', message: { role: 'user', content } })}\n`;
}

/**
 * One line of stdin: Claude Code's interrupt (the control request its SDK's `interrupt()` writes): the main agent's
 * answer under way stops; the CLI acknowledges it with a `control_response` (skipped by the parser).
 */
export function interruptLine(requestId: string): string {
  return `${JSON.stringify({ type: 'control_request', request_id: requestId, request: { subtype: 'interrupt' } })}\n`;
}

interface ToolSeen {
  readonly name: string;
  readonly target: string;
  /** A digest of the call's whole input (the supervisor's "same call": `target` is only its file or command line). */
  readonly inputKey: string;
  /** Made by one of the run's subagents: the id of the call that started it. Absent: the main agent. */
  readonly by?: string;
}

/** JSON with sorted keys: two inputs that differ only in key order have one digest. */
function stableJson(value: unknown): string {
  if (value === undefined) return 'null';
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([key, inner]) => `${JSON.stringify(key)}:${stableJson(inner)}`).join(',')}}`;
}

/** The fields of a call's event that say who made it and which call it was (the step's `by` and `inputKey`). */
const callOf = (seen: ToolSeen) => ({ inputKey: seen.inputKey, ...(seen.by === undefined ? {} : { by: seen.by }) });

/** Turns lines into events. One parser per run: it remembers tool calls (to name their results) and the model. */
/** A tool_result's text (a string or text blocks), its `<tool_use_error>` wrapper removed, cut to 600 characters. */
function errorTextOf(content: unknown): string {
  const text =
    typeof content === 'string'
      ? content
      : Array.isArray(content)
        ? content
            .map((part) =>
              typeof part === 'object' && part !== null && typeof (part as { text?: unknown }).text === 'string'
                ? (part as { text: string }).text
                : '',
            )
            .join('\n')
        : '';
  const bare = text.replace(/<\/?tool_use_error>/g, '').trim();
  return bare.length <= 600 ? bare : `${bare.slice(0, 599)}…`;
}

/** Claude Code's tools that start a subagent (`Task`; `Agent` in later versions). */
const SUBAGENT_TOOLS: ReadonlySet<string> = new Set(['Task', 'Agent']);

export class ClaudeStreamParser {
  readonly #tools = new Map<string, ToolSeen>();
  /** The subagents started this run: their starting call's id, and what they were asked to do (their label). */
  readonly #subagents = new Map<string, string>();
  #model: string | null = null;
  /**
   * The cumulative cost the CLI reported last (its `total_cost_usd` grows over a session's turns), starting from what it
   * restored when it resumed the session (./claude-restore.ts). Null: a resumed run whose restored total is unknown, until
   * its first result.
   */
  #reportedSoFar: number | null;
  /** What results this parser did not report (a notice's result of no model turn) stated: the next cost carries it. */
  #carriedUsd = 0;
  /** A `rate_limit_event` said the account is out (its reset, when it said one). */
  #rejected: { readonly resetsAt: string | null } | null = null;
  /** Claude Code's own background tasks running now, by id: their kind (`local_bash`, an agent, a workflow). */
  #background = new Map<string, string>();
  /** Since the last result: a background task's notice came in, and the model said anything. */
  #noticeSinceResult = false;
  #spokeSinceResult = false;
  /** The person's Stop interrupted the main agent's answer (`interrupted`): its next result ends that answer only. */
  #interrupted = false;
  /** Each model message's usage booked so far, by its id (its lines repeat it: counted once, a growth as the rest). */
  readonly #booked = new Map<string, StepTokens>();
  /** What the steps booked since the last result (the settle is the stated cost less this); null: none booked. */
  #stepsUsd: number | null = null;

  private readonly scrub: (text: string) => string;

  /**
   * `restoredCostUsd`: the session total the CLI starts this run from (0 for a new session; for `--resume`, what
   * ./claude-restore.ts reads from its transcript; null when that could not be read).
   */
  constructor(scrub: (text: string) => string, restoredCostUsd: number | null = 0) {
    this.scrub = scrub;
    this.#reportedSoFar = restoredCostUsd;
  }

  /** How many of Claude Code's background tasks that are not shell commands (agents, workflows) run now. */
  backgroundAgents(): number {
    return [...this.#background.values()].filter((kind) => kind !== 'local_bash').length;
  }

  /**
   * Its main agent's answer was interrupted (Claude Code's `interrupt` control request, ./claude-code.ts): the result that
   * ends it (an interrupted turn may report an error result) is that answer's end, carrying `more` while background
   * agents run, never the run failing.
   */
  interrupted(): void {
    this.#interrupted = true;
  }

  parse(line: string): EngineEvent[] {
    let message: unknown;
    try {
      message = JSON.parse(line);
    } catch {
      return [];
    }
    if (typeof message !== 'object' || message === null) return [];
    const m = message as Record<string, unknown>;
    switch (m['type']) {
      case 'system':
        return this.#system(m);
      case 'assistant':
        return this.#assistant(m);
      case 'user':
        return this.#toolResults(m);
      case 'result':
        return this.#result(m);
      case 'rate_limit_event':
        this.#rateLimit(m);
        return [];
      default:
        return [];
    }
  }

  #system(m: Record<string, unknown>): EngineEvent[] {
    // Claude Code's background tasks (measured on 2.1.318, 2026-11-28): the set running now after each change, and a
    // notice when one ends (or was stopped with the process that ran it).
    if (m['subtype'] === 'background_tasks_changed') {
      const tasks = Array.isArray(m['tasks']) ? (m['tasks'] as unknown[]) : [];
      this.#background = new Map(
        tasks.flatMap((task): [string, string][] => {
          if (typeof task !== 'object' || task === null) return [];
          const t = task as Record<string, unknown>;
          return typeof t['task_id'] === 'string'
            ? [[t['task_id'], typeof t['task_type'] === 'string' ? t['task_type'] : 'unknown']]
            : [];
        }),
      );
      return [];
    }
    if (m['subtype'] === 'task_notification') {
      this.#noticeSinceResult = true;
      return [];
    }
    // Claude Code compacted its conversation (its `/compact` or its own, measured on 2.1.x: `compact_metadata` holds
    // `trigger` manual|auto, `pre_tokens` and, on later versions, `post_tokens`): its own numbers, passed on as they are.
    if (m['subtype'] === 'compact_boundary') {
      const meta = m['compact_metadata'];
      if (typeof meta !== 'object' || meta === null) return [];
      const metadata = meta as Record<string, unknown>;
      const count = (key: string): number | null => {
        const value = metadata[key];
        return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.round(value) : null;
      };
      return [
        {
          type: 'compacted',
          trigger: metadata['trigger'] === 'manual' ? 'manual' : 'automatic',
          tokensBefore: count('pre_tokens'),
          tokensAfter: count('post_tokens'),
        },
      ];
    }
    if (m['subtype'] !== 'init' || typeof m['session_id'] !== 'string') return [];
    if (typeof m['model'] === 'string') this.#model = m['model'];
    return [{ type: 'started', engineSessionId: m['session_id'], modelId: this.#model }];
  }

  #assistant(m: Record<string, unknown>): EngineEvent[] {
    // A subagent's own message (`--forward-subagent-text`: `parent_tool_use_id` names the call that started it): its
    // words and reasoning are its progress, shown as reasoning labelled with what it was asked to do, and its calls as
    // the reply's calls labelled the same way, never as the main answer's text.
    const parent = typeof m['parent_tool_use_id'] === 'string' ? m['parent_tool_use_id'] : null;
    this.#spokeSinceResult = true;
    const step = this.#step(m);
    if (parent !== null) return [...step, ...this.#subagent(m, parent)];
    const out: EngineEvent[] = [...step];
    for (const block of contentOf(m)) {
      if (block['type'] === 'text' && typeof block['text'] === 'string' && block['text'] !== '') {
        out.push({ type: 'text.delta', text: this.scrub(block['text']) });
      } else if (block['type'] === 'thinking' && typeof block['thinking'] === 'string' && block['thinking'] !== '') {
        // Its reasoning, shown to the person (its `signature` is the CLI's own business: it keeps its transcript).
        out.push({ type: 'thinking.delta', text: this.scrub(block['thinking']) });
      } else if (block['type'] === 'tool_use' && typeof block['name'] === 'string') {
        const seen: ToolSeen = {
          name: block['name'],
          target: this.scrub(targetOf(block['input'])),
          inputKey: this.#inputKey(block['input']),
        };
        if (typeof block['id'] === 'string') {
          this.#tools.set(block['id'], seen);
          // The call that starts a subagent (`Task`, or `Agent` in later versions): what it was asked, its label.
          const description = (block['input'] as { readonly description?: unknown } | null)?.description;
          if (SUBAGENT_TOOLS.has(seen.name) && typeof description === 'string' && description.trim() !== '')
            this.#subagents.set(block['id'], this.scrub(description.trim()).slice(0, 80));
        }
        out.push({ type: 'tool', name: seen.name, target: seen.target, ok: null, ...callOf(seen) });
      }
    }
    return out;
  }

  #subagent(m: Record<string, unknown>, parent: string): EngineEvent[] {
    const label = this.#subagents.get(parent) ?? this.#tools.get(parent)?.target ?? 'subagent';
    const out: EngineEvent[] = [];
    for (const block of contentOf(m)) {
      const said =
        block['type'] === 'text' && typeof block['text'] === 'string'
          ? block['text']
          : block['type'] === 'thinking' && typeof block['thinking'] === 'string'
            ? block['thinking']
            : '';
      if (said.trim() !== '') out.push({ type: 'thinking.delta', text: `\n[${label}] ${this.scrub(said.trim())}\n` });
      else if (block['type'] === 'tool_use' && typeof block['name'] === 'string') {
        // Its calls say which subagent made them (`by`): the supervisor counts each agent's repeats apart, and leaves the
        // engine's background lanes out of its loop check (2026-11-29: a nine-lane workflow's similar edits read as one
        // agent's loop, and the turn was stopped, workflow and all).
        const seen: ToolSeen = {
          name: block['name'],
          target: `${label} › ${this.scrub(targetOf(block['input']))}`,
          inputKey: this.#inputKey(block['input']),
          by: parent,
        };
        if (typeof block['id'] === 'string') this.#tools.set(block['id'], seen);
        out.push({ type: 'tool', name: seen.name, target: seen.target, ok: null, ...callOf(seen) });
      }
    }
    return out;
  }

  #toolResults(m: Record<string, unknown>): EngineEvent[] {
    // A message of the person's, echoed where Claude Code took it (`--replay-user-messages`; measured on 2.1.318,
    // 2026-11-29): the run's own message, then each one written while it worked, right after the tool result it
    // follows (or, sent during its last answer, after that answer's result, as a turn of its own).
    // A background task's notice Claude Code queued as a message (on resume, one per task the last run's end stopped,
    // each answered by a result of no model turn) is echoed too, but it is a notice, not the person's message: counted
    // as an echo, the second notice's empty result ended the turn before the message was read (2026-11-29).
    // Not only an echo: live, the queued notices come as plain user messages (`origin: { kind: 'task-notification' }`,
    // no `isReplay`), each answered by a result of no model turn, and the turn again ended on one before the message
    // was read (2026-11-29, a resume after a usage limit stopped three workflows). Any user message that is a task's
    // notice, echoed or not, is a notice.
    const origin = m['origin'];
    const fromTask =
      typeof origin === 'object' &&
      origin !== null &&
      (origin as Record<string, unknown>)['kind'] === 'task-notification';
    if (fromTask || textOf(m).trimStart().startsWith('<task-notification>')) {
      this.#noticeSinceResult = true;
      return [];
    }
    if (m['isReplay'] === true) return m['parent_tool_use_id'] == null ? [{ type: 'replayed', text: textOf(m) }] : [];
    const out: EngineEvent[] = [];
    for (const block of contentOf(m)) {
      if (block['type'] !== 'tool_result' || typeof block['tool_use_id'] !== 'string') continue;
      const seen = this.#tools.get(block['tool_use_id']);
      if (seen === undefined) continue;
      // A question shown as cards is answered by the gate with a deny that carries `(questions_shown)`: that is the
      // tool working, not failing (2026-11-28, live: the reply showed AskUserQuestion as a failed call).
      const shown = seen.name === 'AskUserQuestion' && errorTextOf(block['content']).includes('(questions_shown)');
      const ok = block['is_error'] !== true || shown;
      // A failed call's answer travels with it (2026-11-26: "The operation timed out." was dropped, so the reply showed
      // only the command and nobody could tell an unanswered approval from a hung program).
      // A failure with no text at all (a command that exits non-zero without output, such as grep with no match) still
      // says which tool failed.
      const detail = ok
        ? ''
        : this.scrub(errorTextOf(block['content'])) ||
          `${seen.name} failed and returned no text (a command that exits non-zero without output, such as grep with no match, looks like this)`;
      out.push({
        type: 'tool',
        name: seen.name,
        target: seen.target,
        ok,
        ...(detail === '' ? {} : { detail }),
        ...callOf(seen),
      });
    }
    return out;
  }

  /** The digest of a call's whole input (scrubbed first, like its target), 16 hex characters. */
  #inputKey(input: unknown): string {
    return createHash('sha256')
      .update(this.scrub(stableJson(input)))
      .digest('hex')
      .slice(0, 16);
  }

  /**
   * Books a model message when its line first shows its usage (spend tripwire research 2026-12-02: 340 lines of a
   * reply carried 120 message ids, each line repeating its message's usage exactly; summed over the ids it matched the
   * ledger token for token). A later line of the same message books only what grew. Subagents' messages too.
   */
  #step(m: Record<string, unknown>): EngineEvent[] {
    const message = m['message'];
    if (typeof message !== 'object' || message === null) return [];
    const { id, model, usage } = message as Record<string, unknown>;
    const tokens = stepTokensOf(usage);
    if (typeof id !== 'string' || tokens === null) return [];
    const before = this.#booked.get(id) ?? ZERO_STEP;
    const grew = (key: keyof StepTokens): number => Math.max(0, tokens[key] - before[key]);
    const delta: StepTokens = {
      input: grew('input'),
      output: grew('output'),
      read: grew('read'),
      write: grew('write'),
      write1h: grew('write1h'),
    };
    this.#booked.set(id, {
      input: Math.max(before.input, tokens.input),
      output: Math.max(before.output, tokens.output),
      read: Math.max(before.read, tokens.read),
      write: Math.max(before.write, tokens.write),
      write1h: Math.max(before.write1h, tokens.write1h),
    });
    if (delta.input + delta.output + delta.read + delta.write === 0) return [];
    const modelId = typeof model === 'string' ? model : this.#model;
    const entry = modelId === null ? null : servicePrice(modelId);
    const costUsd =
      entry === null
        ? null
        : costOf(entry, {
            inputTokens: delta.input,
            outputTokens: delta.output,
            cacheReadTokens: delta.read,
            cacheWriteTokens: delta.write,
            cacheWrite1hTokens: delta.write1h,
            // The message's whole prompt, not this line's growth: a long-prompt price is the request's (Haiku 5.5).
            promptTokens: tokens.input + tokens.read + tokens.write,
            inferenceGeo: inferenceGeoOf(usage),
          });
    if (costUsd !== null) this.#stepsUsd = (this.#stepsUsd ?? 0) + costUsd;
    return [
      {
        type: 'cost.step',
        modelId,
        costUsd,
        inputTokens: delta.input,
        outputTokens: delta.output,
        cacheReadTokens: delta.read,
        cacheWriteTokens: delta.write,
      },
    ];
  }

  #rateLimit(m: Record<string, unknown>): void {
    const info = m['rate_limit_info'];
    if (typeof info !== 'object' || info === null) return;
    const status = (info as Record<string, unknown>)['status'];
    if (status === 'rejected') this.#rejected = { resetsAt: resetOf((info as Record<string, unknown>)['resetsAt']) };
    else if (status === 'allowed') this.#rejected = null;
  }

  #result(m: Record<string, unknown>): EngineEvent[] {
    const notice = this.#noticeSinceResult;
    const spoke = this.#spokeSinceResult;
    const interrupted = this.#interrupted;
    this.#noticeSinceResult = false;
    this.#spokeSinceResult = false;
    this.#interrupted = false;
    // A background task's notice answered by nothing: on resume, Claude Code first reports a task the last run's end
    // stopped, with a result of no model turn (65 ms, no words), and only then answers the message. Taken as the
    // answer, it ended the turn before the message was read (2026-11-28: a reply to two answers came back empty).
    // What it states it counted (a background agent's calls that ended before it) goes with the next cost.
    if (m['is_error'] !== true && m['num_turns'] === 0 && notice && !spoke) {
      this.#carriedUsd += statedCostOf(m['model_usage_since_last_result']) ?? 0;
      return [];
    }
    // A turn that failed (`is_error`: signed out, a usage limit, an error during execution) ends the run with what the
    // CLI said ("Not logged in · Please run /login"), never as a finished turn with a zero cost.
    // The answer the person's Stop interrupted may end with an error result: that is the answer's end (below), not a
    // failure, unless the account ran out.
    if (m['is_error'] === true) {
      const said = typeof m['result'] === 'string' && m['result'].trim() !== '' ? m['result'] : 'the turn failed';
      const limit = usageLimitOf(said) ?? this.#rejected;
      if (!interrupted || limit !== null)
        return [
          {
            type: 'ended',
            reason: 'failed',
            error: this.scrub(said.slice(0, 500)),
            ...(limit === null ? {} : { limit }),
          },
        ];
    }
    const usage = typeof m['usage'] === 'object' && m['usage'] !== null ? (m['usage'] as Record<string, unknown>) : {};
    const reported =
      typeof m['total_cost_usd'] === 'number' && Number.isFinite(m['total_cost_usd']) ? m['total_cost_usd'] : null;
    // An interrupted answer's error result may say a total of 0 (a stub, not the session's): it is not counted as the
    // session's total, or the next result would count the whole session again.
    const stub =
      m['is_error'] === true && reported !== null && this.#reportedSoFar !== null && reported < this.#reportedSoFar;
    const total = stub ? null : reported;
    const costUsd = this.#ownCost(total, statedCostOf(m['model_usage_since_last_result']), usage);
    const booked = this.#stepsUsd;
    this.#stepsUsd = null;
    // `input_tokens` is only the input read fresh: with the prompt cache warm it is a handful (18 on a real turn,
    // review 2026-11-25) while tens of thousands come from `cache_read_input_tokens` and
    // `cache_creation_input_tokens`. All three are read; the ledger records the whole input and its cached parts.
    return [
      {
        type: 'cost',
        costUsd,
        inputTokens: count(usage['input_tokens']),
        outputTokens: count(usage['output_tokens']),
        cacheReadTokens: count(usage['cache_read_input_tokens']),
        cacheWriteTokens: count(usage['cache_creation_input_tokens']),
        durationMs: count(m['duration_ms']),
        modelId: this.#model,
        // Background agents still running report back as a later turn of the same message; a shell command left in
        // the background (a dev server) may never end, so it does not hold the turn.
        ...(this.backgroundAgents() > 0 ? { more: true } : {}),
        ...(booked === null ? {} : { bookedUsd: booked }),
      },
    ];
  }

  /**
   * One result's own cost (2026-11-30: a resumed run's first result was recorded with the whole session's restored
   * total, ./claude-restore.ts). First what the CLI states it counted since its
   * previous result (`model_usage_since_last_result`, 2.1.318 and later: "sum it over a conversation's results instead
   * of subtracting modelUsage totals … whatever a resume or a kill does to modelUsage"); else the growth of its
   * cumulative `total_cost_usd` over the last one, from the total it restored. A figure that went down (a /clear, a new
   * session) counts from zero. A resumed run whose restored total is unknown: its first result's total holds the earlier
   * turns too, so it costs 0 when it sent nothing (no tokens) and is unreported (null) otherwise. A result of no
   * main-loop tokens is not free by itself: `usage` leaves out subagent, classifier and title calls (live, 2026-11-28:
   * $0.44 of them on a result of 0 tokens), so where the cost is known it is kept.
   */
  #ownCost(total: number | null, stated: number | null, usage: Record<string, unknown>): number | null {
    const before = this.#reportedSoFar;
    if (total !== null) this.#reportedSoFar = total;
    const carried = this.#carriedUsd;
    this.#carriedUsd = 0;
    if (stated !== null) return stated + carried;
    if (total === null) return null;
    if (before === null) return sentNothing(usage) ? 0 : null;
    return total >= before ? total - before : total;
  }
}

/**
 * What a result states it counted since the previous one: the sum of `model_usage_since_last_result`'s `costUSD`s (0
 * when it is empty). Null when the CLI did not state it, or stated a model without a finite cost.
 */
function statedCostOf(value: unknown): number | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  let sum = 0;
  for (const model of Object.values(value as Record<string, unknown>)) {
    const cost = typeof model === 'object' && model !== null ? (model as { costUSD?: unknown }).costUSD : undefined;
    if (typeof cost !== 'number' || !Number.isFinite(cost) || cost < 0) return null;
    sum += cost;
  }
  return sum;
}

/** A result whose usage shows no token at all, in or out, fresh or cached: its main loop sent nothing. */
function sentNothing(usage: Record<string, unknown>): boolean {
  const zero = (key: string, required: boolean): boolean =>
    usage[key] === 0 || (!required && (usage[key] === undefined || usage[key] === null));
  return (
    zero('input_tokens', true) &&
    zero('output_tokens', true) &&
    zero('cache_read_input_tokens', false) &&
    zero('cache_creation_input_tokens', false)
  );
}

function contentOf(m: Record<string, unknown>): Record<string, unknown>[] {
  const message = m['message'];
  if (typeof message !== 'object' || message === null) return [];
  const content = (message as Record<string, unknown>)['content'];
  if (!Array.isArray(content)) return [];
  return content.filter((block): block is Record<string, unknown> => typeof block === 'object' && block !== null);
}

/** A message's words: its text blocks joined (or its content, when it is one string). */
function textOf(m: Record<string, unknown>): string {
  const message = m['message'];
  const content =
    typeof message === 'object' && message !== null ? (message as Record<string, unknown>)['content'] : '';
  if (typeof content === 'string') return content;
  return contentOf(m)
    .flatMap((block) => (block['type'] === 'text' && typeof block['text'] === 'string' ? [block['text']] : []))
    .join('\n');
}

const count = (value: unknown): number | null =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null;

/** Epoch seconds (or milliseconds) as an ISO time; null when it is not a time. */
function resetOf(value: unknown): string | null {
  const n = typeof value === 'number' ? value : typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : NaN;
  if (!Number.isFinite(n) || n <= 0) return null;
  return new Date(n < 1e12 ? n * 1000 : n).toISOString();
}

/**
 * Whether a failed result is the account's usage limit, and when it resets if the text says (`…|<epoch>`). A rate limit
 * of the vendor's API ("429", "overloaded") is not running out: that is a passing error, said as one.
 */
export function usageLimitOf(said: string, now: Date = new Date()): { readonly resetsAt: string | null } | null {
  if (
    !/usage limit|hit your (usage |weekly )?limit|limit reached|out of (extra )?usage|session limit|weekly limit/i.test(
      said,
    )
  )
    return null;
  const epoch = /\|(\d{10,13})\b/.exec(said)?.[1];
  return { resetsAt: epoch === undefined ? wordedResetOf(said, now) : resetOf(epoch) };
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'] as const;
/** `resets 1am (UTC)`, `resets 6:59pm (America/Chicago)`, `resets Dec 13, 2pm (UTC)`, `resets Jan 2 at 9am`. */
const WORDED_RESET =
  /\bresets\s+(?:on\s+)?(?:(?<month>jan|feb|mar|apr|may|jun|jul|aug|sept?|oct|nov|dec)[a-z]*\.?\s+(?<day>\d{1,2})(?:st|nd|rd|th)?,?\s+(?:at\s+)?)?(?<hour>\d{1,2})(?::(?<minute>\d{2}))?\s*(?<half>am|pm)\b(?:\s*\((?<zone>[^)]+)\))?/i;

/** The wall-clock parts of `at` in `zone`, or null for a zone this runtime does not know. */
function partsIn(
  at: number,
  zone: string,
): { y: number; mo: number; d: number; h: number; mi: number; s: number } | null {
  let format: Intl.DateTimeFormat;
  try {
    format = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    });
  } catch {
    return null;
  }
  const part = (type: string): number => Number(format.formatToParts(at).find((p) => p.type === type)?.value ?? NaN);
  return {
    y: part('year'),
    mo: part('month') - 1,
    d: part('day'),
    h: part('hour') % 24,
    mi: part('minute'),
    s: part('second'),
  };
}

/** The instant whose wall clock in `zone` is the given one (two passes settle a daylight-saving offset). */
function zonedTime(y: number, mo: number, d: number, h: number, mi: number, zone: string): number | null {
  const wall = Date.UTC(y, mo, d, h, mi);
  let at = wall;
  for (let pass = 0; pass < 2; pass += 1) {
    const p = partsIn(at, zone);
    if (p === null) return null;
    at = wall - (Date.UTC(p.y, p.mo, p.d, p.h, p.mi, p.s) - Math.floor(at / 1000) * 1000);
  }
  return at;
}

/**
 * A reset said in words (2026-12-11: Claude said "resets 1am (UTC)" and the app showed its one-hour guess
 * instead): the next such time after `now` in the named zone (UTC when none is named), or that date's. Null when the
 * words name no time or an unknown zone.
 */
export function wordedResetOf(said: string, now: Date): string | null {
  const groups = WORDED_RESET.exec(said)?.groups;
  if (groups === undefined) return null;
  const zone = (groups['zone'] ?? 'UTC').trim();
  const twelve = Number(groups['hour']);
  const minute = Number(groups['minute'] ?? '0');
  if (twelve < 1 || twelve > 12 || minute > 59) return null;
  const hour = (twelve % 12) + ((groups['half'] ?? '').toLowerCase() === 'pm' ? 12 : 0);
  const today = partsIn(now.getTime(), zone);
  if (today === null) return null;
  const monthWord = groups['month']?.toLowerCase().slice(0, 3);
  if (monthWord !== undefined) {
    const month = MONTHS.indexOf(monthWord as (typeof MONTHS)[number]);
    const day = Number(groups['day']);
    let at = zonedTime(today.y, month, day, hour, minute, zone);
    // A date already well past this year is next year's ("Jan 2" said on Dec 30).
    if (at !== null && at < now.getTime() - 86_400_000) at = zonedTime(today.y + 1, month, day, hour, minute, zone);
    return at === null ? null : new Date(at).toISOString();
  }
  let at = zonedTime(today.y, today.mo, today.d, hour, minute, zone);
  if (at !== null && at <= now.getTime()) at = zonedTime(today.y, today.mo, today.d + 1, hour, minute, zone);
  return at === null ? null : new Date(at).toISOString();
}
