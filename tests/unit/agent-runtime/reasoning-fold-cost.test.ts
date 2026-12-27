/**
 * `ReasoningFold.delta` costs the same per token however long the reasoning grows (2026-12-20: the longrun Main
 * chat's running reply held 803k one-token reasoning deltas; rebuilding it on every page load took ~20 s of the
 * server's one thread, because each delta sliced the whole growing text: `+=` makes a cons string and `slice`
 * flattens all of it, so a block's cost grew with the square of its length).
 *
 *   C1  300k one-character deltas fold in well under a second (the old fold: seconds)
 *   C2  for any delta sequence (with closes and flushes between), the parts and what is announced are exactly the old fold's (its rule kept below as the
 *       reference): the fix changes the cost, never the output
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  REASONING_ANNOUNCE_CHARS,
  REASONING_ANNOUNCE_MS,
  ReasoningFold,
  type ThinkingPart,
  type ThinkingSink,
} from '@cuckcode/agent-runtime';

/** A sink that records every add/set and whether it was announced. */
function recorder() {
  const log: string[] = [];
  const parts: ThinkingPart[] = [];
  const sink: ThinkingSink = {
    add(part) {
      parts.push(part);
      log.push(`add ${String(parts.length - 1)} ${part.text}`);
      return parts.length - 1;
    },
    set(index, part, announce) {
      parts[index] = part;
      if (announce) log.push(`send ${String(index)} ${part.text} ${String(part.durationMs)}`);
    },
  };
  return { log, parts, sink };
}

/** The fold's announce rule before the fix, verbatim in what it decides: the reference C2 compares against. */
class ReferenceFold {
  #open: { index: number; text: string; sent: number; sentAt: number | null; closed: boolean } | null = null;

  delta(sink: ThinkingSink, text: string, at?: number): void {
    if (text === '') return;
    const block = this.#open;
    if (block === null) {
      this.#open = {
        index: sink.add({ type: 'thinking', text }),
        text,
        sent: text.length,
        sentAt: at ?? null,
        closed: false,
      };
      return;
    }
    block.text += text;
    if (at !== undefined) block.sentAt ??= at;
    const reopened = block.closed;
    block.closed = false;
    const tail = block.text.slice(block.sent);
    const waited = at !== undefined && block.sentAt !== null && at - block.sentAt >= REASONING_ANNOUNCE_MS;
    const announce = reopened || waited || tail.includes('\n') || tail.length >= REASONING_ANNOUNCE_CHARS;
    sink.set(block.index, { type: 'thinking', text: block.text }, announce);
    if (announce) {
      block.sent = block.text.length;
      if (at !== undefined) block.sentAt = at;
    }
  }

  close(): void {
    if (this.#open === null) return;
    this.#open.closed = true;
    this.#open.sent = this.#open.text.length;
  }

  flush(): void {
    if (this.#open !== null) this.#open.sent = this.#open.text.length;
  }
}

describe('ReasoningFold.delta', () => {
  it('C1 folds 300k one-character deltas in well under a second', () => {
    const { parts, sink } = recorder();
    const fold = new ReasoningFold();
    const started = performance.now();
    for (let i = 0; i < 300_000; i += 1) fold.delta(sink, i % 97 === 96 ? ' ' : 'x');
    const ms = performance.now() - started;
    expect(parts[0]?.text.length).toBe(300_000);
    expect(ms).toBeLessThan(1_000);
  });

  it('C2 announces exactly what the old fold announced, for any deltas', () => {
    const piece = fc.oneof(
      fc.constantFrom('a', 'bc', ' ', '\n', 'line\n', 'x'.repeat(REASONING_ANNOUNCE_CHARS - 1), 'y'.repeat(90)),
      fc.string({ maxLength: 12 }),
    );
    const step = fc.record({
      text: piece,
      gap: fc.option(fc.nat({ max: 1_500 }), { nil: undefined }),
      cut: fc.constantFrom('none', 'close', 'flush'),
    });
    fc.assert(
      fc.property(fc.array(step, { maxLength: 120 }), (steps) => {
        const real = recorder();
        const ref = recorder();
        const fold = new ReasoningFold();
        const reference = new ReferenceFold();
        let clock = 0;
        const quiet: ThinkingSink = { add: () => 0, set: () => undefined };
        for (const { text, gap, cut } of steps) {
          const at = gap === undefined ? undefined : (clock += gap);
          // Text closed the call's reasoning, or a card flushed it: both sides see it the same way (the reference
          // records no send for either; only what `delta` announces is compared).
          if (cut === 'close') {
            fold.close(quiet);
            reference.close();
          } else if (cut === 'flush') {
            fold.flush(quiet);
            reference.flush();
          }
          fold.delta(real.sink, text, at);
          reference.delta(ref.sink, text, at);
        }
        expect(real.parts.map((part) => part.text)).toEqual(ref.parts.map((part) => part.text));
        expect(real.log.filter((line) => line.startsWith('add'))).toEqual(
          ref.log.filter((line) => line.startsWith('add')),
        );
        const sends = (log: string[]) =>
          log.filter((line) => line.startsWith('send')).map((line) => line.replace(/ (\d+|undefined)$/, ''));
        expect(sends(real.log)).toEqual(sends(ref.log));
      }),
      { numRuns: 400 },
    );
  });
});
