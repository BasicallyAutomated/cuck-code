/**
 * The turn journal (A2.2, DESIGN § … keeps running › The agent runs outside the AutoHUB server): an append-only log
 * written at every step boundary, BEFORE the step's effect is visible anywhere else, so an engine that dies mid-turn
 * resumes it from here with no step lost and none run twice.
 *
 *  - `turn.started`  the input, and the checkpoint taken before the turn changed anything (rewind's target)
 *  - `tool.started`  written BEFORE a tool call runs: a call that started and has no `step` was cut off by the crash;
 *                    it is reported to the model as not re-run (A0.4's "internal: host restarted"), never run again
 *  - `step`          a finished model or tool step
 *  - `turn.paused`   a drain stopped it at a step boundary (an engine update); the next engine resumes it
 *  - `turn.ended`    done, stopped, failed or interrupted: nothing to resume
 *  - `compaction`    older turns summarised (A2.16): the summary is reused byte for byte by every later turn
 *  - `rewind`        the conversation goes back to before `fromTurnId` (A2.16): those turns leave the history
 *
 * The old hosted build keeps it in SQLite (WAL) on the engine's local disk and copies it to the old hosted database when the hub is reachable
 * (server/features/engine); local mode keeps it in the app's own SQLite file. Tests use `memoryJournal`.
 */
import type { Step, TurnStatus } from '../types.ts';

export type JournalRecord =
  | {
      readonly kind: 'turn.started';
      readonly sessionId: string;
      readonly turnId: string;
      readonly input: string;
      readonly checkpointId: string | null;
    }
  | { readonly kind: 'tool.started'; readonly sessionId: string; readonly turnId: string; readonly callId: string }
  | { readonly kind: 'step'; readonly sessionId: string; readonly turnId: string; readonly step: Step }
  | { readonly kind: 'turn.paused'; readonly sessionId: string; readonly turnId: string; readonly reason: 'drain' }
  | {
      readonly kind: 'turn.ended';
      readonly sessionId: string;
      readonly turnId: string;
      readonly status: Exclude<TurnStatus, 'running'>;
      readonly error: string | null;
    }
  | {
      readonly kind: 'compaction';
      readonly sessionId: string;
      /** The newest turn the summary covers (every older one is covered too). */
      readonly throughTurnId: string;
      /**
       * The summary covers only that turn's steps before this one (a model step's index: the turn's later rounds are
       * kept after the summary, ../compaction/keep.ts). Absent: the whole turn.
       */
      readonly throughStep?: number;
      /** The calls whose results the kept span sends as stand-ins until the next compaction (absent: none). */
      readonly shrunk?: readonly string[];
      readonly summary: string;
      /**
       * What the divider in the transcript says: the history a turn sends (the summary in force and what follows it),
       * before and after, in estimated tokens (absent on a record written before it existed).
       */
      readonly tokensBefore?: number;
      readonly tokensAfter?: number;
      /** What the person asked the summary to keep (a manual `/compact focus`), else null. */
      readonly focus?: string | null;
      readonly trigger?: 'manual' | 'automatic';
    }
  | { readonly kind: 'rewind'; readonly sessionId: string; readonly fromTurnId: string }
  /** Turns a rewind took out that came back (a switch to the version they follow): they are in the history again. */
  | { readonly kind: 'restore'; readonly sessionId: string; readonly turnIds: readonly string[] };

export type JournalKind = JournalRecord['kind'];

export interface JournalEntry {
  /** Increasing per journal; a reader orders by it. */
  readonly seq: number;
  readonly at: number;
  readonly record: JournalRecord;
}

/** A turn that has started and not ended: what a new engine resumes. */
export interface OpenTurn {
  readonly sessionId: string;
  readonly turnId: string;
  readonly paused: boolean;
}

/** The journal a host provides (SQLite on disk in both modes; memory in tests). Appends are durable when they resolve. */
export interface JournalPort {
  append(record: JournalRecord, at: number): Promise<JournalEntry>;
  forTurn(turnId: string): Promise<readonly JournalEntry[]>;
  /**
   * The session's records, oldest first; only those of `kinds` when given (a reader that needs a few kinds, such as
   * the compaction dividers, never reads a long session's every step record).
   */
  forSession(sessionId: string, kinds?: readonly JournalKind[]): Promise<readonly JournalEntry[]>;
  openTurns(): Promise<readonly OpenTurn[]>;
}
