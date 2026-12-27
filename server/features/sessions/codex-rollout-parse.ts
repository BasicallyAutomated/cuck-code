/**
 * Codex's own session file, read (pure; ./codex-rollouts.ts does the files and the database). Codex writes one JSON
 * line per event to `$CODEX_HOME/sessions/YYYY/MM/DD/rollout-<time>-<thread id>.jsonl`, each `{ timestamp, type,
 * payload }` (measured on 0.171.0, 2026-11-29; the fixture ../engines/testing/codex/rollout-0.171.0.jsonl):
 *
 *   session_meta   the thread's id, working folder (`cwd`), Codex version and git state: the first line
 *   turn_context   one per turn: its folder, model and policies
 *   response_item  what the model saw and said, in the Responses API's own item shapes: `message` (role `user`,
 *                  `assistant` or `developer`), `function_call` / `custom_tool_call` / `local_shell_call` and their
 *                  outputs, `reasoning`, and the hosted tools' own calls (`web_search_call`, …)
 *   compacted      the conversation as Codex summarized it when its context filled (`payload.message`)
 *   event_msg      what the app saw: `task_started`, `task_complete` (a turn's end, by `turn_id`), `token_count`, …
 *
 * A TURN starts at a person's words and ends at its `task_complete`. Codex puts its own context into the
 * conversation as user messages too (the environment, AGENTS.md, skills): those are told apart by the
 * `content_item_kinds` Codex records with a message (`user.text` is the person's), or, in a file older than that, by
 * the tag they open with. A message the person sent while Codex worked (steered in) carries the same `turn_id` and
 * joins that turn's words. Each tool's output is cut to `OUTPUT_CHARS`, words to `TEXT_CHARS`, as Claude Code's are
 * (./claude-transcript-parse.ts), and the turns are the same shape, so they are saved the same way.
 *
 * Nothing with words is dropped for want of a shape (2026-12-01: what cannot be mapped comes as plain text): a
 * hosted tool's call (`<name>_call`) is a call named `<name>`; a `compacted` summary and an item of a type this
 * reader does not know that holds words are a model step's plain text, marked with what they were. Left out, as
 * Claude Code's transfer leaves them out: `reasoning` (the model's thinking), Codex's own context (developer
 * messages, the environment), and what the app recorded about the run (`event_msg`, token counts).
 *
 * Read from a byte offset: only whole lines count, and the last turn counts only once it has ended (its
 * `task_complete`, or the file has been quiet long enough), so the next read starts where the unfinished turn starts.
 */
import type { Step, StepToolCall } from '@cuckcode/agent-runtime';
import {
  OUTPUT_CHARS,
  TEXT_CHARS,
  turnIdOf,
  type TranscriptIdle,
  type TranscriptTurn,
} from './claude-transcript-parse.ts';

export interface RolloutRead {
  /** The working folder the thread ran in (its `session_meta`, else a turn's), or null. */
  readonly cwd: string | null;
  /** Codex's own thread id (`session_meta.id`), or null when the read did not reach it. */
  readonly threadId: string | null;
  /** The Codex version that wrote it, when it said. */
  readonly cliVersion: string | null;
  readonly turns: readonly TranscriptTurn[];
  readonly nextOffset: number;
}

type Json = Record<string, unknown>;
const record = (value: unknown): Json | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Json) : null;
const text = (value: unknown): string => (typeof value === 'string' ? value : '');
const cut = (value: string, max: number): string => (value.length <= max ? value : `${value.slice(0, max)}… (cut)`);

/** The tags Codex's own context opens with, in a file that does not say which messages are the person's. */
const OWN_CONTEXT =
  /^\s*(<environment_context>|<user_instructions>|<skills_instructions>|<permissions instructions>|<developer_instructions>|<turn_aborted>|<user_shell_command>|<collaboration_mode>|# AGENTS\.md instructions)/;

/** The words of a message's content parts (`input_text`, `output_text`, `text`). */
function wordsOf(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((part) => {
      const p = record(part);
      return p === null ? '' : text(p['text']);
    })
    .filter((part) => part !== '')
    .join('\n');
}

/** Whether a user message is the person's own words (not context Codex put there). */
function isPersonsWords(payload: Json, words: string): boolean {
  const kinds = record(payload['internal_chat_message_metadata_passthrough'])?.['content_item_kinds'];
  if (Array.isArray(kinds)) return kinds.some((kind) => typeof kind === 'string' && kind.startsWith('user.'));
  return !OWN_CONTEXT.test(words);
}

/** A tool call's name as a run of the Codex engine names it (./../engines/codex-events.ts): a shell call is `shell`. */
function toolName(payload: Json): string {
  const name = text(payload['name']);
  if (payload['type'] === 'local_shell_call' || name === 'exec_command' || name === 'shell' || name === 'local_shell')
    return 'shell';
  const type = text(payload['type']);
  if (name === '' && type.endsWith('_call') && !KNOWN_ITEMS.has(type)) return type.slice(0, -'_call'.length);
  const namespace = text(payload['namespace']);
  return namespace === '' || name.startsWith(namespace) ? name || 'tool' : `${namespace}${name}`;
}

function inputOf(payload: Json): unknown {
  if (payload['type'] === 'local_shell_call') return record(payload['action']) ?? {};
  if (payload['arguments'] === undefined && payload['input'] === undefined && record(payload['action']) !== null)
    return payload['action'];
  const raw = payload['arguments'] ?? payload['input'];
  if (typeof raw !== 'string') return raw ?? {};
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return { input: raw };
  }
}

/** Response items read above, or deliberately left out (thinking; snapshots and encrypted compactions hold no words). */
const KNOWN_ITEMS = new Set([
  'message',
  'function_call',
  'custom_tool_call',
  'local_shell_call',
  'function_call_output',
  'custom_tool_call_output',
  'reasoning',
  'ghost_snapshot',
  'compaction',
]);

/** The words an item of a type this reader does not know holds (its content's, or its own `text` / `message`). */
function looseWordsOf(payload: Json): string {
  return (wordsOf(payload['content']) || text(payload['text']) || text(payload['message'])).trim();
}

/** A tool output that says it failed (a command's non-zero exit, a refusal). */
const FAILED_OUTPUT = /exited with code [1-9]|rejected by user|aborted by user|declined by (the )?user/i;

function outputOf(payload: Json): string {
  const output = payload['output'];
  if (typeof output === 'string') return output;
  const body = record(output);
  if (body !== null) return text(body['content']) || wordsOf(body['content']);
  return wordsOf(output);
}

interface Building {
  readonly id: string;
  readonly codexTurn: string | null;
  input: string;
  readonly startByte: number;
  readonly startedAt: number;
  endedAt: number;
  readonly steps: Step[];
  /** The model step the next tool calls join (an assistant message and its calls are separate items). */
  open: { readonly index: number } | null;
}

/**
 * Reads `bytes` (the file from `offset` on). `now`: the time a line without one is given. `atEnd`: the bytes reach
 * the file's end (a read window that stops mid-file never closes its last turn).
 */
export function readRollout(
  bytes: Buffer,
  offset: number,
  idle: TranscriptIdle,
  now: number,
  atEnd = true,
): RolloutRead {
  let cwd: string | null = null;
  let threadId: string | null = null;
  let cliVersion: string | null = null;
  let model: string | null = null;
  const done: TranscriptTurn[] = [];
  const calls = new Map<string, StepToolCall>();
  let current: Building | null = null;
  /** Plain text met before any turn (a summary at the file's start): the next turn's first step. */
  const pending: string[] = [];
  const plain = (words: string, at: number): void => {
    if (current === null) {
      pending.push(words);
      return;
    }
    current.steps.push({
      kind: 'model',
      index: current.steps.length,
      text: cut(words, TEXT_CHARS),
      toolCalls: [],
      stopReason: 'end_turn',
      modelId: model,
      tier: null,
    });
    current.open = null;
    current.endedAt = at;
  };
  let position = 0;
  let wholeEnd = 0;
  const finish = (turn: Building): void => {
    done.push({ id: turn.id, input: turn.input, steps: turn.steps, startedAt: turn.startedAt, endedAt: turn.endedAt });
  };
  while (position < bytes.length) {
    const newline = bytes.indexOf(0x0a, position);
    if (newline === -1) break; // a line still being written
    const start = position;
    position = newline + 1;
    wholeEnd = position;
    let line: Json | null;
    try {
      line = record(JSON.parse(bytes.subarray(start, newline).toString('utf8')));
    } catch {
      line = null;
    }
    const payload = record(line?.['payload']);
    if (line === null || payload === null) continue;
    const at = Number.isFinite(Date.parse(text(line['timestamp']))) ? Date.parse(text(line['timestamp'])) : now;
    switch (line['type']) {
      case 'session_meta':
        threadId ??= text(payload['id']) || null;
        cwd ??= text(payload['cwd']) || null;
        cliVersion ??= text(payload['cli_version']) || null;
        continue;
      case 'turn_context':
        cwd ??= text(payload['cwd']) || null;
        model = text(payload['model']) || model;
        continue;
      case 'event_msg': {
        const kind = payload['type'];
        if ((kind === 'task_complete' || kind === 'turn_aborted') && current !== null) {
          const turnId = text(payload['turn_id']);
          if (turnId === '' || current.codexTurn === null || turnId === current.codexTurn) {
            current.endedAt = at;
            finish(current);
            current = null;
          }
        }
        continue;
      }
      case 'compacted': {
        const summary = text(payload['message']).trim();
        if (summary !== '') plain(`[Codex compacted the conversation; its summary:]\n${summary}`, at);
        continue;
      }
      case 'response_item':
        break;
      default:
        continue;
    }
    const type = payload['type'];
    if (type === 'message' && payload['role'] === 'user') {
      const words = wordsOf(payload['content']).trim();
      if (words === '' || !isPersonsWords(payload, words)) continue;
      const codexTurn = text(record(payload['internal_chat_message_metadata_passthrough'])?.['turn_id']) || null;
      // Steered in: the same turn, more of the person's words.
      if (current !== null && codexTurn !== null && codexTurn === current.codexTurn) {
        current.input = cut(`${current.input}\n\n${words}`, TEXT_CHARS);
        current.endedAt = at;
        continue;
      }
      if (current !== null) finish(current);
      current = {
        id: turnIdOf(`codex-turn:${codexTurn ?? String(offset + start)}:${threadId ?? ''}`),
        codexTurn,
        input: cut(words, TEXT_CHARS),
        startByte: offset + start,
        startedAt: at,
        endedAt: at,
        steps: [],
        open: null,
      };
      if (pending.length > 0) plain(pending.splice(0).join('\n\n'), at);
      continue;
    }
    if (current === null) continue;
    if (type === 'message' && payload['role'] === 'assistant') {
      const words = wordsOf(payload['content']);
      if (words === '') continue;
      current.steps.push({
        kind: 'model',
        index: current.steps.length,
        text: cut(words, TEXT_CHARS),
        toolCalls: [],
        stopReason: 'end_turn',
        modelId: model,
        tier: null,
      });
      current.open = { index: current.steps.length - 1 };
      current.endedAt = at;
      continue;
    }
    const hosted = typeof type === 'string' && type.endsWith('_call') && !KNOWN_ITEMS.has(type);
    if (type === 'function_call' || type === 'custom_tool_call' || type === 'local_shell_call' || hosted) {
      const call: StepToolCall = {
        id: text(payload['call_id']) || text(payload['id']) || `call_${String(start)}`,
        name: toolName(payload),
        input: inputOf(payload),
      };
      calls.set(call.id, call);
      const open = current.open === null ? undefined : current.steps[current.open.index];
      if (open?.kind === 'model') {
        current.steps[open.index] = { ...open, toolCalls: [...open.toolCalls, call], stopReason: 'tool_use' };
      } else {
        current.steps.push({
          kind: 'model',
          index: current.steps.length,
          text: '',
          toolCalls: [call],
          stopReason: 'tool_use',
          modelId: model,
          tier: null,
        });
        current.open = { index: current.steps.length - 1 };
      }
      current.endedAt = at;
      continue;
    }
    if (type === 'function_call_output' || type === 'custom_tool_call_output') {
      const call = calls.get(text(payload['call_id']));
      if (call === undefined) continue;
      const output = cut(outputOf(payload), OUTPUT_CHARS);
      current.steps.push({
        kind: 'tool',
        index: current.steps.length,
        call,
        outcome: FAILED_OUTPUT.test(output)
          ? { ok: false, reason: 'failed', message: output }
          : { ok: true, value: output },
        decision: 'host',
        durationMs: 0,
      });
      current.open = null;
      current.endedAt = at;
      continue;
    }
    // A type this reader does not know: its words, as plain text marked with what it was.
    if (typeof type === 'string' && !KNOWN_ITEMS.has(type) && !type.endsWith('_output')) {
      const words = looseWordsOf(payload);
      if (words !== '') plain(`[Codex ${type}]\n${words}`, at);
    }
  }
  if (current === null) return { cwd, threadId, cliVersion, turns: done, nextOffset: offset + wholeEnd };
  if (atEnd && idle === 'quiet') {
    finish(current);
    return { cwd, threadId, cliVersion, turns: done, nextOffset: offset + wholeEnd };
  }
  return { cwd, threadId, cliVersion, turns: done, nextOffset: current.startByte };
}

/** A rollout's head: its thread, folder and start, read from its first line (`session_meta`), or null. */
export function rolloutHead(
  firstLine: string,
): { readonly threadId: string; readonly cwd: string | null; readonly startedAt: string | null } | null {
  let line: Json | null;
  try {
    line = record(JSON.parse(firstLine));
  } catch {
    return null;
  }
  const payload = record(line?.['payload']);
  if (line?.['type'] !== 'session_meta' || payload === null) return null;
  const threadId = text(payload['id']);
  if (threadId === '') return null;
  return {
    threadId,
    cwd: text(payload['cwd']) || null,
    startedAt: text(payload['timestamp']) || text(line['timestamp']) || null,
  };
}
