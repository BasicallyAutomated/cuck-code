import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_TOKENS_MODULE, resolveTokenSource } from '../brand-tokens.ts';
import { describeFindings, lintWithRules } from '../test-utils.ts';
import { REPO_ROOT } from '../utils.ts';
import { ruleName } from './known-token.ts';

const TOKENS = ['--color-fg', '--color-accent', '--space-2', '--space-0_5', '--radius-md'];
const withTokens = (code: string, tokens: readonly string[] = TOKENS) =>
  lintWithRules({ [ruleName]: [true, { tokens }] }, { code, file: 'packages/ui/src/Button/button.module.css' });

describe(`${ruleName} with the kit prefix`, () => {
  const kit = (code: string) =>
    lintWithRules(
      { [ruleName]: [true, { prefix: 'cc', tokens: TOKENS }] },
      { code, file: 'packages/ui/src/Button/button.module.css' },
    );

  it('accepts --cc- tokens and refuses the unprefixed ones (the negative control of A1.11)', async () => {
    expect(describeFindings(await kit('.a { color: var(--cc-color-fg); margin: var(--cc-space-0_5); }'))).toEqual([]);
    expect(describeFindings(await kit('.a { color: var(--color-fg); }'))).toEqual([
      `${ruleName}: Unknown custom property "--color-fg": not a generated brand token or Base UI variable`,
    ]);
  });

  it('does not invent tokens under the prefix', async () => {
    expect(describeFindings(await kit('.a { color: var(--cc-color-nope); }'))).toHaveLength(1);
  });
});

describe(ruleName, () => {
  it('accepts generated tokens, Base UI runtime variables and private properties defined in the file', async () => {
    const outcome = await withTokens(`
      .a { --_pad: var(--space-2); padding: var(--_pad); color: var(--color-fg); }
      .b { margin: var(--space-0_5); inline-size: var(--_pad); }
      .popup {
        max-block-size: var(--available-height);
        min-inline-size: var(--anchor-width);
        transform-origin: var(--transform-origin);
        inline-size: var(--positioner-width);
        block-size: var(--popup-height);
        inset-inline-start: var(--active-tab-left);
        block-size: var(--collapsible-panel-height);
        block-size: var(--accordion-panel-height);
        block-size: var(--scroll-area-thumb-height);
        z-index: var(--toast-index);
        scale: calc(1 - var(--nested-dialogs) * 0.1);
      }
    `);
    expect(outcome.invalidOptions).toEqual([]);
    expect(describeFindings(outcome)).toEqual([]);
  });

  it('reports unknown tokens with their position', async () => {
    const outcome = await withTokens('.a {\n  color: var(--color-nope);\n}');
    expect(describeFindings(outcome)).toEqual([
      `${ruleName}: Unknown custom property "--color-nope": not a generated brand token or Base UI variable`,
    ]);
    expect(outcome.findings[0]).toMatchObject({ line: 2, column: 14 });
  });

  it('checks references nested in fallbacks and other functions, case-insensitively', async () => {
    const outcome = await withTokens(
      '.a { color: VAR(--color-fg, var(--color-x)); translate: 0 calc(var(--space-y) * -1); }',
    );
    expect(describeFindings(outcome)).toEqual([
      `${ruleName}: Unknown custom property "--color-x": not a generated brand token or Base UI variable`,
      `${ruleName}: Unknown custom property "--space-y": not a generated brand token or Base UI variable`,
    ]);
  });

  it('does not treat look-alikes of Base UI variables as allowed', async () => {
    const outcome = await withTokens('.a { inline-size: var(--anchor-x); block-size: var(--popup); }');
    expect(outcome.findings.map((f) => f.text)).toEqual([
      expect.stringContaining('"--anchor-x"'),
      expect.stringContaining('"--popup"'),
    ]);
  });

  it('requires private properties to be defined in the same file', async () => {
    const outcome = await withTokens('.a { padding: var(--_pad); }');
    expect(describeFindings(outcome)).toEqual([
      `${ruleName}: Unknown private custom property "--_pad": define it in this file`,
    ]);
  });

  it('rejects definitions of non-private custom properties (no shadowing or inventing tokens)', async () => {
    const outcome = await withTokens('.a { --color-fg: var(--color-accent); --button-gap: var(--space-2); }');
    expect(describeFindings(outcome)).toEqual([
      `${ruleName}: Unexpected definition of "--color-fg": only component-private "--_*" properties may be defined outside the generated tokens`,
      `${ruleName}: Unexpected definition of "--button-gap": only component-private "--_*" properties may be defined outside the generated tokens`,
    ]);
  });

  it('reports -var() (an unknown function browsers drop) and still checks the name inside', async () => {
    const outcome = await withTokens('.a { margin-block-start: -var(--space-2); margin-inline: -var(--space-z); }');
    expect(describeFindings(outcome)).toEqual([
      `${ruleName}: Unexpected -var(--space-2): there is no "-var" function (the declaration is dropped); use calc(var(--space-2) * -1)`,
      `${ruleName}: Unexpected -var(--space-z): there is no "-var" function (the declaration is dropped); use calc(var(--space-z) * -1)`,
      `${ruleName}: Unknown custom property "--space-z": not a generated brand token or Base UI variable`,
    ]);
  });

  it('accepts token lists given without the leading dashes', async () => {
    const outcome = await withTokens('.a { color: var(--color-fg); }', ['color-fg']);
    expect(outcome.findings).toEqual([]);
  });

  describe('token source', () => {
    const missing = 'tools/stylelint-plugin-local/__missing__/tokens.ts';

    it('fails loudly when the token generator cannot be loaded', async () => {
      const lint = lintWithRules(
        { [ruleName]: [true, { tokensModule: missing }] },
        { code: '.a { color: var(--color-fg); }', file: 'packages/ui/src/a.module.css' },
      );
      await expect(lint).rejects.toThrow(/cannot load the generated token list.*Refusing to pass/s);
    });

    it('loads lazily: files without token references never touch the generator', async () => {
      const outcome = await lintWithRules(
        { [ruleName]: [true, { tokensModule: missing }] },
        { code: '.a { --_x: 0; inline-size: var(--_x); } .b { inline-size: var(--anchor-width); }' },
      );
      expect(outcome.findings).toEqual([]);
    });

    describe('BRAND_FILE', () => {
      const previous = process.env['BRAND_FILE'];
      afterEach(() => {
        if (previous === undefined) delete process.env['BRAND_FILE'];
        else process.env['BRAND_FILE'] = previous;
      });

      it('defaults to brand/brand.config.ts and the brand generator', () => {
        delete process.env['BRAND_FILE'];
        expect(resolveTokenSource()).toEqual({
          tokensModule: path.join(REPO_ROOT, DEFAULT_TOKENS_MODULE),
          brandFile: path.join(REPO_ROOT, 'brand/brand.config.ts'),
        });
      });

      it('honours BRAND_FILE (resolved against the cwd, like vite.config.ts)', () => {
        process.env['BRAND_FILE'] = 'tests/fixtures/brand-fixture.ts';
        expect(resolveTokenSource().brandFile).toBe(path.resolve('tests/fixtures/brand-fixture.ts'));
      });
    });

    // Pins the naming contract shared with the brand generator; no skip, so a moved generator fails here.
    it('loads the real generated token list for the active brand', async () => {
      const valid = [
        '--color-fg',
        '--color-accent-hover',
        '--color-syntax-built-in',
        '--space-0_5',
        '--radius-full',
        '--font-weight-semibold',
        '--z-tooltip',
        '--focus-ring-color',
        '--layout-history-loader-height',
        '--layout-min-row',
      ];
      const outcome = await lintWithRules(
        { [ruleName]: true },
        {
          code: `.a { ${valid.map((name, i) => `--_v${String(i)}: var(${name});`).join(' ')} color: var(--color-nope); }`,
        },
      );
      expect(describeFindings(outcome)).toEqual([
        `${ruleName}: Unknown custom property "--color-nope": not a generated brand token or Base UI variable`,
      ]);
    });
  });
});
