import fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import { Lru, type EvictReason } from './lru.ts';

type Log = [string, number, EvictReason][];

function tracked(maxCost: number, cost?: (value: number, key: string) => number) {
  const log: Log = [];
  const lru = new Lru<string, number>({
    maxCost,
    ...(cost ? { cost } : {}),
    onEvict: (key, value, reason) => {
      log.push([key, value, reason]);
    },
  });
  return { lru, log };
}

describe('Lru', () => {
  it('evicts the least recently used entry when the count budget is exceeded', () => {
    const { lru, log } = tracked(2);
    lru.set('a', 1);
    lru.set('b', 2);
    lru.set('c', 3);
    expect([...lru.keys()]).toEqual(['b', 'c']);
    expect(log).toEqual([['a', 1, 'capacity']]);
  });

  it('get() refreshes recency; peek() and has() do not', () => {
    const { lru } = tracked(2);
    lru.set('a', 1);
    lru.set('b', 2);
    expect(lru.peek('a')).toBe(1);
    expect(lru.has('a')).toBe(true);
    lru.set('c', 3);
    expect(lru.has('a')).toBe(false);

    lru.set('a', 1);
    expect(lru.get('b')).toBeUndefined();
    expect(lru.get('c')).toBe(3);
    lru.set('d', 4);
    expect([...lru.keys()]).toEqual(['c', 'd']);
  });

  it('enforces a cost budget, evicting as many old entries as needed', () => {
    const { lru, log } = tracked(10, (value) => value);
    lru.set('a', 4);
    lru.set('b', 4);
    lru.set('c', 2);
    expect(lru.totalCost).toBe(10);
    lru.set('d', 7);
    expect(log).toEqual([
      ['a', 4, 'capacity'],
      ['b', 4, 'capacity'],
    ]);
    expect(lru.totalCost).toBe(9);
    expect([...lru.keys()]).toEqual(['c', 'd']);
  });

  it('accepts an explicit per-call cost', () => {
    const { lru } = tracked(5);
    lru.set('a', 1, 3);
    lru.set('b', 2, 3);
    expect([...lru.keys()]).toEqual(['b']);
    expect(lru.totalCost).toBe(3);
  });

  it('rejects an entry larger than the whole budget and drops the stale value under its key', () => {
    const { lru, log } = tracked(5, (value) => value);
    lru.set('a', 2);
    lru.set('b', 1);
    expect(lru.set('a', 9)).toBe(false);
    expect(lru.has('a')).toBe(false);
    expect(lru.get('b')).toBe(1);
    expect(lru.totalCost).toBe(1);
    expect(log).toEqual([
      ['a', 2, 'replaced'],
      ['a', 9, 'rejected'],
    ]);
  });

  it('reports replacements only when the value actually changes', () => {
    const { lru, log } = tracked(3);
    lru.set('a', 1);
    lru.set('a', 1);
    lru.set('a', 2);
    expect(log).toEqual([['a', 1, 'replaced']]);
    expect(lru.size).toBe(1);
    expect(lru.totalCost).toBe(1);
  });

  it('delete, deleteWhere and clear release values with their reasons', () => {
    const { lru, log } = tracked(10);
    for (const [key, value] of [
      ['c1:m1', 1],
      ['c1:m2', 2],
      ['c2:m1', 3],
      ['c3:m1', 4],
    ] as const) {
      lru.set(key, value);
    }
    expect(lru.delete('missing')).toBe(false);
    expect(lru.delete('c3:m1')).toBe(true);
    expect(lru.deleteWhere((key) => key.startsWith('c1:'))).toBe(2);
    expect([...lru.keys()]).toEqual(['c2:m1']);
    lru.clear();
    expect(lru.size).toBe(0);
    expect(lru.totalCost).toBe(0);
    expect(log).toEqual([
      ['c3:m1', 4, 'deleted'],
      ['c1:m1', 1, 'deleted'],
      ['c1:m2', 2, 'deleted'],
      ['c2:m1', 3, 'cleared'],
    ]);
  });

  it('resize() shrinks immediately, oldest first', () => {
    const { lru, log } = tracked(4);
    for (const key of ['a', 'b', 'c', 'd']) lru.set(key, 0);
    lru.resize(1);
    expect([...lru.keys()]).toEqual(['d']);
    expect(log.map(([key]) => key)).toEqual(['a', 'b', 'c']);
    expect(lru.maxCost).toBe(1);
  });

  it('iterates least to most recently used without touching recency', () => {
    const { lru } = tracked(3);
    lru.set('a', 1);
    lru.set('b', 2);
    lru.get('a');
    expect([...lru]).toEqual([
      ['b', 2],
      ['a', 1],
    ]);
    expect([...lru.entries()]).toEqual([...lru]);
  });

  describe('re-entrant use during deleteWhere and iteration', () => {
    /** Fails fast instead of hanging the run if a walk ever revisits moved entries. */
    function guarded<T extends unknown[]>(limit: number, body: (...args: T) => boolean): (...args: T) => boolean {
      let calls = 0;
      return (...args) => {
        calls++;
        if (calls > limit) throw new Error(`runaway: ${String(calls)} calls`);
        return body(...args);
      };
    }

    it('a predicate that calls get() visits each entry once and terminates', () => {
      const { lru } = tracked(10);
      for (const key of ['a', 'b', 'c']) lru.set(key, 1);
      const visited: string[] = [];
      const removed = lru.deleteWhere(
        guarded(10, (key: string) => {
          visited.push(key);
          lru.get(key);
          return key === 'b';
        }),
      );
      expect(visited).toEqual(['a', 'b', 'c']);
      expect(removed).toBe(1);
      expect([...lru.keys()]).toEqual(['a', 'c']);
    });

    it('skips entries the predicate removed or replaced, and keeps the cost consistent', () => {
      const { lru, log } = tracked(10, (value) => value);
      for (const key of ['a', 'b', 'c', 'd']) lru.set(key, 1);
      const removed = lru.deleteWhere((key) => {
        if (key === 'a') {
          lru.delete('b');
          lru.set('c', 2);
        }
        return true;
      });
      // 'a' and 'd' selected; 'b' was already gone and 'c' is a replacement the predicate never saw.
      expect(removed).toBe(2);
      expect([...lru.entries()]).toEqual([['c', 2]]);
      expect(lru.totalCost).toBe(2);
      expect(log).toEqual([
        ['b', 1, 'deleted'],
        ['c', 1, 'replaced'],
        ['a', 1, 'deleted'],
        ['d', 1, 'deleted'],
      ]);
    });

    it('a predicate whose set() evicts by capacity does not double-release', () => {
      const { lru, log } = tracked(3);
      for (const key of ['a', 'b', 'c']) lru.set(key, 1);
      const removed = lru.deleteWhere((key) => {
        if (key === 'a') lru.set('z', 9); // evicts 'a' ('b' and 'c' remain)
        return true;
      });
      expect(removed).toBe(2);
      expect([...lru.keys()]).toEqual(['z']);
      expect(log.filter(([key]) => key === 'a')).toEqual([['a', 1, 'capacity']]);
    });

    it('iteration whose body calls get() visits each key once and terminates', () => {
      const { lru } = tracked(10);
      for (const key of ['a', 'b', 'c']) lru.set(key, 1);
      const step = guarded(10, (key: string) => lru.get(key) !== undefined);
      const visited: string[] = [];
      for (const key of lru.keys()) {
        step(key);
        visited.push(key);
      }
      for (const [key] of lru) step(key);
      expect(visited).toEqual(['a', 'b', 'c']);
    });

    it('iteration skips entries removed meanwhile and yields current values', () => {
      const { lru } = tracked(10);
      for (const key of ['a', 'b', 'c']) lru.set(key, 1);
      const seen: [string, number][] = [];
      for (const [key, value] of lru.entries()) {
        if (key === 'a') {
          lru.delete('b');
          lru.set('c', 3);
          lru.set('d', 4);
        }
        seen.push([key, value]);
      }
      expect(seen).toEqual([
        ['a', 1],
        ['c', 3],
      ]);
    });
  });

  it('runs onEvict after the cache is consistent, so callbacks may re-enter it', () => {
    const seen: number[] = [];
    const lru = new Lru<string, number>({
      maxCost: 2,
      onEvict: (key, _value, reason) => {
        seen.push(lru.size);
        if (reason === 'capacity' && key === 'a') lru.set('a-archived', -1);
      },
    });
    lru.set('a', 1);
    lru.set('b', 2);
    lru.set('c', 3);
    expect(seen[0]).toBe(2);
    expect(lru.has('a-archived')).toBe(true);
    expect(lru.size).toBeLessThanOrEqual(2);
  });

  it('rejects invalid budgets and costs', () => {
    expect(() => new Lru({ maxCost: -1 })).toThrow(RangeError);
    expect(() => new Lru({ maxCost: Number.NaN })).toThrow(RangeError);
    const lru = new Lru<string, number>({ maxCost: 10, cost: () => Number.POSITIVE_INFINITY });
    expect(() => lru.set('a', 1)).toThrow(RangeError);
    expect(() => {
      lru.resize(-5);
    }).toThrow(RangeError);
  });

  it('evaluates the cost function once per set', () => {
    const cost = vi.fn(() => 1);
    const lru = new Lru<string, number>({ maxCost: 5, cost });
    lru.set('a', 1);
    lru.get('a');
    lru.delete('a');
    expect(cost).toHaveBeenCalledTimes(1);
  });

  it('behaves like a reference model under random operations', () => {
    type Op =
      { type: 'set'; key: number; cost: number } | { type: 'get'; key: number } | { type: 'delete'; key: number };
    const op: fc.Arbitrary<Op> = fc.oneof(
      fc.record({ type: fc.constant('set' as const), key: fc.nat(8), cost: fc.integer({ min: 0, max: 6 }) }),
      fc.record({ type: fc.constant('get' as const), key: fc.nat(8) }),
      fc.record({ type: fc.constant('delete' as const), key: fc.nat(8) }),
    );
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 12 }), fc.array(op, { maxLength: 60 }), (maxCost, ops) => {
        const lru = new Lru<number, number>({ maxCost });
        // Model: array of [key, cost], least recent first.
        let model: [number, number][] = [];
        for (const step of ops) {
          if (step.type === 'set') {
            model = model.filter(([key]) => key !== step.key);
            const stored = lru.set(step.key, step.cost, step.cost);
            if (step.cost <= maxCost) {
              model.push([step.key, step.cost]);
              let total = model.reduce((sum, [, cost]) => sum + cost, 0);
              while (total > maxCost) {
                const evicted = model.shift();
                total -= evicted?.[1] ?? 0;
              }
            }
            expect(stored).toBe(step.cost <= maxCost);
          } else if (step.type === 'get') {
            const index = model.findIndex(([key]) => key === step.key);
            const entry = model[index];
            if (entry) model = [...model.slice(0, index), ...model.slice(index + 1), entry];
            expect(lru.get(step.key)).toBe(entry?.[1]);
          } else {
            expect(lru.delete(step.key)).toBe(model.some(([key]) => key === step.key));
            model = model.filter(([key]) => key !== step.key);
          }
          expect([...lru.keys()]).toEqual(model.map(([key]) => key));
          expect(lru.totalCost).toBe(model.reduce((sum, [, cost]) => sum + cost, 0));
          expect(lru.totalCost).toBeLessThanOrEqual(maxCost);
        }
      }),
    );
  });
});
