/**
 * Outside engines (A4e.4 Claude Code, A4e.9 OpenCode): another agent program runs a session in its own process while
 * the runtime relays the person's messages, its permission prompts and the cost it reports. The engine's own tools
 * act on the session's folder; its permission prompts go through the same gate and the person. Contract only: the
 * engine adapters are lane cc42's.
 */
import type { LedgerContext, Mode, PersonDecision } from '../types.ts';

export const EXTERNAL_ENGINES = ['claude-code', 'opencode', 'codex'] as const;
export type ExternalEngineKind = (typeof EXTERNAL_ENGINES)[number];

export interface EngineStart {
  readonly engine: ExternalEngineKind;
  readonly sessionId: string;
  /** The folder it works in (a sandbox's or a lease's), never the hub's own. */
  readonly root: string;
  readonly mode: Mode;
  /** The account the project bills (A4e.5); the adapter signs the engine in with it, never another. */
  readonly accountId: string | null;
  readonly modelId: string | null;
  /**
   * The person's effort for this message (the composer's picker): Claude Code takes it as `--effort` (low, medium,
   * high, xhigh, max). Absent or null: the engine's own default. 2026-11-28: a Claude Code session must honour it.
   */
  readonly effort?: EngineEffort | null;
  /**
   * Ultracode for this run (the session's switch): Claude Code plans a multi-agent workflow for each substantive task.
   * Absent or false: off. An engine without it ignores it.
   */
  readonly ultracode?: boolean;
  readonly ledger: LedgerContext;
  /** The engine's own session to continue, when resuming. */
  readonly resumeId: string | null;
  /**
   * A rewound conversation (Claude Code's `--resume-session-at` with `--fork-session`): `resumeId` is continued only
   * through this entry of its transcript, as a new session of the engine's (its id comes back as `started`). Absent:
   * all of it. An engine without it ignores it (its caller starts it fresh instead).
   */
  readonly resumeAt?: string;
  /**
   * A folder the engine keeps its own state in between runs (OpenCode's data, state and cache: its sessions, so a
   * later run resumes `resumeId`). Absent: a fresh folder per run, removed with it (nothing to resume).
   */
  readonly stateDir?: string;
  /**
   * The engine's provider settings for this run (OpenCode's `provider` config: the person's own model server as an
   * OpenAI-compatible provider, with its base URL). Never a key: keys reach the engine in its environment only.
   */
  readonly providerConfig?: Readonly<Record<string, unknown>>;
}

/** The effort levels a person can pick (the same five as a native session's). */
export type EngineEffort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

/**
 * The effort an outside engine (Claude Code, Codex, OpenCode) runs a chat's effort at: none has no such level there
 * (2026-12-11), so it runs as low.
 */
export const engineEffort = (effort: EngineEffort | 'none'): EngineEffort => (effort === 'none' ? 'low' : effort);

/** One question an engine asks (Claude Code's `AskUserQuestion` item): its words, its choices, one or several. */
export interface EngineQuestion {
  readonly question: string;
  readonly header: string;
  readonly options: readonly { readonly label: string; readonly description: string | null }[];
  readonly multiple: boolean;
}

/** What an engine tells the runtime while it works. */
export type EngineEvent =
  /** `modelId`: the model the engine says it runs on (Claude Code's `init`), when it says. */
  | { readonly type: 'started'; readonly engineSessionId: string; readonly modelId?: string | null }
  | { readonly type: 'text.delta'; readonly text: string }
  /**
   * The engine took one of the person's messages into its conversation (Claude Code's `--replay-user-messages`
   * echo, at the point it read it): the run's own message first, then each message sent while it worked (steering),
   * in the order they were sent. `text`: the message's words as the engine echoed them.
   */
  | { readonly type: 'replayed'; readonly text: string }
  /** The engine's reasoning (Claude Code's `thinking` blocks), whole blocks or deltas as it sends them. */
  | { readonly type: 'thinking.delta'; readonly text: string }
  | {
      readonly type: 'tool';
      readonly name: string;
      readonly target: string;
      readonly ok: boolean | null;
      /** A failed call: what the tool answered (scrubbed, cut), so the reply says why and not only what. */
      readonly detail?: string;
      /** Made by one of the engine's own subagents: the id of the call that started it (the step's `by`). */
      readonly by?: string;
      /** A digest of the call's whole input (`target` is one line of it): the step's `inputKey`. */
      readonly inputKey?: string;
    }
  | {
      readonly type: 'permission';
      readonly requestId: string;
      readonly tool: string;
      /** One line: the file, the command line. */
      readonly target: string;
      /** The engine asks to leave plan mode with this plan (Claude Code's `ExitPlanMode`): the card shows it whole. */
      readonly plan?: string;
    }
  /**
   * The engine asks the person questions (Claude Code's `AskUserQuestion`): each becomes a question card, the engine
   * is told to end its turn, and the person's answer is their next message (as a native `ask_user`).
   */
  | {
      readonly type: 'question';
      readonly requestId: string;
      readonly questions: readonly EngineQuestion[];
    }
  | {
      readonly type: 'cost';
      /** What the engine itself reports (the ledger records it as reported, not measured). */
      readonly costUsd: number | null;
      /** Input the engine did NOT read from a cache (Anthropic's `input_tokens`: 18 on a turn that read 40k cached). */
      readonly inputTokens: number | null;
      readonly outputTokens: number | null;
      /** Input read from the prompt cache, and written to it; absent when the engine says nothing. */
      readonly cacheReadTokens?: number | null;
      readonly cacheWriteTokens?: number | null;
      /** How long the turn took, by the engine's own clock (Claude Code's `duration_ms`). */
      readonly durationMs?: number | null;
      readonly modelId: string | null;
      /**
       * More is coming for this message: the engine's own background agents (Claude Code's background Agent tasks, an
       * Ultracode workflow) are still running and will report back, so the turn goes on. Absent: the turn is answered.
       */
      readonly more?: boolean;
      /**
       * What the result's `cost.step` events already booked of `costUsd` (Claude Code, booked per message): the
       * ledger then writes only the rest, the settle (which may be negative). Absent: nothing was booked per step.
       */
      readonly bookedUsd?: number;
    }
  /**
   * One model message of the reply, booked as it lands (Claude Code's `assistant` lines carry their message's usage;
   * the lines of one message repeat it, so it is counted once by its id), priced from the catalogue. A long reply is
   * then spread over its run on the ledger instead of landing as one lump at its end, which a rolling-window spend
   * check would read as a burst. The result's `cost` settles the difference with what the engine states.
   */
  | {
      readonly type: 'cost.step';
      readonly modelId: string | null;
      /** Priced from the catalogue; null when the model has no price. */
      readonly costUsd: number | null;
      readonly inputTokens: number;
      readonly outputTokens: number;
      readonly cacheReadTokens: number;
      readonly cacheWriteTokens: number;
    }
  /**
   * The engine compacted its own conversation (Claude Code's `compact_boundary`: its `/compact`, or its automatic
   * one), with the sizes IT reports: the conversation before (`pre_tokens`) and after (`post_tokens`, which older
   * versions leave out: null). Never this app's estimate.
   */
  | {
      readonly type: 'compacted';
      readonly trigger: 'manual' | 'automatic';
      readonly tokensBefore: number | null;
      readonly tokensAfter: number | null;
    }
  | {
      readonly type: 'ended';
      readonly reason: 'done' | 'stopped' | 'failed';
      readonly error: string | null;
      /**
       * The run ended because its account is out of usage (Claude Code's own signal: a rejected `rate_limit_event`,
       * or a result saying the usage limit was reached), with when it resets if the engine said. Absent otherwise.
       */
      readonly limit?: { readonly resetsAt: string | null };
    };

export interface EngineHandle {
  readonly engine: ExternalEngineKind;
  readonly sessionId: string;
  readonly events: AsyncIterable<EngineEvent>;
}

/** One adapter per outside engine. */
export interface ExternalEnginePort {
  readonly engine: ExternalEngineKind;
  /** Whether the engine is installed where `root` is, with its version; null when it is not. */
  probe(root: string, signal: AbortSignal): Promise<{ readonly version: string } | null>;
  start(request: EngineStart, signal: AbortSignal): Promise<EngineHandle>;
  /** Relays a person's message to the running engine. */
  send(handle: EngineHandle, message: string): Promise<void>;
  /** Answers one of the engine's permission prompts (a `permission` event's `requestId`). */
  answer(handle: EngineHandle, requestId: string, decision: PersonDecision): Promise<void>;
  stop(handle: EngineHandle, options: { readonly force: boolean }): Promise<void>;
}
