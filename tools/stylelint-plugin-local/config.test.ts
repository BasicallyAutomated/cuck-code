/**
 * Integration: the repository stylelint.config.js (loaded by Stylelint itself, so the local plugin goes through
 * Node's type stripping exactly as in `pnpm lint:css`), against the real generated token list — no skips: a
 * missing or moved generator must fail this suite, not silently shrink it.
 */
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import browserslist from 'browserslist';
import { browserslistToTargets, transform } from 'lightningcss';
import stylelint from 'stylelint';
import { describe, expect, it } from 'vitest';
import { BROWSERSLIST } from '../../config/targets.ts';
import { DEFAULT_TOKENS_MODULE, loadTokenNames } from './brand-tokens.ts';
import { VALID_FIXTURES } from './fixtures.ts';
import { describeFindings, lintWithRepoConfig, rulesOf } from './test-utils.ts';
import { REPO_ROOT } from './utils.ts';

const UI = 'packages/ui/src/Example/example.module.css';
const FEATURE = 'src/features/chat/example.module.css';
const APP = 'src/app/shell/example.module.css';

const inComponents = (body: string) => `@layer components {\n  .a {\n    ${body}\n  }\n}\n`;
const inFeatures = (rule: string) => `@layer features {\n  ${rule}\n}\n`;

/** Same targets as vite.config.ts hands Lightning CSS. */
const TARGETS = browserslistToTargets(browserslist([...BROWSERSLIST]));

describe('stylelint.config.js', () => {
  describe('valid fixtures', () => {
    it.each(Object.entries(VALID_FIXTURES))('accepts the %s fixture', async (_name, fixture) => {
      const outcome = await lintWithRepoConfig(fixture);
      expect(outcome.invalidOptions).toEqual([]);
      expect(describeFindings(outcome)).toEqual([]);
    });

    it.each(Object.entries(VALID_FIXTURES))('compiles the %s fixture with Lightning CSS', (_name, { file, code }) => {
      const output = transform({
        filename: file,
        code: Buffer.from(code),
        cssModules: file.endsWith('.module.css'),
        targets: TARGETS,
      });
      expect(output.warnings).toEqual([]);
    });
  });

  it.each([
    ['scale-unlimited/declaration-strict-value', inComponents('padding: 1rem;')],
    ['scale-unlimited/declaration-strict-value', inComponents('transition: opacity var(--duration-fast) ease;')],
    ['scale-unlimited/declaration-strict-value', inComponents('z-index: 10;')],
    ['color-no-hex', inComponents('color: #fff;')],
    ['color-named', inComponents('color: red;')],
    ['function-disallowed-list', inComponents('background-color: rgb(0 0 0 / 50%);')],
    ['function-disallowed-list', inComponents('color: color-mix(in oklab, var(--color-fg) 50%, transparent);')],
    ['function-disallowed-list', inComponents('color: light-dark(var(--color-fg), var(--color-bg));')],
    ['unit-disallowed-list', inComponents('inline-size: 20px;')],
    ['declaration-no-important', inComponents('display: none !important;')],
    ['property-disallowed-list', inComponents('composes: b;')],
    ['local/known-token', inComponents('color: var(--color-unknown);')],
    ['local/known-token', inComponents('margin-block-start: -var(--space-2);')],
    ['local/token-math', inComponents('padding: calc(var(--space-2) + 1rem);')],
    ['local/token-math', inComponents('z-index: var(--z-popover, 9999);')],
    ['local/scrollbar-gate', inComponents('scrollbar-width: none;')],
    ['local/layer-by-path', '.a {\n  display: grid;\n}\n'],
    ['local/layer-by-path', "@import url('./b.css');\n"],
    ['local/logical-css', inComponents('margin-left: var(--space-2);')],
    ['local/logical-css', inComponents('justify-content: left;')],
    [
      'local/media-no-literal-length',
      '@media (width >= 40rem) {\n  @layer components {\n    .a {\n      display: none;\n    }\n  }\n}\n',
    ],
    ['local/shorthand-tokens', inComponents('font: var(--font-size-md) / 1.5 var(--font-sans);')],
    ['local/shorthand-tokens', inComponents('font: var(--font-sans);')],
    ['plugin/no-unsupported-browser-features', inComponents('content-visibility: auto;')],
  ])('reports %s', async (rule, code) => {
    const outcome = await lintWithRepoConfig({ code, file: UI });
    expect(outcome.invalidOptions).toEqual([]);
    expect(rulesOf(outcome)).toContain(rule);
  });

  it('lints every CSS file under src/ (no ignored names)', async () => {
    const outcome = await lintWithRepoConfig({
      code: inComponents('color: #f00;'),
      file: 'packages/ui/src/a/x.generated.css',
    });
    expect(rulesOf(outcome)).toContain('color-no-hex');
  });

  describe('component-private properties and fallbacks cannot launder raw values', () => {
    it.each([
      ['--_z: 9999;\n    z-index: var(--_z);', '"9999" in "--_z" (used by "z-index")'],
      ['--_o: 0.5;\n    opacity: var(--_o);', '"0.5" in "--_o" (used by "opacity")'],
      ['--_lh: 1.7;\n    line-height: var(--_lh);', '"1.7" in "--_lh" (used by "line-height")'],
      ['--_fw: 800;\n    font-weight: var(--_fw);', '"800" in "--_fw" (used by "font-weight")'],
      ['--_e: ease-in;\n    transition: opacity var(--duration-fast) var(--_e);', '"ease-in" in "--_e"'],
      [
        '--_e: cubic-bezier(0.1, 0.7, 1, 0.1);\n    transition: opacity var(--duration-fast) var(--_e);',
        '"cubic-bezier()" in "--_e"',
      ],
      ['--_r: 37%;\n    border-radius: var(--_r);', '"37%" in "--_r" (used by "border-radius")'],
      ["--_ff: 'Comic Sans MS', cursive;\n    font-family: var(--_ff);", '"Comic Sans MS" in "--_ff"'],
      ['--_a: 3;\n    --_b: var(--_a);\n    z-index: var(--_b);', '"3" in "--_a" (used by "z-index")'],
      ['--_z: var(--z-sticky);\n    z-index: var(--_z, 9999);', '"9999" in a var() fallback for "z-index"'],
      [
        '--_z: var(--z-sticky);\n    font-family: var(--_z, Garamond);',
        '"Garamond" in a var() fallback for "font-family"',
      ],
      ['font-family: var(--font-sans, Garamond);', 'fallback in var(--font-sans)'],
    ])('rejects %s', async (body, expected) => {
      const outcome = await lintWithRepoConfig({ code: inComponents(body), file: UI });
      const tokenMath = outcome.findings.filter((finding) => finding.rule === 'local/token-math');
      expect(tokenMath.map((finding) => finding.text)).toContainEqual(expect.stringContaining(expected));
    });
  });

  it.each([FEATURE, APP])('restricts selectors in feature/app modules (%s)', async (file) => {
    const outcome = await lintWithRepoConfig({
      file,
      code: inFeatures(
        `.a span,\n  .a[data-state='open'],\n  .a > *,\n  #main,\n  :global(.dark) .a,\n  .a :disabled {\n    display: none;\n  }`,
      ),
    });
    expect(rulesOf(outcome)).toEqual([
      'local/feature-module',
      'selector-max-attribute',
      'selector-max-id',
      'selector-max-type',
      'selector-max-universal',
    ]);
  });

  it('rejects !important in feature modules (it would beat the UI library whatever the layer order)', async () => {
    const code = inFeatures('.toolbar:focus-visible {\n    outline: none !important;\n  }');
    expect(rulesOf(await lintWithRepoConfig({ code, file: FEATURE }))).toEqual(['declaration-no-important']);
  });

  it('rejects feature-module rules that style elements the module does not own', async () => {
    const code = inFeatures(
      ":root,\n  .list > :nth-child(odd),\n  :global([data-layout='compact']) {\n    overflow: hidden;\n  }",
    );
    expect(rulesOf(await lintWithRepoConfig({ code, file: FEATURE }))).toEqual(['local/feature-module']);
  });

  it('does not apply the feature-module restrictions to the UI library', async () => {
    const code = inComponents("display: grid;\n  }\n\n  .a span,\n  .a[data-state='open'] {\n    display: none;");
    expect(describeFindings(await lintWithRepoConfig({ code, file: UI }))).toEqual([]);
  });

  describe('suppressions', () => {
    it('rejects blanket disables', async () => {
      const code = `/* stylelint-disable */\n${inComponents('color: var(--color-fg);')}`;
      expect(rulesOf(await lintWithRepoConfig({ code, file: UI }))).toContain('--report-unscoped-disables');
    });

    it.each([
      ['color-no-hex', 'color: #fff;'],
      ['declaration-no-important', 'display: none !important;'],
      ['property-disallowed-list', 'composes: b;'],
    ])('rejects disabling the locked rule %s even with a reason', async (rule, declaration) => {
      const code = inComponents(`/* stylelint-disable-next-line ${rule} -- exception */\n    ${declaration}`);
      const outcome = await lintWithRepoConfig({ code, file: UI });
      expect(outcome.findings.map((f) => f.text)).toContain(`Rule "${rule}" may not be disabled`);
    });

    it('requires a reason for any other disable', async () => {
      const code = inComponents('/* stylelint-disable-next-line declaration-empty-line-before */\n    display: grid;');
      expect(rulesOf(await lintWithRepoConfig({ code, file: UI }))).toContain('--report-descriptionless-disables');
    });
  });

  it('feeds the engine floor from config/targets.ts', async () => {
    const config = await stylelint.resolveConfig(path.join(REPO_ROOT, UI), { cwd: REPO_ROOT });
    const setting = config?.rules?.['plugin/no-unsupported-browser-features'] as [boolean, { browsers: string[] }];
    expect(setting[1].browsers).toEqual([...BROWSERSLIST]);
  });

  it('maps directories only to layers of the generated layer order, ui after features', async () => {
    const generator = (await import(pathToFileURL(path.join(REPO_ROOT, DEFAULT_TOKENS_MODULE)).href)) as {
      LAYER_ORDER?: readonly string[];
    };
    const order = generator.LAYER_ORDER ?? [];
    const config = await stylelint.resolveConfig(path.join(REPO_ROOT, UI), { cwd: REPO_ROOT });
    const [map] = config?.rules?.['local/layer-by-path'] as [Record<string, string[]>];
    expect(order).not.toEqual([]);
    for (const layer of Object.values(map).flat()) expect(order).toContain(layer);
    // The library must always win over feature modules: components is declared after features.
    expect(order.indexOf('components')).toBeGreaterThan(order.indexOf('features'));
  });

  it('accepts a reference to every generated token', async () => {
    const tokens = [...(await loadTokenNames())];
    // The kit reads the generator's tokens under its own prefix (stylelint.config.js: packages/ui → known-token prefix `cc`).
    const code = inComponents(tokens.map((name, i) => `--_t${String(i)}: var(--cc-${name.slice(2)});`).join('\n    '));
    expect(describeFindings(await lintWithRepoConfig({ code, file: UI }))).toEqual([]);
  });
});
