/**
 * A relayed turn's record of the person's messages that landed in it (./steers.ts › `landedSteersOf`,
 * declare-test-update-refuses-persons-words): each landed message is saved with the running turn at once, the saves
 * one after another (never an older record over a newer one), none after the turn ends, and the ended turn's record
 * carries them all, in the order they landed. Negative control: a turn where nothing landed saves nothing and its
 * record gets no `steers`.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { Turn, TurnSteer } from '@cuckcode/agent-runtime';
import { landedSteersOf } from './steers.ts';

const base: Turn = {
  id: 't1',
  sessionId: 's1',
  status: 'running',
  input: 'make it so',
  steps: [],
  startedAt: 0,
  endedAt: null,
  error: null,
};

/** A save that finishes after `delays[n]` ms (the n-th save), recording the order the saves finished in. */
const slowSaves = (delays: readonly number[]) => {
  const finished: Turn[] = [];
  let n = 0;
  const save = (turn: Turn): Promise<void> =>
    new Promise((resolve) => {
      setTimeout(
        () => {
          finished.push(turn);
          resolve();
        },
        delays[n++ % Math.max(1, delays.length)] ?? 0,
      );
    });
  return { finished, save };
};

describe('the messages that landed in a relayed turn', () => {
  it('saves the running turn with each as it lands, and the ended record carries them all', async () => {
    const { finished, save } = slowSaves([20, 0]);
    const landed = landedSteersOf(base, save, () => undefined);
    landed.land({ id: 'a', text: 'first', afterStep: 1 });
    landed.land(null);
    landed.land({ id: 'b', text: 'second', afterStep: 3 });
    expect(await landed.close()).toEqual({
      steers: [
        { id: 'a', text: 'first', afterStep: 1 },
        { id: 'b', text: 'second', afterStep: 3 },
      ],
    });
    // In order, though the first save was the slower one, and still a running turn's record.
    expect(finished.map((turn) => turn.steers?.map((steer) => steer.id))).toEqual([['a'], ['a', 'b']]);
    expect(finished.every((turn) => turn.status === 'running' && turn.input === base.input)).toBe(true);
    // Ended: one more landing is kept for nothing and saves nothing over the ended record.
    landed.land({ id: 'c', text: 'late', afterStep: 4 });
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(finished).toHaveLength(2);
  });

  it('keeps going when a save fails (it is warned), and saves nothing when nothing landed', async () => {
    const warned: unknown[] = [];
    let calls = 0;
    const landed = landedSteersOf(
      base,
      () => (calls++ === 0 ? Promise.reject(new Error('db down')) : Promise.resolve()),
      (error) => warned.push(error),
    );
    landed.land({ id: 'a', text: 'first', afterStep: 0 });
    landed.land({ id: 'b', text: 'second', afterStep: 0 });
    expect((await landed.close()).steers).toHaveLength(2);
    expect(warned).toHaveLength(1);
    expect(calls).toBe(2);
    const none = landedSteersOf(
      base,
      () => Promise.reject(new Error('never called')),
      () => undefined,
    );
    expect(await none.close()).toEqual({});
  });

  it('property: the last save and the ended record hold every landed message in order, whatever the save times', async () => {
    const steer: fc.Arbitrary<TurnSteer> = fc.record({
      id: fc.uuid(),
      text: fc.string({ minLength: 1 }),
      afterStep: fc.nat(50),
    });
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.option(steer, { nil: null }), { maxLength: 8 }),
        fc.array(fc.nat(3), { minLength: 1, maxLength: 8 }),
        async (landings, delays) => {
          const { finished, save } = slowSaves(delays);
          const landed = landedSteersOf(base, save, () => undefined);
          for (const one of landings) landed.land(one);
          const kept = landings.filter((one): one is TurnSteer => one !== null);
          const ended = await landed.close();
          expect(ended).toEqual(kept.length === 0 ? {} : { steers: kept });
          expect(finished).toHaveLength(kept.length);
          expect(finished.at(-1)?.steers ?? []).toEqual(kept);
        },
      ),
      { numRuns: 40 },
    );
  });
});
