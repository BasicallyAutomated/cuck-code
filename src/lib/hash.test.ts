import { describe, expect, it } from 'vitest';
import { cyrb53, hashParts, hashString } from './hash.ts';

describe('cyrb53', () => {
  it('matches the published reference vectors', () => {
    // Vectors from the algorithm's reference implementation (bryc/code, "cyrb53").
    expect(cyrb53('a')).toBe(7929297801672961);
    expect(cyrb53('b')).toBe(8684336938537663);
    expect(cyrb53('revenge')).toBe(4051478007546757);
    expect(cyrb53('revenue')).toBe(8309097637345594);
  });

  it('stays within 53 bits and changes with the seed', () => {
    for (const input of ['', 'x', 'hello world', '😀 emoji + 中文']) {
      const value = cyrb53(input);
      expect(Number.isSafeInteger(value)).toBe(true);
      expect(value).toBeGreaterThanOrEqual(0);
      expect(cyrb53(input, 1)).not.toBe(value);
    }
  });

  it('distinguishes near-identical inputs (no collisions over 50k sequential keys)', () => {
    const seen = new Set<number>();
    for (let i = 0; i < 50_000; i++) seen.add(cyrb53(`message-${String(i)}`));
    expect(seen.size).toBe(50_000);
  });
});

describe('hashString', () => {
  it('is the base36 form of cyrb53, at most 11 characters', () => {
    expect(hashString('a')).toBe((7929297801672961).toString(36));
    for (const input of ['', 'a', 'x'.repeat(10_000)]) {
      expect(hashString(input)).toMatch(/^[0-9a-z]{1,11}$/);
    }
  });

  it('is deterministic and hashes UTF-16 code units (lone surrogates included)', () => {
    expect(hashString('\uD83D')).toBe(hashString('\uD83D'));
    expect(hashString('\uD83D')).not.toBe(hashString('\uDE00'));
  });
});

describe('hashParts', () => {
  it('is unambiguous about part boundaries', () => {
    expect(hashParts(['ab', 'c'])).not.toBe(hashParts(['a', 'bc']));
    expect(hashParts(['a', ''])).not.toBe(hashParts(['', 'a']));
    expect(hashParts(['x', 'y'])).toBe(hashParts(['x', 'y']));
  });
});
