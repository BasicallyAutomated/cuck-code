/**
 * Frame-delta sampler: records the time between consecutive requestAnimationFrame callbacks while a
 * scenario runs (scroll path, stream), then summarizes them. Works in every engine (unlike CDP traces),
 * so Tier-A perf specs gate on frame counts/drops everywhere and Tier-B adds CDP metrics on Chromium.
 *
 * Usable two ways:
 *  - Vitest browser mode: `const sampler = createRafSampler(); sampler.start(); … sampler.stop()`.
 *  - Playwright: `const sampler = await page.evaluateHandle(createRafSampler, {})` (pass the options
 *    object: Playwright's typing rejects an optional parameter with no argument);
 *    `await sampler.evaluate((s) => s.start())` … `await sampler.evaluate((s) => s.stop())`.
 *
 * SELF-CONTAINED on purpose (Playwright serializes the function source): no module-scope references,
 * literal defaults only.
 *
 * Warm up before start(): headless Chromium may not tick rAF for the first ~250 ms of a fresh page, so
 * await one or two frames (or the app's ready signal) first. A run with `frames === 0` means rendering
 * was suspended (hidden page) — hidden-window tests assert that explicitly instead of passing vacuously.
 */

export interface FrameStats {
  /** Delta (ms) between consecutive frames, in order. */
  readonly deltas: readonly number[];
  /** rAF callbacks seen (deltas.length + 1 once at least one frame ran). */
  readonly frames: number;
  readonly p50: number;
  readonly p95: number;
  readonly max: number;
  readonly mean: number;
  /** Frames that should have been presented but were not: Σ max(0, round(delta / budget) − 1). */
  readonly dropped: number;
  /** Deltas longer than 50 ms (the long-task threshold). */
  readonly longFrames: number;
  /** Wall time between start() and stop(). */
  readonly durationMs: number;
  readonly budgetMs: number;
}

export interface RafSampler {
  start(): void;
  /** Stops sampling and summarizes the frames seen since start() (a partial last frame is not counted). */
  stop(): FrameStats;
  readonly running: boolean;
}

export interface RafSamplerOptions {
  /** Frame budget in ms; 16.7 = 60 Hz. */
  readonly budgetMs?: number;
}

export function createRafSampler(options: RafSamplerOptions = {}): RafSampler {
  const budgetMs = options.budgetMs ?? 16.7;
  const percentile = (sorted: readonly number[], p: number): number => {
    if (sorted.length === 0) return 0;
    // Nearest-rank: the smallest value with at least p% of samples at or below it.
    const rank = Math.ceil((p / 100) * sorted.length);
    return sorted[Math.min(sorted.length, Math.max(1, rank)) - 1] ?? 0;
  };
  const round = (value: number): number => Math.round(value * 100) / 100;

  let deltas: number[] = [];
  let frames = 0;
  let last: number | null = null;
  let handle: number | null = null;
  let startedAt = 0;

  const tick = (timestamp: number): void => {
    frames += 1;
    if (last !== null) deltas.push(timestamp - last);
    last = timestamp;
    handle = requestAnimationFrame(tick);
  };

  const summarize = (durationMs: number): FrameStats => {
    const sorted = [...deltas].sort((a, b) => a - b);
    const total = deltas.reduce((sum, delta) => sum + delta, 0);
    return {
      deltas: deltas.map(round),
      frames,
      p50: round(percentile(sorted, 50)),
      p95: round(percentile(sorted, 95)),
      max: round(sorted.at(-1) ?? 0),
      mean: round(deltas.length > 0 ? total / deltas.length : 0),
      dropped: deltas.reduce((sum, delta) => sum + Math.max(0, Math.round(delta / budgetMs) - 1), 0),
      longFrames: deltas.filter((delta) => delta > 50).length,
      durationMs: round(durationMs),
      budgetMs,
    };
  };

  return {
    get running() {
      return handle !== null;
    },
    start() {
      if (handle !== null) cancelAnimationFrame(handle);
      deltas = [];
      frames = 0;
      last = null;
      startedAt = performance.now();
      handle = requestAnimationFrame(tick);
    },
    stop() {
      if (handle !== null) cancelAnimationFrame(handle);
      handle = null;
      return summarize(performance.now() - startedAt);
    },
  };
}
