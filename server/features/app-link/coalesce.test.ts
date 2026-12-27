/** The batches up, coalesced (./coalesce.ts): one in flight, the rest together, each post settled by its batch. */
import { describe, expect, it } from 'vitest';
import { BatchCoalescer } from './coalesce.ts';

/** A link whose batches wait until `release`. */
function heldLink() {
  const batches: (readonly string[])[] = [];
  const held: { resolve: (seq: number) => void; reject: (error: Error) => void }[] = [];
  const send = (items: readonly string[]) =>
    new Promise<number>((resolve, reject) => {
      batches.push(items);
      held.push({ resolve, reject });
    });
  return {
    batches,
    send,
    release: () => held.shift()?.resolve(batches.length),
    fail: () => held.shift()?.reject(new Error('the hub refused')),
  };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('BatchCoalescer', () => {
  it('a post onto an idle link goes at once, alone', () => {
    const link = heldLink();
    const batches = new BatchCoalescer({ send: link.send });
    void batches.post(['a']);
    expect(link.batches).toEqual([['a']]);
  });

  it('posts made while a batch is in flight go up together, in order, each settled by its batch', async () => {
    const link = heldLink();
    const batches = new BatchCoalescer({ send: link.send });
    const first = batches.post(['a']);
    const rest = [batches.post(['b']), batches.post(['c', 'd']), batches.post(['e'])];
    expect(batches.waiting).toBe(3);
    link.release();
    expect(await first).toBe(1);
    await flush();
    expect(link.batches).toEqual([['a'], ['b', 'c', 'd', 'e']]);
    link.release();
    expect(await Promise.all(rest)).toEqual([2, 2, 2]);
    expect(batches.batches).toBe(2);
  });

  it('keeps each batch within its item and byte bounds, and never splits a post', async () => {
    const link = heldLink();
    const batches = new BatchCoalescer({ send: link.send, maxItems: 3, maxBytes: 40 });
    void batches.post(['first']);
    void batches.post(['x', 'y']);
    void batches.post(['z', 'w']);
    void batches.post(['a'.repeat(100)]);
    void batches.post(['b']);
    for (let round = 0; round < 5; round += 1) {
      link.release();
      await flush();
    }
    expect(link.batches).toEqual([['first'], ['x', 'y'], ['z', 'w'], ['a'.repeat(100)], ['b']]);
  });

  it('a failed batch fails only its own posts, and the line goes on', async () => {
    const link = heldLink();
    const batches = new BatchCoalescer({ send: link.send });
    const first = batches.post(['a']);
    const second = batches.post(['b']);
    link.fail();
    await expect(first).rejects.toThrow('the hub refused');
    await flush();
    link.release();
    expect(await second).toBe(2);
  });

  // The negative control: the 2.7 shape (one post, one batch) is what maxItems 1 gives back.
  it('with room for one item, every post is its own round trip again', async () => {
    const link = heldLink();
    const batches = new BatchCoalescer({ send: link.send, maxItems: 1 });
    void batches.post(['a']);
    void batches.post(['b']);
    void batches.post(['c']);
    for (let round = 0; round < 3; round += 1) {
      link.release();
      await flush();
    }
    expect(link.batches).toEqual([['a'], ['b'], ['c']]);
  });
});

describe('idle: stopping waits for the batch in flight (2026-11-25: one landed after the database closed)', () => {
  it('resolves once the batch in flight settles, and at once with none', async () => {
    let landed = false;
    const coalescer = new BatchCoalescer<number, string>({
      send: () =>
        new Promise((resolve) =>
          setTimeout(() => {
            landed = true;
            resolve('ok');
          }, 50),
        ),
    });
    await coalescer.idle(1_000);
    void coalescer.post([1]);
    await coalescer.idle(1_000);
    expect(landed).toBe(true);
  });

  it('gives up after its limit on a batch that never settles', async () => {
    const coalescer = new BatchCoalescer<number, string>({ send: () => new Promise(() => undefined) });
    void coalescer.post([1]).catch(() => undefined);
    const started = Date.now();
    await coalescer.idle(100);
    expect(Date.now() - started).toBeLessThan(1_000);
  });
});
