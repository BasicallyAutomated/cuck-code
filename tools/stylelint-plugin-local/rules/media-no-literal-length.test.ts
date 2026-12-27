import { describe, expect, it } from 'vitest';
import { describeFindings, lintWithRules } from '../test-utils.ts';
import { ruleName } from './media-no-literal-length.ts';

const lint = (code: string) => lintWithRules({ [ruleName]: true }, { code });

describe(ruleName, () => {
  it.each([
    '@media (hover: hover) and (pointer: fine)',
    '@media (prefers-reduced-motion: reduce)',
    '@media (prefers-contrast: more)',
    '@media (forced-colors: active)',
    '@media (min-resolution: 2dppx)',
    '@media (aspect-ratio > 16/9)',
    '@media print',
    '@container sidebar style(--_compact: 1)',
    '@media (width >= 0)',
  ])('accepts %s', async (prelude) => {
    expect(describeFindings(await lint(`${prelude} { .a { display: none; } }`))).toEqual([]);
  });

  it.each([
    ['@media (width >= 600px)', '600px', 'media'],
    ['@media (min-width:40rem)', '40rem', 'media'],
    ['@media screen and (30em <= width < 64em)', '30em', 'media'],
    ['@container (inline-size > 30ch)', '30ch', 'container'],
    ['@CONTAINER card (height < 50vh)', '50vh', 'container'],
  ])('rejects %s', async (prelude, length, atRule) => {
    const findings = describeFindings(await lint(`${prelude} { .a { display: none; } }`));
    expect(findings[0]).toBe(
      `${ruleName}: Unexpected literal length "${length}" in @${atRule}: use :global([data-layout='…']) & (breakpoints come from the brand)`,
    );
  });

  it('reports every literal length with its position', async () => {
    const outcome = await lint('@media (30em <= width < 64em) { .a { display: none; } }');
    expect(outcome.findings.map(({ line, column }) => [line, column])).toEqual([
      [1, 9],
      [1, 25],
    ]);
  });
});
