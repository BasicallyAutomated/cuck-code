/**
 * Pure-function tests for recovery settings (migration 0041, ./recovery-settings.ts):
 * `cleanAccountCycle` (array/JSON-string cleaning: duplicates, non-strings, too-long entries,
 * the cap, malformed JSON) and `accountsToCycle` (cycle order starting after `current`, wrapping,
 * `current` last; not-in-list; empty list; single-entry list). No database.
 */
import { describe, expect, it } from 'vitest';
import {
  accountsToCycle,
  cleanAccountCycle,
  MAX_ACCOUNT_CYCLE,
  NO_RECOVERY_SETTINGS,
  type RecoverySettings,
} from './recovery-settings.ts';

// ---------------------------------------------------------------------------
// cleanAccountCycle
// ---------------------------------------------------------------------------

describe('cleanAccountCycle', () => {
  it('passes a valid array through unchanged', () => {
    expect(cleanAccountCycle(['a', 'b', 'c'])).toEqual(['a', 'b', 'c']);
  });

  it('removes duplicate entries, keeping the first occurrence', () => {
    expect(cleanAccountCycle(['a', 'b', 'a', 'c', 'b'])).toEqual(['a', 'b', 'c']);
  });

  it('removes non-string entries', () => {
    expect(cleanAccountCycle(['a', 1, null, 'b', undefined, true, 'c'])).toEqual(['a', 'b', 'c']);
  });

  it('removes empty strings', () => {
    expect(cleanAccountCycle(['', 'a', '', 'b'])).toEqual(['a', 'b']);
  });

  it('removes entries longer than 120 characters', () => {
    const long120 = 'x'.repeat(120);
    const long121 = 'x'.repeat(121);
    expect(cleanAccountCycle([long120, 'a', long121])).toEqual([long120, 'a']);
  });

  it('accepts a JSON string of an array', () => {
    expect(cleanAccountCycle('["a","b","c"]')).toEqual(['a', 'b', 'c']);
  });

  it('removes non-strings and duplicates from a JSON string', () => {
    expect(cleanAccountCycle('["a",1,"a","b"]')).toEqual(['a', 'b']);
  });

  it('returns [] for malformed JSON', () => {
    expect(cleanAccountCycle('not json')).toEqual([]);
    expect(cleanAccountCycle('{bad}')).toEqual([]);
  });

  it('returns [] for a JSON string that is not an array', () => {
    expect(cleanAccountCycle('{"a":1}')).toEqual([]);
    expect(cleanAccountCycle('"a"')).toEqual([]);
    expect(cleanAccountCycle('42')).toEqual([]);
    expect(cleanAccountCycle('null')).toEqual([]);
  });

  it('returns [] for a non-array, non-string value', () => {
    expect(cleanAccountCycle(123)).toEqual([]);
    expect(cleanAccountCycle(null)).toEqual([]);
    expect(cleanAccountCycle(undefined)).toEqual([]);
    expect(cleanAccountCycle({})).toEqual([]);
    expect(cleanAccountCycle('a')).toEqual([]); // a plain string that is not JSON
  });

  it('caps the result at MAX_ACCOUNT_CYCLE entries', () => {
    const items = Array.from({ length: MAX_ACCOUNT_CYCLE + 10 }, (_, i) => `acc-${String(i)}`);
    const result = cleanAccountCycle(items);
    expect(result).toHaveLength(MAX_ACCOUNT_CYCLE);
    expect(result[0]).toBe('acc-0');
    expect(result[MAX_ACCOUNT_CYCLE - 1]).toBe(`acc-${String(MAX_ACCOUNT_CYCLE - 1)}`);
  });

  it('counts the cap after removing duplicates and non-strings', () => {
    // 32 valid + 32 duplicates of the first + 10 non-strings -> 32
    const valid = Array.from({ length: MAX_ACCOUNT_CYCLE }, (_, i) => `acc-${String(i)}`);
    const dups = Array.from({ length: MAX_ACCOUNT_CYCLE }, (_, i) => valid[i % MAX_ACCOUNT_CYCLE]);
    const junk = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    expect(cleanAccountCycle([...valid, ...dups, ...junk])).toHaveLength(MAX_ACCOUNT_CYCLE);
  });

  it('returns [] for an empty array', () => {
    expect(cleanAccountCycle([])).toEqual([]);
    expect(cleanAccountCycle('[]')).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// accountsToCycle
// ---------------------------------------------------------------------------

const settings = (accountCycle: readonly string[]): RecoverySettings => ({
  ...NO_RECOVERY_SETTINGS,
  accountCycle,
});

describe('accountsToCycle', () => {
  it('starts after `current`, wraps round, with `current` last: [a,b,c], current b -> [c,a,b]', () => {
    expect(accountsToCycle(settings(['a', 'b', 'c']), 'b')).toEqual(['c', 'a', 'b']);
  });

  it('with `current` not in the list, returns the list as-is: [a,b,c], current x -> [a,b,c]', () => {
    expect(accountsToCycle(settings(['a', 'b', 'c']), 'x')).toEqual(['a', 'b', 'c']);
  });

  it('with `current` last in the list, wraps to start: [a,b,c], current c -> [a,b,c]', () => {
    expect(accountsToCycle(settings(['a', 'b', 'c']), 'c')).toEqual(['a', 'b', 'c']);
  });

  it('with `current` first in the list, shifts by one: [a,b,c], current a -> [b,c,a]', () => {
    expect(accountsToCycle(settings(['a', 'b', 'c']), 'a')).toEqual(['b', 'c', 'a']);
  });

  it('returns the list as-is when `current` is null: [a,b,c], null -> [a,b,c]', () => {
    expect(accountsToCycle(settings(['a', 'b', 'c']), null)).toEqual(['a', 'b', 'c']);
  });

  it('returns [] for an empty cycle, any `current`', () => {
    expect(accountsToCycle(settings([]), 'a')).toEqual([]);
    expect(accountsToCycle(settings([]), null)).toEqual([]);
  });

  it('single-entry list: [a], current a -> [a] (a is last and the only entry)', () => {
    expect(accountsToCycle(settings(['a']), 'a')).toEqual(['a']);
  });

  it('single-entry list: [a], current b -> [a] (b not in list)', () => {
    expect(accountsToCycle(settings(['a']), 'b')).toEqual(['a']);
  });
});
