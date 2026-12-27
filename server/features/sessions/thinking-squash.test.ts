/**
 * Squashing a finished turn's reasoning deltas (./thinking-squash.ts) changes nothing a reader draws: the reply's view
 * (./view.ts, what every replay, re-attach and `resumeAfter` count goes through) sends the SAME stream events, one for
 * one, before and after; the other rows are untouched; a run that has not ended is not a candidate; a second squash
 * finds nothing; a long stretch is cut into bounded rows.
 *
 * Negative control: the view without the cut back (`thinkingPiecesOf`) draws a squashed stretch as ONE delta, so the
 * stream differs (fewer `message.part`s, a reasoning time of 0): the first test fails on it.
 */
import type { RuntimeEvent, Step } from '@cuckcode/agent-runtime';
import { describe, expect, it } from 'vitest';
import type { StreamEvent } from '../../../src/api/contract/index.ts';
import { runFinished, squashPlan, thinkingPiecesOf, type SavedEventRow, type SquashChunk } from './thinking-squash.ts';
import { streamEventsOf, type ReplyStreamState } from './view.ts';

/** A small deterministic generator (the deltas' sizes, line breaks and gaps). */
function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return state / 2_147_483_648;
  };
}

const modelStep = (index: number, text: string, thinking?: string): Step => ({
  kind: 'model',
  index,
  text,
  toolCalls: [],
  stopReason: 'end_turn',
  modelId: 'm',
  tier: 'standard',
  ...(thinking === undefined ? {} : { thinking, thinkingMs: 1234 }),
});

/**
 * A turn's events the way the runtime and the relays save them: reasoning a few characters at a time (some with a line
 * break, some with no time, some empty), activity between deltas, words, a card, a second call's reasoning that only
 * the deltas carry (a relayed engine's last step), and its end.
 */
function turnEvents(status: 'done' | 'stopped', seed = 7): RuntimeEvent[] {
  const next = random(seed);
  let clock = 1_765_300_000_000;
  const thinking = (count: number): RuntimeEvent[] =>
    Array.from({ length: count }, (_, index) => {
      clock += Math.floor(next() * 400);
      const text = next() < 0.05 ? '' : `w${String(index)}${next() < 0.1 ? '\n' : ' '}`;
      return next() < 0.05
        ? { type: 'thinking.delta', turnId: 'run', text }
        : { type: 'thinking.delta', turnId: 'run', text, at: clock };
    });
  return [
    { type: 'turn.started', turnId: 'turn-1', sessionId: 's' },
    ...thinking(120),
    { type: 'activity', turnId: 'run', activity: { kind: 'model', at: clock } },
    ...thinking(60),
    { type: 'text.delta', turnId: 'run', text: 'Reading it. ' },
    { type: 'step', turnId: 'run', step: modelStep(0, 'Reading it. ', 'saved reasoning of the first call') },
    { type: 'part', turnId: 'run', part: { type: 'text', text: 'a card' } as never, afterStep: 1 },
    ...thinking(90),
    { type: 'text.delta', turnId: 'run', text: 'Done.' },
    { type: 'step', turnId: 'run', step: modelStep(1, 'Done.') },
    ...(status === 'stopped' ? thinking(30) : []),
    {
      type: 'turn.ended',
      turn: { id: 'turn-1', sessionId: 's', status, input: 'Go', steps: [], startedAt: 0, endedAt: 1, error: null },
    },
  ];
}

const rowsOf = (events: readonly RuntimeEvent[]): SavedEventRow[] =>
  events.map((event, index) => ({ seq: index + 1, event: JSON.stringify(event) }));

/** The rows after a squash: each chunk's first row rewritten, the rest left out. */
function applied(rows: readonly SavedEventRow[], chunks: readonly SquashChunk[]): SavedEventRow[] {
  const removed = new Set(chunks.flatMap((chunk) => chunk.removed));
  const rewritten = new Map(chunks.map((chunk) => [chunk.seq, chunk.after]));
  return rows
    .filter((row) => !removed.has(row.seq))
    .map((row) => ({ seq: row.seq, event: rewritten.get(row.seq) ?? row.event }));
}

/** What a replay of the saved rows sends (./service.ts › replyEvents folds them through the same view). */
function replay(rows: readonly SavedEventRow[]): StreamEvent[] {
  const state: ReplyStreamState = { seq: 0, parts: [], position: 2, messageId: 'run' };
  return rows.flatMap((row) => streamEventsOf(JSON.parse(row.event) as RuntimeEvent, state));
}

describe('squashing a finished turn’s reasoning', () => {
  it.each(['done', 'stopped'] as const)('a %s turn replays the same stream events, one for one', (status) => {
    const rows = rowsOf(turnEvents(status));
    const chunks = squashPlan(rows);
    const squashed = applied(rows, chunks);
    expect(squashed.length).toBeLessThan(rows.length / 10);
    expect(replay(squashed)).toEqual(replay(rows));
  });

  it('leaves every other row as it was, and keeps the run’s last row', () => {
    const rows = rowsOf(turnEvents('done'));
    const squashed = applied(rows, squashPlan(rows));
    const others = (list: readonly SavedEventRow[]) =>
      list.filter((row) => !row.event.startsWith('{"type":"thinking.delta"'));
    expect(others(squashed)).toEqual(others(rows));
    expect(squashed.at(-1)).toEqual(rows.at(-1));
    // Each stretch is one row, `type` first (readers pick rows by `like '{"type":"…'`).
    for (const row of squashed) expect(row.event.startsWith('{"type":"')).toBe(true);
  });

  it('cuts a squashed stretch back into exactly its deltas (those with text)', () => {
    const events = turnEvents('done').slice(1, 121);
    const rows = rowsOf(events);
    const [chunk] = squashPlan(rows);
    const merged = JSON.parse(chunk?.after ?? '{}') as { text: string; at?: number };
    const expected = events.flatMap((event) =>
      event.type === 'thinking.delta' && event.text !== ''
        ? [event.at === undefined ? { text: event.text } : { text: event.text, at: event.at }]
        : [],
    );
    expect(thinkingPiecesOf(merged)).toEqual(expected);
    expect(chunk?.bytes).toBeGreaterThan(0);
  });

  it('a malformed squashed row reads as one delta of its whole text (nothing dropped)', () => {
    expect(
      thinkingPiecesOf({
        text: 'abcdef',
        at: 5,
        pieces: [
          [2, 0],
          [9, 1],
        ],
      } as never),
    ).toEqual([{ text: 'abcdef', at: 5 }]);
  });

  it('a second squash finds nothing to do', () => {
    const rows = rowsOf(turnEvents('stopped', 11));
    const once = applied(rows, squashPlan(rows));
    expect(squashPlan(once)).toEqual([]);
  });

  it('cuts a long stretch into rows of at most the cap, and squashing those again does nothing', () => {
    const events: RuntimeEvent[] = Array.from({ length: 23 }, (_, index) => ({
      type: 'thinking.delta',
      turnId: 'run',
      text: `t${String(index)} `,
      at: 1000 + index,
    }));
    const rows = rowsOf(events);
    const chunks = squashPlan(rows, 5);
    expect(chunks.map((chunk) => chunk.removed.length)).toEqual([4, 4, 4, 4, 2]);
    const once = applied(rows, chunks);
    expect(squashPlan(once, 5)).toEqual([]);
    expect(replay(once)).toEqual(replay(rows));
  });

  it('never merges across another turn id or a delta with fields it does not know', () => {
    const rows = rowsOf([
      { type: 'thinking.delta', turnId: 'a', text: 'x', at: 1 },
      { type: 'thinking.delta', turnId: 'b', text: 'y', at: 2 },
      { type: 'thinking.delta', turnId: 'b', text: 'z', at: 3, waiting: 'model-starting' } as never,
      { type: 'thinking.delta', turnId: 'b', text: 'w', at: 4 },
    ]);
    expect(squashPlan(rows)).toEqual([]);
  });

  it('a run is finished only once its last end comes after its last start and is not a drain’s pause', () => {
    const start = { type: 'turn.started', turnId: 'turn-1', sessionId: 's' };
    const end = (status: string) => ({ type: 'turn.ended', turn: { id: 'turn-1', status } });
    const rows = (...events: unknown[]) =>
      events.map((event, index) => ({ seq: index + 1, event: JSON.stringify(event) }));
    const delta = { type: 'thinking.delta', turnId: 'run', text: 'x' };
    expect(runFinished(rows(start, delta, delta))).toEqual({ finished: false, turnId: 'turn-1' });
    expect(runFinished(rows(start, delta, end('running')))).toEqual({ finished: false, turnId: 'turn-1' });
    expect(runFinished(rows(start, delta, end('running'), start, delta))).toEqual({
      finished: false,
      turnId: 'turn-1',
    });
    for (const status of ['done', 'stopped', 'failed', 'interrupted'])
      expect(runFinished(rows(start, delta, end(status)))).toEqual({ finished: true, turnId: 'turn-1' });
    // A card a later pass expired after the end (./settle-cards.ts) leaves it ended.
    expect(runFinished(rows(start, end('done'), { type: 'part', part: {} })).finished).toBe(true);
  });
});
