/**
 * Seeded randomness for mock generators. Every generator is a pure function of (seed, identity), so
 * the same seed always produces the same conversations, threads and items — in the worker, in jsdom and
 * in Playwright — and any single message can be produced on its own (`message(i) = f(seed, id, i)`),
 * which is what lets a 10,000-message thread be served without materializing it.
 *
 * Environment-neutral (main thread, workers, Node).
 */
import { hashParts } from '../lib/hash.ts';

/** mulberry32: tiny, fast, good enough for test data (never for anything security-related). */
function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A 32-bit seed derived from any mix of numbers and strings (order- and boundary-sensitive). */
export function deriveSeed(...parts: readonly (string | number)[]): number {
  // hashParts length-prefixes each part, so ('ab','c') and ('a','bc') differ.
  return Number.parseInt(hashParts(parts.map(String)), 36) >>> 0;
}

export class Rng {
  readonly #next: () => number;

  constructor(seed: number) {
    this.#next = mulberry32(seed);
  }

  /** Derived generator for a sub-structure, so adding draws in one place never shifts another. */
  static for(...parts: readonly (string | number)[]): Rng {
    return new Rng(deriveSeed(...parts));
  }

  /** Uniform in [0, 1). */
  next(): number {
    return this.#next();
  }

  /** Uniform integer in [min, max] (inclusive). */
  int(min: number, max: number): number {
    return min + Math.floor(this.#next() * (max - min + 1));
  }

  chance(probability: number): boolean {
    return this.#next() < probability;
  }

  pick<T>(items: readonly T[]): T {
    if (items.length === 0) throw new RangeError('Rng.pick: empty list');
    return items[Math.floor(this.#next() * items.length)] as T;
  }

  /** Picks by relative weight: `weighted([['a', 3], ['b', 1]])` yields 'a' three times as often. */
  weighted<T>(entries: readonly (readonly [T, number])[]): T {
    const total = entries.reduce((sum, [, weight]) => sum + weight, 0);
    let roll = this.#next() * total;
    for (const [value, weight] of entries) {
      roll -= weight;
      if (roll < 0) return value;
    }
    const last = entries.at(-1);
    if (!last) throw new RangeError('Rng.weighted: empty list');
    return last[0];
  }

  /** `count` distinct picks (order random); fewer if the list is shorter. */
  sample<T>(items: readonly T[], count: number): T[] {
    const pool = [...items];
    const out: T[] = [];
    while (out.length < count && pool.length > 0) {
      const index = Math.floor(this.#next() * pool.length);
      out.push(pool.splice(index, 1)[0] as T);
    }
    return out;
  }
}
