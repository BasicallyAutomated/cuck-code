/**
 * Main-thread scheduling of the markdown client core (src/app/markdown/core.ts), with the slicer's
 * clock and yield under test control:
 *  - the ≤ 4 ms conversion slice holds across messages: a conversion queued behind another one in the
 *    same task yields first once the budget is spent (it used to start a fresh budget per message);
 *  - highlight upgrades (a closed fence re-sent highlighted) never convert in the task of the patch or
 *    final that carried them: the plain chunks stay until a later slice swaps them, and an upgrade that a
 *    newer block at its ordinal made stale is dropped;
 *  - upgrade slices publish to the screen, so each waits for a rendered frame (`afterNextFrame`, never a
 *    `scheduler.yield()` continuation that runs ahead of rendering) and publishes once: at most one row
 *    re-render per frame, however many chunks there are; and a slice skips frames that just handled stream
 *    work, for a bounded time.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  UPGRADE_MAX_WAIT_MS,
  UPGRADE_QUIET_MS,
  createClientCore,
  type CoreHooks,
  type MarkdownBackend,
} from '../../../src/app/markdown/core.ts';
import type { MarkdownClient, RenderedBlock } from '../../../src/app/markdown/index.ts';
import { hashString } from '../../../src/lib/hash.ts';
import type * as Schedule from '../../../src/lib/schedule.ts';
import { DocBuilder, idPrefixFor } from '../../../src/workers/markdown/blocks.ts';
import { createPipeline } from '../../../src/workers/markdown/pipeline.ts';
import { STRINGS, renderOnce } from './helpers.ts';

const clock = vi.hoisted(() => ({
  now: 0,
  /** Added to the clock on every reading (simulated work). */
  step: 0,
  onYield: undefined as (() => void) | undefined,
  /** Rendered frames so far (each `afterNextFrame` is one, and takes 16 ms of `performance.now()`). */
  frames: 0,
  /** Page clock (`performance.now()`) while a test fakes it. */
  page: 0,
  /** Runs at every frame (e.g. stream work arriving). */
  onFrame: undefined as (() => void) | undefined,
}));

vi.mock('../../../src/lib/schedule.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof Schedule>();
  return {
    ...actual,
    afterNextFrame: async () => {
      await actual.yieldToMain();
      clock.frames += 1;
      clock.page += 16;
      clock.onFrame?.();
    },
    createSlicer: (budgetMs: number, options: Schedule.SlicerOptions = {}) =>
      actual.createSlicer(budgetMs, {
        now: () => {
          const now = clock.now;
          clock.now += clock.step;
          return now;
        },
        yield: async () => {
          clock.onYield?.();
          await (options.yield ?? actual.yieldToMain)();
        },
      }),
  };
});

const clients: MarkdownClient[] = [];
afterEach(() => {
  for (const client of clients.splice(0)) client.dispose();
  clock.now = 0;
  clock.step = 0;
  clock.onYield = undefined;
  clock.frames = 0;
  clock.page = 0;
  clock.onFrame = undefined;
  vi.restoreAllMocks();
});

function core(backend: Partial<MarkdownBackend> = {}): { client: MarkdownClient; hooks: CoreHooks } {
  let hooks: CoreHooks | undefined;
  const client = createClientCore({ catalogHash: 'h', devApi: false }, (connected) => {
    hooks = connected;
    return {
      ready: Promise.resolve(),
      render: () => Promise.resolve(),
      evict: () => undefined,
      stats: () => Promise.resolve(null),
      dispose: () => undefined,
      ...backend,
    };
  });
  clients.push(client);
  if (!hooks) throw new Error('not connected');
  return { client, hooks };
}

function blocksOf(client: MarkdownClient, key: string): readonly RenderedBlock[] {
  const message = client.store.get(key);
  if (!message) throw new Error(`no render for ${key}`);
  return message.blocks;
}

describe('conversion slices', () => {
  it('carry the budget across conversions queued in one task', async () => {
    // Every clock reading advances 5 ms: past the 4 ms budget at each check.
    clock.step = 5;
    let release = (): void => undefined;
    const { client, hooks } = core({
      render: () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    });
    const first = 'First message.';
    const second = 'Second message.';
    const done = client.renderMessages([
      { key: 'a', content: first, conversationId: 'c' },
      { key: 'b', content: second, conversationId: 'c' },
    ]);
    const atYield: string[] = [];
    clock.onYield = () => {
      atYield.push(`${String(client.store.get('a')?.status)}/${String(client.store.get('b')?.status)}`);
    };
    // Both results arrive back to back (worker cache hits): the second conversion is queued behind the first.
    hooks.rendered({ key: 'a', contentHash: hashString(first), blocks: renderOnce(first, 'a') });
    hooks.rendered({ key: 'b', contentHash: hashString(second), blocks: renderOnce(second, 'b') });
    release();
    await done;
    expect(client.store.get('b')?.status).toBe('ready');
    // The second message did not start on a fresh budget in the first one's task.
    expect(atYield).toContain('ready/undefined');
  });
});

describe('highlight upgrades', () => {
  const lines = Array.from({ length: 100 }, (_, i) => `let value${String(i)} = compute(${String(i)});`);

  /** The worker's blocks for a 100-line fence: plain chunks while open, all highlighted once it closes. */
  function fenceBlocks() {
    const builder = new DocBuilder(createPipeline(STRINGS), idPrefixFor('s'));
    builder.append(`\`\`\`js\n${lines.join('\n')}\n`);
    const open = builder.update({ final: false });
    builder.append('```\n\nAfter.\n');
    const closed = builder.update({ final: false });
    return { open, closed };
  }

  it('keep the plain chunks through the patch that closes the fence, then swap them in a later slice', async () => {
    const { open, closed } = fenceBlocks();
    expect(open.emitted).toHaveLength(3);
    expect(closed.emitted.map((block) => block.ordinal)).toEqual([0, 1, 2, 3]);
    const { client, hooks } = core();
    client.openStream('s', 'c');
    hooks.patch({ docId: 's', rev: 1, promoted: open.emitted, tail: open.tail, textDelta: '' });
    const plain = blocksOf(client, 's');
    hooks.patch({ docId: 's', rev: 2, promoted: closed.emitted, tail: closed.tail, textDelta: '' });
    const right = blocksOf(client, 's');
    for (let ordinal = 0; ordinal < 3; ordinal++)
      expect(right[ordinal], `chunk ${String(ordinal)}`).toBe(plain[ordinal]);
    // The plain tail chunk the close promotes stays too (now stable): its highlighted version is an upgrade.
    expect(plain[3]?.stable).toBe(false);
    expect(right[3]?.element).toBe(plain[3]?.element);
    expect(right[3]?.stable).toBe(true);
    expect(right.map((block) => block.ordinal)).toEqual([0, 1, 2, 3, 4]);
    await vi.waitFor(() => {
      expect(blocksOf(client, 's')[3]?.element).not.toBe(plain[3]?.element);
    });
    const upgraded = blocksOf(client, 's');
    for (let ordinal = 0; ordinal < 4; ordinal++) {
      expect(upgraded[ordinal]?.element).not.toBe(plain[ordinal]?.element);
      expect(upgraded[ordinal]?.codeTexts).toEqual(plain[ordinal]?.codeTexts);
    }
  });

  it('drop an upgrade when a newer block takes its ordinal first', async () => {
    const { open, closed } = fenceBlocks();
    const { client, hooks } = core();
    client.openStream('s', 'c');
    hooks.patch({ docId: 's', rev: 1, promoted: open.emitted, tail: open.tail, textDelta: '' });
    const plain = blocksOf(client, 's');
    hooks.patch({ docId: 's', rev: 2, promoted: closed.emitted, tail: closed.tail, textDelta: '' });
    const other = renderOnce('A paragraph instead.', 's')[0];
    if (!other) throw new Error('no block');
    hooks.patch({ docId: 's', rev: 3, promoted: [{ ...other, ordinal: 1 }], tail: closed.tail, textDelta: '' });
    const replaced = blocksOf(client, 's')[1];
    expect(replaced?.codeTexts).toEqual([]);
    // Upgrades apply in ordinal order within a slice: once 0 and 2 are swapped, 1 was looked at too.
    await vi.waitFor(() => {
      const now = blocksOf(client, 's');
      expect(now[0]).not.toBe(plain[0]);
      expect(now[2]).not.toBe(plain[2]);
    });
    expect(blocksOf(client, 's')[1]).toBe(replaced);
  });

  it('keep the plain chunks through the final that highlights them, then upgrade the finished entry', async () => {
    const { open, closed } = fenceBlocks();
    const { client, hooks } = core();
    client.openStream('s', 'c');
    hooks.patch({ docId: 's', rev: 1, promoted: open.emitted, tail: open.tail, textDelta: '' });
    const plain = blocksOf(client, 's');
    const after = closed.tail;
    if (!after) throw new Error('no tail');
    hooks.final({
      docId: 's',
      status: 'complete',
      contentHash: 'h',
      blockCount: 5,
      changed: [...closed.emitted, after],
    });
    const finished = client.store.get('s');
    expect(finished?.streaming).toBe(false);
    for (let ordinal = 0; ordinal < 3; ordinal++) expect(finished?.blocks[ordinal]).toBe(plain[ordinal]);
    await vi.waitFor(() => {
      expect(blocksOf(client, 's')[0]).not.toBe(plain[0]);
    });
    const upgraded = blocksOf(client, 's');
    expect(upgraded.map((block) => block.ordinal)).toEqual([0, 1, 2, 3, 4]);
    expect(upgraded.every((block) => block.stable)).toBe(true);
  });

  /** Streams the fence open, then closes it; returns the frame count at every publish after the close. */
  async function publishesAfterClose(client: MarkdownClient, hooks: CoreHooks): Promise<number[]> {
    const { open, closed } = fenceBlocks();
    client.openStream('s', 'c');
    hooks.patch({ docId: 's', rev: 1, promoted: open.emitted, tail: open.tail, textDelta: '' });
    const plain = blocksOf(client, 's');
    const frames: number[] = [];
    client.store.subscribe('s', () => frames.push(clock.frames));
    hooks.patch({ docId: 's', rev: 2, promoted: closed.emitted, tail: closed.tail, textDelta: '' });
    await vi.waitFor(() => {
      const now = blocksOf(client, 's');
      for (let ordinal = 0; ordinal < 4; ordinal++) expect(now[ordinal]?.element).not.toBe(plain[ordinal]?.element);
    });
    return frames;
  }

  /** `performance.now()` follows the test's page clock (16 ms per frame). */
  function fakePageClock(): void {
    vi.spyOn(performance, 'now').mockImplementation(() => clock.page);
  }

  it('wait for a rendered frame before each slice and publish once per slice (one chunk a slice here)', async () => {
    fakePageClock();
    // Every slicer clock reading advances 5 ms: each chunk spends the whole 4 ms budget.
    clock.step = 5;
    const { client, hooks } = core();
    const frames = await publishesAfterClose(client, hooks);
    // The close publishes in its own task (frame 0). Frames 1 and 2 are within UPGRADE_QUIET_MS of that stream
    // work and are skipped; then one publish per frame, one chunk each (the three chunks and the former tail).
    expect(UPGRADE_QUIET_MS).toBe(34);
    expect(frames).toEqual([0, 3, 4, 5, 6]);
  });

  it('swap every chunk that fits the budget in one slice, published once', async () => {
    fakePageClock();
    const { client, hooks } = core();
    const frames = await publishesAfterClose(client, hooks);
    expect(frames).toEqual([0, 3]);
  });

  it('skip frames that just handled stream work, waiting UPGRADE_MAX_WAIT_MS at most for a quiet one', async () => {
    fakePageClock();
    clock.step = 5;
    const { client, hooks } = core();
    const { open, closed } = fenceBlocks();
    const tail = closed.tail;
    if (!tail) throw new Error('no tail');
    client.openStream('s', 'c');
    hooks.patch({ docId: 's', rev: 1, promoted: open.emitted, tail: open.tail, textDelta: '' });
    const plain = blocksOf(client, 's');
    hooks.patch({ docId: 's', rev: 2, promoted: closed.emitted, tail, textDelta: '' });
    // The reply streams on: a patch every frame for 40 frames (640 ms), then nothing.
    let rev = 3;
    clock.onFrame = () => {
      if (clock.frames > 40) return;
      hooks.patch({ docId: 's', rev: rev++, promoted: [], tail, textDelta: 'x' });
    };
    const upgradedAt: number[] = [];
    client.store.subscribe('s', () => {
      const now = blocksOf(client, 's');
      const swapped = [0, 1, 2].filter((ordinal) => now[ordinal] !== plain[ordinal]).length;
      if (swapped > upgradedAt.length) upgradedAt.push(clock.frames);
    });
    await vi.waitFor(() => {
      expect(upgradedAt).toHaveLength(3);
    });
    // While stream work arrives every frame, one slice per UPGRADE_MAX_WAIT_MS (500 ms ≈ 32 frames); once it
    // stops (after frame 40), the next quiet frame (43) takes the next chunk, and then one per frame.
    expect(UPGRADE_MAX_WAIT_MS).toBe(500);
    expect(upgradedAt).toEqual([32, 43, 44]);
  });
});
