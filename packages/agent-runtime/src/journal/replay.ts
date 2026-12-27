/**
 * Reading a journal back: one turn's state at the moment the engine stopped (to resume it), and a session's history
 * view (its compaction summary and the turns a rewind dropped).
 */
import type { Step } from '../types.ts';
import type { JournalEntry } from './types.ts';

export interface ReplayedTurn {
  readonly sessionId: string;
  readonly turnId: string;
  readonly input: string;
  readonly checkpointId: string | null;
  readonly startedAt: number;
  /** The finished steps, in order, each once (a duplicated `step` record is kept once, by index). */
  readonly steps: readonly Step[];
  /** Calls whose `tool.started` was written but whose step was not: they were running when the engine stopped. */
  readonly cutOff: ReadonlySet<string>;
  readonly ended: boolean;
  readonly paused: boolean;
}

/** One turn from its journal entries, or null when the journal never saw it start. */
export function replayTurn(entries: readonly JournalEntry[]): ReplayedTurn | null {
  const ordered = [...entries].sort((a, b) => a.seq - b.seq);
  const first = ordered.find((entry) => entry.record.kind === 'turn.started');
  const start = first?.record;
  if (first === undefined || start?.kind !== 'turn.started') return null;
  const steps = new Map<number, Step>();
  const started = new Set<string>();
  let ended = false;
  let paused = false;
  for (const { record } of ordered) {
    switch (record.kind) {
      case 'step':
        if (!steps.has(record.step.index)) steps.set(record.step.index, record.step);
        if (record.step.kind === 'tool') started.delete(record.step.call.id);
        paused = false;
        break;
      case 'tool.started':
        if (![...steps.values()].some((step) => step.kind === 'tool' && step.call.id === record.callId))
          started.add(record.callId);
        paused = false;
        break;
      case 'turn.paused':
        paused = true;
        break;
      case 'turn.ended':
        ended = true;
        break;
      default:
        break;
    }
  }
  return {
    sessionId: start.sessionId,
    turnId: start.turnId,
    input: start.input,
    checkpointId: start.checkpointId,
    startedAt: first.at,
    steps: [...steps.values()].sort((a, b) => a.index - b.index),
    cutOff: started,
    ended,
    paused,
  };
}

export interface SessionHistoryView {
  /**
   * The latest compaction: its summary stands in for every turn up to `throughTurnId` (only that turn's steps before
   * `throughStep` when it says), and the kept span sends the results of `shrunk` calls as stand-ins.
   */
  readonly compaction: {
    readonly throughTurnId: string;
    readonly throughStep?: number;
    readonly summary: string;
    readonly shrunk: readonly string[];
  } | null;
  /**
   * Turns a rewind took out of the history (the turn named and every one after it, at the time), less those a later
   * `restore` brought back.
   */
  readonly rewound: ReadonlySet<string>;
}

/** A session's history view from its journal entries. */
export function sessionHistory(entries: readonly JournalEntry[]): SessionHistoryView {
  const ordered = [...entries].sort((a, b) => a.seq - b.seq);
  const turnOrder: string[] = [];
  const rewound = new Set<string>();
  let compaction: SessionHistoryView['compaction'] = null;
  for (const { record } of ordered) {
    if (record.kind === 'turn.started') turnOrder.push(record.turnId);
    else if (record.kind === 'rewind') {
      const from = turnOrder.indexOf(record.fromTurnId);
      if (from >= 0) for (const turnId of turnOrder.slice(from)) rewound.add(turnId);
      // A compaction that covered a rewound turn no longer stands: the summary would remember what was undone.
      if (compaction !== null && rewound.has(compaction.throughTurnId)) compaction = null;
    } else if (record.kind === 'restore') {
      // A version brought back: its turns are history again (a compaction dropped over them stays dropped).
      for (const turnId of record.turnIds) rewound.delete(turnId);
    } else if (record.kind === 'compaction' && !rewound.has(record.throughTurnId)) {
      compaction = {
        throughTurnId: record.throughTurnId,
        ...(record.throughStep === undefined ? {} : { throughStep: record.throughStep }),
        summary: record.summary,
        shrunk: record.shrunk ?? [],
      };
    }
  }
  return { compaction, rewound };
}
