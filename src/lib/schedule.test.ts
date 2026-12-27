import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  afterNextFrame,
  createSlicer,
  nextFrame,
  onIdle,
  yieldToMain,
  yieldToTask,
  type IdleDeadlineLike,
} from './schedule.ts';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('yieldToMain', () => {
  it('uses scheduler.yield() when the engine has it', async () => {
    const yieldFn = vi.fn(() => Promise.resolve());
    vi.stubGlobal('scheduler', { yield: yieldFn });
    await yieldToMain();
    expect(yieldFn).toHaveBeenCalledTimes(1);
  });

  it('falls back to a MessageChannel macrotask that runs after pending microtasks', async () => {
    vi.stubGlobal('scheduler', undefined);
    const channels: MessageChannel[] = [];
    const RealChannel = MessageChannel;
    vi.stubGlobal(
      'MessageChannel',
      class extends RealChannel {
        constructor() {
          super();
          channels.push(this);
        }
      },
    );
    const order: string[] = [];
    const yielded = yieldToMain().then(() => order.push('yield'));
    void Promise.resolve().then(() => order.push('microtask'));
    await yielded;
    expect(order).toEqual(['microtask', 'yield']);
    expect(channels).toHaveLength(1);
  });

  it('falls back to setTimeout when MessageChannel is missing', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('scheduler', undefined);
    vi.stubGlobal('MessageChannel', undefined);
    let done = false;
    void yieldToMain().then(() => (done = true));
    await Promise.resolve();
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(done).toBe(true);
  });
});

describe('onIdle', () => {
  it('uses requestIdleCallback with the timeout, and cancels through cancelIdleCallback', () => {
    const request = vi.fn((_cb: (deadline: IdleDeadlineLike) => void, _options?: { timeout: number }) => 42);
    const cancelFn = vi.fn();
    vi.stubGlobal('requestIdleCallback', request);
    vi.stubGlobal('cancelIdleCallback', cancelFn);
    const callback = vi.fn();
    const cancel = onIdle(callback, { timeoutMs: 500 });
    expect(request).toHaveBeenCalledWith(callback, { timeout: 500 });
    cancel();
    expect(cancelFn).toHaveBeenCalledWith(42);

    onIdle(callback);
    expect(request).toHaveBeenLastCalledWith(callback);
  });

  it('falls back to a timeout with a synthetic, shrinking 50 ms budget (Safari / WebKitGTK)', () => {
    vi.useFakeTimers();
    vi.stubGlobal('requestIdleCallback', undefined);
    const remaining: number[] = [];
    onIdle((deadline) => {
      expect(deadline.didTimeout).toBe(false);
      remaining.push(deadline.timeRemaining());
      vi.advanceTimersByTime(30);
      remaining.push(deadline.timeRemaining());
      vi.advanceTimersByTime(30);
      remaining.push(deadline.timeRemaining());
    });
    expect(remaining).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(remaining).toEqual([50, 20, 0]);
  });

  it('fallback cancel prevents the callback', () => {
    vi.useFakeTimers();
    vi.stubGlobal('requestIdleCallback', undefined);
    const callback = vi.fn();
    const cancel = onIdle(callback);
    cancel();
    vi.advanceTimersByTime(100);
    expect(callback).not.toHaveBeenCalled();
  });
});

describe('nextFrame', () => {
  it('resolves on the animation frame and clears the fallback timer', async () => {
    let frameCallback: ((time: number) => void) | undefined;
    vi.stubGlobal('requestAnimationFrame', (cb: (time: number) => void) => {
      frameCallback = cb;
      return 7;
    });
    const cancelFrame = vi.fn();
    vi.stubGlobal('cancelAnimationFrame', cancelFrame);
    const clear = vi.spyOn(globalThis, 'clearTimeout');
    const frame = nextFrame({ timeoutMs: 10_000 });
    frameCallback?.(0);
    await frame;
    expect(clear).toHaveBeenCalled();
  });

  it('resolves after the timeout when no frame ever comes (hidden native window)', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('requestAnimationFrame', () => 1);
    const cancelFrame = vi.fn();
    vi.stubGlobal('cancelAnimationFrame', cancelFrame);
    let done = false;
    void nextFrame({ timeoutMs: 100 }).then(() => (done = true));
    await vi.advanceTimersByTimeAsync(99);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(done).toBe(true);
    expect(cancelFrame).toHaveBeenCalledWith(1);
  });

  it('does not wait for rAF in a hidden document', async () => {
    vi.useFakeTimers();
    const raf = vi.fn(() => 1);
    vi.stubGlobal('requestAnimationFrame', raf);
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    let done = false;
    void nextFrame().then(() => (done = true));
    await vi.advanceTimersByTimeAsync(0);
    expect(done).toBe(true);
    expect(raf).not.toHaveBeenCalled();
  });

  it('falls back to a ~16 ms timeout where rAF does not exist (workers)', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('requestAnimationFrame', undefined);
    let done = false;
    void nextFrame().then(() => (done = true));
    await vi.advanceTimersByTimeAsync(15);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(done).toBe(true);
  });
});

describe('yieldToTask', () => {
  it('resumes in a plain task even where scheduler.yield exists (it would run ahead of rendering)', async () => {
    const yieldFn = vi.fn(() => Promise.resolve());
    vi.stubGlobal('scheduler', { yield: yieldFn });
    const order: string[] = [];
    const yielded = yieldToTask().then(() => order.push('yield'));
    void Promise.resolve().then(() => order.push('microtask'));
    await yielded;
    expect(order).toEqual(['microtask', 'yield']);
    expect(yieldFn).not.toHaveBeenCalled();
  });
});

describe('afterNextFrame', () => {
  it('resolves after the frame, in a fresh task — never through scheduler.yield (which runs ahead of rendering)', async () => {
    let frameCallback: ((time: number) => void) | undefined;
    vi.stubGlobal('requestAnimationFrame', (cb: (time: number) => void) => {
      frameCallback = cb;
      return 3;
    });
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
    const yieldFn = vi.fn(() => Promise.resolve());
    vi.stubGlobal('scheduler', { yield: yieldFn });
    const order: string[] = [];
    const done = afterNextFrame({ timeoutMs: 10_000 }).then(() => order.push('resumed'));
    await yieldToMain();
    expect(order).toEqual([]);
    // The frame's callbacks run, then its rendering: the caller resumes only in a later task.
    frameCallback?.(0);
    void Promise.resolve()
      .then(() => undefined)
      .then(() => order.push('same frame'));
    await done;
    expect(order).toEqual(['same frame', 'resumed']);
    // The one scheduler.yield call is this test's own wait above.
    expect(yieldFn).toHaveBeenCalledTimes(1);
  });

  it('still resolves when no frame comes (hidden window): after the nextFrame timeout', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('requestAnimationFrame', () => 1);
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
    vi.stubGlobal('MessageChannel', undefined);
    let done = false;
    void afterNextFrame({ timeoutMs: 50 }).then(() => (done = true));
    await vi.advanceTimersByTimeAsync(49);
    expect(done).toBe(false);
    // The timeout (at 50 ms), then the fresh task after it.
    await vi.advanceTimersByTimeAsync(1);
    await vi.runAllTimersAsync();
    expect(done).toBe(true);
  });
});

describe('createSlicer', () => {
  function fakeClock() {
    let time = 0;
    return {
      now: () => time,
      advance: (ms: number) => {
        time += ms;
      },
    };
  }

  it('runs work in slices no longer than the budget', async () => {
    const clock = fakeClock();
    const yields: number[] = [];
    const slicer = createSlicer(4, {
      now: clock.now,
      yield: () => {
        yields.push(clock.now());
        return Promise.resolve();
      },
    });
    const processed: number[] = [];
    await slicer.run([1, 2, 3, 4, 5, 6, 7], (item) => {
      processed.push(item);
      clock.advance(1.5);
    });
    expect(processed).toEqual([1, 2, 3, 4, 5, 6, 7]);
    // 1.5 ms per item, 4 ms budget → yield after every third item (4.5 ms ≥ 4), never mid-item and
    // never after the last one.
    expect(yields).toEqual([4.5, 9]);
  });

  it('always makes progress when one item exceeds the budget', async () => {
    const clock = fakeClock();
    const yieldFn = vi.fn(() => Promise.resolve());
    const slicer = createSlicer(4, { now: clock.now, yield: yieldFn });
    const processed: string[] = [];
    await slicer.run(['big', 'big', 'big'], (item) => {
      processed.push(item);
      clock.advance(10);
    });
    expect(processed).toHaveLength(3);
    expect(yieldFn).toHaveBeenCalledTimes(2);
  });

  it('carries the budget across runs chained in one task: the second yields before its first item', async () => {
    const clock = fakeClock();
    const order: string[] = [];
    const slicer = createSlicer(4, {
      now: clock.now,
      yield: () => {
        order.push('yield');
        return Promise.resolve();
      },
    });
    const work = (label: string) => (item: number) => {
      order.push(`${label}${String(item)}`);
      clock.advance(2);
    };
    // As core.ts queues conversions: the second run starts in the microtask right after the first ends.
    const queue = slicer.run([1, 2], work('a')).then(() => slicer.run([1, 2], work('b')));
    await queue;
    // a1 + a2 spend the 4 ms budget, so b must not start in the same slice.
    expect(order).toEqual(['a1', 'a2', 'yield', 'b1', 'b2']);
  });

  it('yields before the first item when the slice was already spent outside run()', async () => {
    const clock = fakeClock();
    const yieldFn = vi.fn(() => Promise.resolve());
    const slicer = createSlicer(4, { now: clock.now, yield: yieldFn });
    clock.advance(5);
    const work = vi.fn(() => {
      expect(yieldFn).toHaveBeenCalledTimes(1);
    });
    await slicer.run(['only'], work);
    expect(work).toHaveBeenCalledTimes(1);
    expect(yieldFn).toHaveBeenCalledTimes(1);
  });

  it('stops between items when aborted, rejecting with the signal reason', async () => {
    const clock = fakeClock();
    const controller = new AbortController();
    const slicer = createSlicer(1, {
      now: clock.now,
      yield: () => {
        controller.abort(new Error('navigated away'));
        return Promise.resolve();
      },
    });
    const processed: number[] = [];
    await expect(
      slicer.run(
        [1, 2, 3],
        (item) => {
          processed.push(item);
          clock.advance(2);
        },
        controller.signal,
      ),
    ).rejects.toThrow('navigated away');
    expect(processed).toEqual([1]);
  });

  it('rejects immediately for an already-aborted signal', async () => {
    const slicer = createSlicer(4);
    const controller = new AbortController();
    controller.abort();
    const work = vi.fn();
    await expect(slicer.run([1], work, controller.signal)).rejects.toThrow();
    expect(work).not.toHaveBeenCalled();
  });

  it('maybeYield() yields only once the budget is spent, then starts a new slice', async () => {
    const clock = fakeClock();
    const yieldFn = vi.fn(() => Promise.resolve());
    const slicer = createSlicer(4, { now: clock.now, yield: yieldFn });
    clock.advance(3);
    expect(slicer.shouldYield()).toBe(false);
    await slicer.maybeYield();
    expect(yieldFn).not.toHaveBeenCalled();
    clock.advance(1);
    expect(slicer.shouldYield()).toBe(true);
    await slicer.maybeYield();
    expect(yieldFn).toHaveBeenCalledTimes(1);
    expect(slicer.shouldYield()).toBe(false);
  });

  it('defaults to yieldToMain and validates the budget', async () => {
    const slicer = createSlicer(4);
    expect(slicer.budgetMs).toBe(4);
    await slicer.yield();
    expect(() => createSlicer(0)).toThrow(RangeError);
    expect(() => createSlicer(Number.NaN)).toThrow(RangeError);
  });
});
