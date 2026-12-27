/**
 * The integrator (A2b.9): diff3 hunks judged trivial or real, and verify-lanes' integrator checks against the real
 * code (scripts/verify/lanes.ts also runs their mutants).
 */
import { describe, expect, it } from 'vitest';
import { judge, readConflicts, renderHunks } from '../../../server/features/lanes/integrator/conflicts.ts';
import { INTEGRATOR_CHECKS } from '../../../scripts/verify/lib/lanes-integrator-checks.ts';

const conflicted = (main: string[], base: string[], lane: string[]): string =>
  [
    'before',
    '<<<<<<< HEAD',
    ...main,
    '||||||| 1234567',
    ...base,
    '=======',
    ...lane,
    '>>>>>>> 89abcde',
    'after',
    '',
  ].join('\n');

describe('conflict hunks', () => {
  it.each([
    ['the same change', ['x = 1'], ['x = 0'], ['x = 1  '], 'same'],
    ['the same change apart from whitespace', ['f(a, b)'], ['f(a)'], ['f(a,b)'], 'whitespace'],
    ['one side unchanged apart from whitespace', ['  g()'], ['g()'], ['h()'], 'one_side'],
    ['both only added at one spot', ["import a from 'a';"], [], ["import b from 'b';"], 'both_added'],
  ] as const)('%s is trivial (%s)', (_name, main, base, lane, rule) => {
    const verdict = judge({ main, base, lane });
    expect(verdict.kind === 'trivial' ? verdict.rule : verdict.kind).toBe(rule);
  });

  it('a base line changed two ways is real', () => {
    expect(judge({ main: ['a + b + 0'], base: ['a + b'], lane: ['b + a'] })).toEqual({ kind: 'real' });
  });

  it('resolves a file whose every hunk is trivial, keeping a line both sides added once', () => {
    const read = readConflicts('x.ts', conflicted(['one', 'shared'], [], ['shared', 'two']));
    expect(read.resolved).toBe('before\none\nshared\ntwo\nafter\n');
    expect(read.rules).toEqual(['both_added']);
  });

  it('leaves a file with a real hunk unresolved and names its three sides', () => {
    const read = readConflicts('m.ts', conflicted(['a + b + 0'], ['a + b'], ['b + a']));
    expect(read.resolved).toBeNull();
    expect(read.real).toEqual([
      { file: 'm.ts', index: 1, line: 2, main: ['a + b + 0'], base: ['a + b'], lane: ['b + a'] },
    ]);
    expect(renderHunks(read.real, 'main')).toContain('lane: b + a');
  });

  it('answers no hunks for a file without markers or with broken ones', () => {
    expect(readConflicts('a', 'plain\n').hunks).toHaveLength(0);
    expect(readConflicts('b', '<<<<<<< HEAD\nx\n=======\n').resolved).toBeNull();
  });
});

describe('verify-lanes integrator checks, against the real code', () => {
  it.each(Object.keys(INTEGRATOR_CHECKS) as (keyof typeof INTEGRATOR_CHECKS)[])(
    '%s',
    async (name) => {
      await INTEGRATOR_CHECKS[name]();
    },
    60_000,
  );
});
