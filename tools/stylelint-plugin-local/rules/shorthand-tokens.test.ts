import { describe, expect, it } from 'vitest';
import { describeFindings, lintWithRules } from '../test-utils.ts';
import { ruleName } from './shorthand-tokens.ts';

const lint = (code: string) => lintWithRules({ [ruleName]: true }, { code }).then(describeFindings);
const FONT = `${ruleName}: Unexpected font shorthand: use a CSS-wide keyword, or font-family/font-size/font-weight/line-height with tokens`;
const timing = (value: string, prop: string) =>
  `${ruleName}: Unexpected "${value}" in ${prop}: use the --duration-* and --easing-* tokens`;

describe(ruleName, () => {
  it('accepts font shorthands that are a CSS-wide keyword', async () => {
    expect(await lint('.a { font: inherit; } .b { font: unset; } .c { font: revert-layer; }')).toEqual([]);
  });

  it('rejects every other font shorthand, a single var() included (no composite font token exists)', async () => {
    expect(
      await lint(
        '.a { font: 1rem/1.4 var(--font-sans); } .b { font: bold var(--font-size-md) var(--font-mono); } .c { font: var(--font-sans); }',
      ),
    ).toEqual([FONT, FONT, FONT]);
  });

  it('accepts transition/animation lists built from tokens and non-timing keywords', async () => {
    const code = `.a {
      transition: opacity var(--duration-fast) var(--easing-standard), transform var(--duration-base) var(--easing-exit) 0s;
      animation: fade var(--duration-slow) var(--easing-standard) infinite both, spin var(--duration-slow) linear infinite;
    }`;
    expect(await lint(code)).toEqual([]);
  });

  it('rejects raw durations and easing in transition/animation lists', async () => {
    const code = `.a {
      transition: opacity var(--duration-fast) var(--easing-standard), transform 200ms ease-out;
      animation: fade var(--duration-slow) cubic-bezier(0.2, 0, 0, 1), spin 1s steps(4) infinite, x var(--d) linear(0, 1);
    }`;
    expect(await lint(code)).toEqual([
      timing('200ms', 'transition'),
      timing('ease-out', 'transition'),
      timing('cubic-bezier()', 'animation'),
      timing('1s', 'animation'),
      timing('steps()', 'animation'),
      timing('linear()', 'animation'),
    ]);
  });

  it('leaves single-segment values to declaration-strict-value', async () => {
    expect(await lint('.a { transition: opacity 200ms ease; }')).toEqual([]);
  });
});
