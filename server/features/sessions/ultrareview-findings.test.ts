/**
 * Reading an Ultrareview's printed payload defensively (./ultrareview-findings.ts), and saying a failure plainly
 * (./ultrareview.ts `failureText`), with the version gate and the target rule beside them.
 */
import { describe, expect, it } from 'vitest';
import { readFindings } from './ultrareview-findings.ts';
import { failureText, ultrareviewArgs, ultrareviewTarget, versionAtLeast } from './ultrareview.ts';

describe('the findings of an Ultrareview', () => {
  it('reads a list at the top or under a known key, each field under its common names', () => {
    expect(readFindings('[{"file":"a.ts","line":3,"severity":"low","title":"T","description":"D"}]')).toEqual({
      findings: [{ file: 'a.ts', line: 3, severity: 'low', title: 'T', description: 'D' }],
      total: 1,
    });
    const nested = readFindings(
      JSON.stringify({
        result: {
          findings: [
            { location: { path: 'b.ts', start_line: 9 }, priority: 2, summary: 'S', explanation: 'E' },
            { message: 'only a message' },
            'a bare string finding',
            { nothing: true },
          ],
        },
      }),
    );
    expect(nested?.findings).toEqual([
      { file: 'b.ts', line: 9, severity: '2', title: 'S', description: 'E' },
      { file: null, line: null, severity: null, title: '', description: 'only a message' },
      { file: null, line: null, severity: null, title: 'a bare string finding', description: null },
    ]);
    expect(nested?.total).toBe(3);
  });

  it('takes the last JSON line after progress, and reads nothing it cannot', () => {
    expect(readFindings('Launching…\n{"bugs":[{"title":"x"}]}')?.findings).toHaveLength(1);
    expect(readFindings('{"bugs":[]}')).toEqual({ findings: [], total: 0 });
    expect(readFindings('')).toBeNull();
    expect(readFindings('No bugs found.')).toBeNull();
    expect(readFindings('{"summary":"fine"}')).toBeNull();
  });

  it('caps what it keeps: 200 findings, each text bounded', () => {
    const many = readFindings(JSON.stringify(Array.from({ length: 250 }, (_, at) => ({ title: `t${String(at)}` }))));
    expect(many?.findings).toHaveLength(200);
    expect(many?.total).toBe(250);
    const long = readFindings(JSON.stringify([{ title: 'x'.repeat(5_000) }]));
    expect(long?.findings[0]?.title).toHaveLength(500);
  });
});

describe('an Ultrareview’s rules', () => {
  it('a target is empty, a PR number or a strict ref', () => {
    expect(ultrareviewTarget(undefined)).toBeNull();
    expect(ultrareviewTarget('  ')).toBeNull();
    expect(ultrareviewTarget('1234')).toBe('1234');
    expect(ultrareviewTarget('origin/main')).toBe('origin/main');
    expect(ultrareviewTarget('v1.2.3')).toBe('v1.2.3');
    expect(ultrareviewTarget('3f2a9c1')).toBe('3f2a9c1');
    for (const bad of ['--post', '-x', '0', '../x', 'a..b', 'a//b', 'a/.b', 'a/', 'a.', 'x.lock', 'a b', 'a;b', '$(x)'])
      expect(() => ultrareviewTarget(bad), bad).toThrow();
  });

  it('the arguments put the target before the flags, one per element', () => {
    expect(ultrareviewArgs(null, 45)).toEqual([
      'ultrareview',
      '--json',
      '--trust-workspace',
      '--no-post',
      '--timeout',
      '45',
    ]);
    expect(ultrareviewArgs('12', 10)[1]).toBe('12');
  });

  it('the version gate', () => {
    expect(versionAtLeast('2.1.330', '2.1.309')).toBe(true);
    expect(versionAtLeast('2.1.309', '2.1.309')).toBe(true);
    expect(versionAtLeast('2.1.227', '2.1.309')).toBe(false);
    expect(versionAtLeast('1.9.999', '2.1.309')).toBe(false);
    expect(versionAtLeast(null, '2.1.309')).toBe(true);
  });

  it('a failure is said plainly from what the CLI printed', () => {
    expect(failureText(1, 'Error: Workspace not trusted')).toMatch(/did not trust/);
    expect(failureText(1, 'error: unknown command ultrareview')).toMatch(/update Claude Code/);
    expect(failureText(1, 'Error: not logged in. Run /login')).toMatch(/claude\.ai/);
    expect(failureText(1, 'Turn on usage credits to run a paid review')).toMatch(/usage credits/);
    expect(failureText(130, '')).toMatch(/interrupted/);
    expect(failureText(1, 'something odd\nthe last line')).toBe('Ultrareview stopped (exit 1): the last line');
    // Its progress names claude.ai (the review's link) on every run: that alone is not a sign-in failure.
    expect(failureText(1, 'Review at https://claude.ai/code/abc\nError: cloud session errored')).toMatch(/exit 1/);
  });
});
