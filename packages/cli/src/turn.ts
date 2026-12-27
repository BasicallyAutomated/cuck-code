/**
 * One agent turn, the same for the terminal UI and headless runs: send the prompt, stream the reply, run each tool
 * request on the local host (the SDK's `runAgentTurn`), and record what happened in order — text and parts
 * interleaved as they arrived (a reply says something, shows a plan, reads, says more, edits…), the live output
 * of the command running now, the agent's steps.
 *
 * It ends `completed`, `stopped` (Ctrl+C), `error` (the server or the network), `max-turns` (`--max-turns` agent
 * steps reached: the turn is stopped) or `permission` (headless `ask` mode met an action nobody could approve: the
 * turn is stopped before it runs).
 */
import {
  runAgentTurn,
  type ApiErrorBody,
  type CodeEffort,
  type Message,
  type MessagePart,
  type MessageUsage,
  type SdkClient,
  type StreamLifecycleEvent,
} from '../../sdk/src/index.ts';
import type { CallEvent } from '../../tool-host/src/protocol/tools.ts';
import type { PermissionRequest } from '../../tool-host/src/protocol/permissions.ts';
import type { LocalHost } from './host.ts';

export type TimelineItem =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'part'; readonly index: number }
  /** Something the user decided or the CLI did during the turn (a permission answer). */
  | { readonly kind: 'note'; readonly text: string };

export type TurnEnd = 'completed' | 'stopped' | 'error' | 'max-turns' | 'permission';

export interface TurnSnapshot {
  readonly prompt: string;
  /** Text and parts in arrival order (a part is shown by index: it updates in place). */
  readonly items: readonly TimelineItem[];
  readonly parts: readonly (MessagePart | undefined)[];
  /** The reply's whole text (markdown). */
  readonly text: string;
  /** Output of the command running now (cleared when it ends). */
  readonly liveOutput: string;
  /** Tool requests so far (what `--max-turns` counts). */
  readonly steps: number;
  readonly status: 'running' | TurnEnd;
  readonly error: ApiErrorBody | null;
  readonly usage: MessageUsage | null;
  readonly message: Message | null;
  /** Headless: the action that needed a permission nobody could give. */
  readonly permissionNeeded: PermissionRequest | null;
  /** Interactive: the question the person is being asked now, and the part it holds up (null: none). */
  readonly asking: PermissionRequest | null;
  readonly askingIndex: number | null;
  /**
   * The exact command line a command part runs, by part index, when the host asked about a different line than the
   * agent named (the agent says `pnpm test`, the host resolves and asks about the real `node …` line).
   */
  readonly commandLines: Readonly<Record<number, string>>;
  readonly startedAt: number;
  readonly endedAt: number | null;
}

const LIVE_OUTPUT_CHARS = 4_000;

/** Records one turn's events into a snapshot; listeners hear every change (the UI re-renders, headless prints). */
export class TurnRecorder {
  #snapshot: TurnSnapshot;
  readonly #listeners = new Set<(snapshot: TurnSnapshot) => void>();
  /** Each tool request's call by its id: the permission prompt shows an edit's change from it. */
  readonly #calls = new Map<string, { readonly tool: string; readonly input: unknown }>();

  constructor(prompt: string, now: number = Date.now()) {
    this.#snapshot = {
      prompt,
      items: [],
      parts: [],
      text: '',
      liveOutput: '',
      steps: 0,
      status: 'running',
      error: null,
      usage: null,
      message: null,
      permissionNeeded: null,
      asking: null,
      askingIndex: null,
      commandLines: {},
      startedAt: now,
      endedAt: null,
    };
  }

  get snapshot(): TurnSnapshot {
    return this.#snapshot;
  }

  /** A tool request of this turn by its call id (null: none seen). */
  call(id: string): { readonly tool: string; readonly input: unknown } | null {
    return this.#calls.get(id) ?? null;
  }

  subscribe(listener: (snapshot: TurnSnapshot) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #set(patch: Partial<TurnSnapshot>): void {
    this.#snapshot = { ...this.#snapshot, ...patch };
    for (const listener of this.#listeners) listener(this.#snapshot);
  }

  text(delta: string): void {
    const items = [...this.#snapshot.items];
    const last = items.at(-1);
    if (last?.kind === 'text') items[items.length - 1] = { kind: 'text', text: last.text + delta };
    else items.push({ kind: 'text', text: delta.replace(/^\n+/, '') });
    this.#set({ items, text: this.#snapshot.text + delta });
  }

  event(event: StreamLifecycleEvent): void {
    switch (event.type) {
      case 'message.part': {
        const parts = [...this.#snapshot.parts];
        const isNew = parts[event.index] === undefined;
        parts[event.index] = event.part;
        const ended = event.part.type === 'command' && event.part.status !== 'running';
        // A stretch of the reply's words marks where its deltas go (src/api/contract/stream.ts): they are its text
        // items already, in the order they came, so the part is not an item of its own.
        const item = isNew && event.part.type !== 'text';
        this.#set({
          parts,
          ...(item ? { items: [...this.#snapshot.items, { kind: 'part', index: event.index }] } : {}),
          ...(ended ? { liveOutput: '' } : {}),
        });
        return;
      }
      case 'tool.request':
        this.#calls.set(event.call.id, { tool: event.call.tool, input: event.call.input });
        this.#set({ steps: this.#snapshot.steps + 1 });
        return;
      case 'message.completed':
      case 'message.stopped':
        this.#set({ message: event.message, usage: event.message.usage ?? null });
        return;
      case 'message.error':
        this.#set({ error: event.error });
        return;
      case 'message.accepted':
      case 'message.created':
        return;
    }
  }

  toolEvent(event: CallEvent): void {
    if (event.kind !== 'output') return;
    const output = (this.#snapshot.liveOutput + event.data).slice(-LIVE_OUTPUT_CHARS);
    this.#set({ liveOutput: output });
  }

  note(text: string): void {
    this.#set({ items: [...this.#snapshot.items, { kind: 'note', text }] });
  }

  /**
   * The host asks the person: an edit holds up its pending edit part, a command the command part running now
   * (whose line becomes the one asked about).
   */
  ask(request: PermissionRequest): void {
    const { parts } = this.#snapshot;
    let index: number | null = null;
    for (let at = parts.length - 1; at >= 0; at -= 1) {
      const part = parts[at];
      if (request.category === 'edit' && part?.type === 'file_edit' && part.status === 'pending') {
        if (part.path === request.target) index = at;
      } else if (
        request.category !== 'edit' &&
        part?.type === 'command' &&
        (part.status === 'running' || part.status === 'pending')
      ) {
        index = at;
      }
      if (index !== null) break;
    }
    const part = index === null ? undefined : parts[index];
    const commandLines =
      index !== null && part?.type === 'command' && part.command !== request.target
        ? { ...this.#snapshot.commandLines, [index]: request.target }
        : this.#snapshot.commandLines;
    this.#set({ asking: request, askingIndex: index, commandLines });
  }

  /** The person answered (a session-wide allowance is noted: it changes what later steps may do). */
  answer(note: string | null): void {
    const { items, askingIndex } = this.#snapshot;
    if (note === null) {
      this.#set({ asking: null, askingIndex: null });
      return;
    }
    // The note goes just before the step it allowed (it reads first, and that step is not printed yet).
    const at = items.findIndex((item) => item.kind === 'part' && item.index === askingIndex);
    const noted: TimelineItem = { kind: 'note', text: note };
    const next = at === -1 ? [...items, noted] : [...items.slice(0, at), noted, ...items.slice(at)];
    this.#set({ asking: null, askingIndex: null, items: next });
  }

  needPermission(request: PermissionRequest): void {
    this.#set({ permissionNeeded: request });
  }

  end(status: TurnEnd, error: ApiErrorBody | null = this.#snapshot.error, now: number = Date.now()): void {
    this.#set({ status, error, liveOutput: '', endedAt: now });
  }
}

export interface DriveTurnOptions {
  readonly client: SdkClient;
  readonly sessionId: string;
  readonly prompt: string;
  /** What is sent when it is not the prompt itself (the standing instructions on top, ./features/standing.ts). */
  readonly content?: string;
  readonly local: LocalHost;
  readonly recorder: TurnRecorder;
  readonly modelId?: string | null;
  /** `/effort` (A2.17); null: the router's choice. */
  readonly effort?: CodeEffort | null;
  readonly maxTurns?: number | null;
  /** Ctrl+C. */
  readonly signal?: AbortSignal;
  /** Headless: no one to ask — a question stops the turn (`permission`). */
  readonly headless?: boolean;
  /** Every raw event as well (stream-json). */
  readonly onEvent?: (event: StreamLifecycleEvent) => void;
  readonly onText?: (delta: string) => void;
  readonly onToolEvent?: (callId: string, event: CallEvent) => void;
}

/** Runs one turn to its end; never throws for the turn's own failures (they end it `error`). */
export async function driveTurn(options: DriveTurnOptions): Promise<TurnSnapshot> {
  const { recorder, local } = options;
  const stop = new AbortController();
  /** Why the turn was stopped (set by Ctrl+C, --max-turns or a headless question; first one wins). */
  const stopped: { reason: TurnEnd | null } = { reason: null };
  const end = (why: TurnEnd) => {
    stopped.reason ??= why;
    stop.abort();
  };
  const onAbort = () => {
    end('stopped');
  };
  options.signal?.addEventListener('abort', onAbort, { once: true });
  if (options.signal?.aborted === true) end('stopped');
  if (options.headless === true) {
    local.setController((request) => {
      recorder.needPermission(request);
      end('permission');
      return Promise.resolve('deny');
    });
  }
  try {
    // Stopped before it started (Ctrl+C while the engine was still starting): no message is sent. Sent anyway, the
    // stop below never reaches it (an abort listener added after the abort does not fire), and a headless run waited
    // on the model for good (pty.test.ts, t2 2026-11-19).
    if (stop.signal.aborted) {
      recorder.end(stopped.reason ?? 'stopped');
      return recorder.snapshot;
    }
    const outcome = await runAgentTurn(options.client, {
      sessionId: options.sessionId,
      content: options.content ?? options.prompt,
      toolHost: local.tools,
      signal: stop.signal,
      ...(options.modelId === null || options.modelId === undefined ? {} : { modelId: options.modelId }),
      ...(options.effort === null || options.effort === undefined ? {} : { effort: options.effort }),
      onText: (delta) => {
        recorder.text(delta);
        options.onText?.(delta);
      },
      onEvent: (event) => {
        recorder.event(event);
        options.onEvent?.(event);
        if (event.type === 'tool.request' && options.maxTurns != null && recorder.snapshot.steps > options.maxTurns) {
          end('max-turns');
        }
      },
      onToolEvent: (callId, event) => {
        recorder.toolEvent(event);
        options.onToolEvent?.(callId, event);
      },
    });
    if (outcome.kind === 'error') recorder.end(stopped.reason ?? 'error', outcome.error);
    else {
      recorder.event({
        type: outcome.kind === 'completed' ? 'message.completed' : 'message.stopped',
        message: outcome.message,
      });
      recorder.end(stopped.reason ?? (outcome.kind === 'completed' ? 'completed' : 'stopped'));
    }
  } catch (error) {
    recorder.end(stopped.reason ?? 'error', {
      code: 'unknown',
      message: error instanceof Error ? error.message : String(error),
      retryable: false,
      requestId: '',
    });
  } finally {
    options.signal?.removeEventListener('abort', onAbort);
    if (options.headless === true) local.setController(undefined);
  }
  return recorder.snapshot;
}
