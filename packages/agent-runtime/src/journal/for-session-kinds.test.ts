/**
 * `forSession(sessionId, kinds)` reads only the records of those kinds (2026-12-21: a page of chat history placed its
 * compaction dividers from the session's WHOLE journal: 134 MB of step records parsed per page in one session). Both
 * stores answer the same: the kinds asked for, that session's only, oldest first; without kinds, every record.
 */
import { DatabaseSync } from 'node:sqlite';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { memoryJournal } from './memory.ts';
import { sqliteJournal } from './sqlite.ts';
import type { JournalKind, JournalPort, JournalRecord } from './types.ts';

const record = (kind: JournalKind, sessionId: string, turnId: string): JournalRecord => {
  switch (kind) {
    case 'turn.started':
      return { kind, sessionId, turnId, input: 'go', checkpointId: null };
    case 'tool.started':
      return { kind, sessionId, turnId, callId: 'c' };
    case 'turn.paused':
      return { kind, sessionId, turnId, reason: 'drain' };
    case 'turn.ended':
      return { kind, sessionId, turnId, status: 'done', error: null };
    case 'compaction':
      return { kind, sessionId, throughTurnId: turnId, summary: 's' };
    case 'rewind':
      return { kind, sessionId, fromTurnId: turnId };
    case 'restore':
      return { kind, sessionId, turnIds: [turnId] };
    default:
      return { kind: 'tool.started', sessionId, turnId, callId: 'c' };
  }
};

const KINDS: readonly JournalKind[] = [
  'turn.started',
  'tool.started',
  'turn.paused',
  'turn.ended',
  'compaction',
  'rewind',
  'restore',
];

const stores = (): readonly [string, JournalPort][] => [
  ['memory', memoryJournal()],
  ['sqlite', sqliteJournal(new DatabaseSync(':memory:'))],
];

describe('a journal read for some kinds', () => {
  it('answers exactly the asked kinds of that session, in order, in both stores', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.tuple(fc.constantFrom(...KINDS), fc.constantFrom('s1', 's2')), { maxLength: 30 }),
        fc.subarray([...KINDS]),
        async (written, asked) => {
          const answers: string[][] = [];
          for (const [, journal] of stores()) {
            for (const [index, [kind, session]] of written.entries())
              await journal.append(record(kind, session, `t${String(index)}`), index);
            const read = await journal.forSession('s1', asked);
            answers.push(read.map((entry) => `${entry.record.kind}@${String(entry.at)}`));
            // Without kinds: the session's every record, as before.
            expect((await journal.forSession('s1')).length).toBe(written.filter(([, s]) => s === 's1').length);
          }
          const expected = written.flatMap(([kind, session], index) =>
            session === 's1' && asked.includes(kind) ? [`${kind}@${String(index)}`] : [],
          );
          for (const answer of answers) expect(answer).toEqual(expected);
        },
      ),
      { numRuns: 40 },
    );
  });
});
