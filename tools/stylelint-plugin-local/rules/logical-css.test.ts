import { describe, expect, it } from 'vitest';
import { describeFindings, lintWithRules } from '../test-utils.ts';
import { PHYSICAL_PROPERTIES, ruleName } from './logical-css.ts';

const lint = (code: string, fix = false) => lintWithRules({ [ruleName]: true }, { code, fix });

describe(ruleName, () => {
  it.each([...PHYSICAL_PROPERTIES])('reports %s and autofixes it to %s', async (physical, logical) => {
    const outcome = await lint(`.a { ${physical}: 0; }`);
    expect(describeFindings(outcome)).toEqual([
      `${ruleName}: Unexpected physical property "${physical}": use "${logical}"`,
    ]);
    expect((await lint(`.a { ${physical}: 0; }`, true)).output).toBe(`.a { ${logical}: 0; }`);
  });

  it.each([
    ['text-align', 'left', 'start'],
    ['text-align', 'right', 'end'],
    ['text-align-last', 'right', 'end'],
    ['float', 'left', 'inline-start'],
    ['float', 'right', 'inline-end'],
    ['clear', 'left', 'inline-start'],
  ])('reports %s: %s and autofixes it to %s', async (prop, physical, logical) => {
    const outcome = await lint(`.a { ${prop}: ${physical}; }`);
    expect(describeFindings(outcome)).toEqual([
      `${ruleName}: Unexpected physical value "${prop}: ${physical}": use "${logical}"`,
    ]);
    expect((await lint(`.a { ${prop}: ${physical}; }`, true)).output).toBe(`.a { ${prop}: ${logical}; }`);
  });

  it.each([
    ['justify-content: left', 'left', 'justify-content: start'],
    ['justify-self: right', 'right', 'justify-self: end'],
    ['justify-items: safe left', 'left', 'justify-items: safe start'],
    ['place-content: center right', 'right', 'place-content: center end'],
    ['place-self: end left', 'left', 'place-self: end start'],
  ])('reports "%s" and autofixes it', async (declaration, physical, fixed) => {
    const prop = declaration.split(':')[0] ?? '';
    const logical = physical === 'left' ? 'start' : 'end';
    expect(describeFindings(await lint(`.a { ${declaration}; }`))).toEqual([
      `${ruleName}: Unexpected physical value "${prop}: ${physical}": use "${logical}"`,
    ]);
    expect((await lint(`.a { ${declaration}; }`, true)).output).toBe(`.a { ${fixed}; }`);
  });

  it('reports `legacy left` without autofixing it (no logical form exists)', async () => {
    const outcome = await lint('.a { justify-items: legacy left; }', true);
    expect(outcome.output).toBe('.a { justify-items: legacy left; }');
    expect(describeFindings(outcome)).toEqual([
      `${ruleName}: Unexpected physical value "justify-items: left": use "start"`,
    ]);
  });

  it('accepts logical and block-direction physical styling', async () => {
    const code = `.a {
      margin-inline-start: 0; padding-inline: 0; inset-inline-end: 0; border-inline-start: 0;
      border-start-end-radius: 0; text-align: start; text-align: center; float: inline-end;
      justify-content: space-between; justify-self: end; place-items: center start;
      margin-top: 0; top: 0; bottom: 0; border-bottom: 0;
    }`;
    expect(describeFindings(await lint(code))).toEqual([]);
  });

  it('reports box shorthands whose right and left values differ', async () => {
    const outcome = await lint(`.a {
      margin: 0 var(--space-1) 0 var(--space-2);
      padding: var(--a) var(--b) var(--a) var(--c);
      inset: 0 1px 0 2px;
      border-width: 0 thin 0 0;
    }`);
    expect(describeFindings(outcome)).toEqual(
      ['margin', 'padding', 'inset', 'border-width'].map(
        (prop) =>
          `${ruleName}: Unexpected left/right-asymmetric "${prop}" shorthand: use the -inline/-block longhands (or logical corner radii)`,
      ),
    );
  });

  it('accepts symmetric box shorthands', async () => {
    const code =
      '.a { margin: 0 var(--a) 0 var(--a); padding: var(--a) var(--b); inset: 0 auto; gap: var(--a) var(--b); }';
    expect(describeFindings(await lint(code))).toEqual([]);
  });

  it('reports border-radius shorthands that do not mirror, including the elliptical form', async () => {
    const outcome = await lint(`.a {
      border-radius: var(--r) 0 0 var(--r);
      border-radius: var(--r) 0;
      border-radius: var(--r) / var(--r) 0;
    }`);
    expect(outcome.findings).toHaveLength(3);
  });

  it('accepts mirrored border-radius shorthands', async () => {
    const code = `.a {
      border-radius: var(--r);
      border-radius: var(--r) var(--r) 0 0;
      border-radius: 0 0 var(--r) var(--r);
      border-radius: var(--r) / var(--s);
    }`;
    expect(describeFindings(await lint(code))).toEqual([]);
  });
});
