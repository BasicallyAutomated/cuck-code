/**
 * The local slot limiter (2026-11-28): a limited model's turns hold a place for the whole turn; a turn that
 * finds every place taken waits in line (its reply says the model is busy) and runs when a place frees; a stopped
 * waiting turn leaves the line; a model not named is never limited. Negative control: with no limit both turns run at
 * once, which on one llama.cpp slot means each evicts the other's cache.
 */
import { describe, expect, it, vi } from 'vitest';
import { createLocalSlots, parseLocalSlots, waitForLocalSlot } from './local-slots.ts';

describe('reading CUCK_LOCAL_MODEL_SLOTS', () => {
  it('takes model=places pairs and ignores what does not read', () => {
    expect([...parseLocalSlots(' openai/qwen3.8-27b=1, openai/qwen3.8-27b-sub = 6 ,bad, x=0, y=two, =3')]).toEqual([
      ['openai/qwen3.8-27b', 1],
      ['openai/qwen3.8-27b-sub', 6],
    ]);
    expect(parseLocalSlots(undefined).size).toBe(0);
  });
});

describe('turns on a limited local model', () => {
  const limited = () => createLocalSlots(parseLocalSlots('openai/qwen3.8-27b=1'));

  it('a second session’s turn waits for the first, saying the model is busy, then runs', async () => {
    const queue = limited().queueFor('openai/qwen3.8-27b');
    if (queue === null) throw new Error('not limited');
    const signal = new AbortController().signal;
    const first = vi.fn();
    const second = vi.fn();
    await waitForLocalSlot(queue, 'turn-a', signal, first);
    expect(first).not.toHaveBeenCalled(); // a free place: no waiting notice
    let secondRunning = false;
    const waiting = waitForLocalSlot(queue, 'turn-b', signal, second).then(() => {
      secondRunning = true;
    });
    await Promise.resolve();
    expect(second).toHaveBeenCalledTimes(1);
    expect(secondRunning).toBe(false);
    expect(queue.running()).toBe(1);
    queue.release('turn-a'); // the first turn ends
    await waiting;
    expect(secondRunning).toBe(true);
    expect(queue.peak()).toBe(1); // never two on the one slot
  });

  it('a turn stopped while it waits leaves the line', async () => {
    const queue = limited().queueFor('openai/qwen3.8-27b');
    if (queue === null) throw new Error('not limited');
    await waitForLocalSlot(queue, 'turn-a', new AbortController().signal, () => undefined);
    const stop = new AbortController();
    const waiting = waitForLocalSlot(queue, 'turn-b', stop.signal, () => undefined);
    stop.abort(new Error('stopped'));
    await expect(waiting).rejects.toThrow('stopped');
    expect(queue.position('turn-b')).toBeNull();
  });

  it('a model not named (a vendor API, or no pick) is never limited (control: both would run at once)', () => {
    const slots = limited();
    expect(slots.queueFor('anthropic/claude-opus-5-5')).toBeNull();
    expect(slots.queueFor(undefined)).toBeNull();
    expect(slots.queueFor('openai/qwen3.8-27b')).toBe(slots.queueFor('openai/qwen3.8-27b')); // one line per model
  });
});
