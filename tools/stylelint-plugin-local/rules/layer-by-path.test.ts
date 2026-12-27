import { describe, expect, it } from 'vitest';
import { describeFindings, lintWithRules } from '../test-utils.ts';
import { ruleName } from './layer-by-path.ts';

const MAP = {
  'src/features/': ['features'],
  'src/app/': ['features'],
  'packages/ui/src/': ['components'],
  'packages/ui/src/styles/': ['reset', 'base', 'utilities'],
};
const lint = (code: string, file: string) =>
  lintWithRules({ [ruleName]: [MAP] }, { code, file }).then(describeFindings);

const FEATURE = 'src/features/chat/composer.module.css';
const UI = 'packages/ui/src/Button/button.module.css';
const STYLES = 'packages/ui/src/styles/reset.css';

describe(ruleName, () => {
  it('accepts rules inside the layer their directory owns', async () => {
    expect(await lint('@layer features { .a { display: grid; } }', FEATURE)).toEqual([]);
    expect(await lint('@layer features { .a { display: grid; } }', 'src/app/shell/shell.module.css')).toEqual([]);
    expect(await lint('@layer components { .a { display: grid; } }', UI)).toEqual([]);
    for (const layer of MAP['packages/ui/src/styles/']) {
      expect(await lint(`@layer ${layer} { html { color-scheme: inherit; } }`, STYLES)).toEqual([]);
    }
  });

  it('accepts nesting, wrapping at-rules, sub-layers and keyframes', async () => {
    const code = `
      @layer features {
        .a { .b { display: block; } }
        @media (hover: hover) { .c:hover { opacity: 1; } }
        @layer chat { .d { display: flex; } }
      }
      @supports (display: grid) { @layer features { .e { display: grid; } } }
      @layer features.timeline { .f { display: block; } }
      @keyframes spin { from { rotate: 0; } to { rotate: 1turn; } }
    `;
    expect(await lint(code, FEATURE)).toEqual([]);
  });

  it('reports bare top-level rules (once per nest)', async () => {
    expect(await lint('.a { .b { display: block; } }\n@media (hover: hover) { .c { opacity: 1; } }', FEATURE)).toEqual([
      `${ruleName}: Expected rule to be inside @layer features`,
      `${ruleName}: Expected rule to be inside @layer features`,
    ]);
  });

  it('reports a layer the directory does not own (so features can never outrank the UI library)', async () => {
    expect(await lint('@layer components { .a { display: grid; } }', FEATURE)).toEqual([
      `${ruleName}: Unexpected @layer components here: expected @layer features`,
    ]);
    expect(await lint('@layer utilities { .a { display: grid; } }', UI)).toEqual([
      `${ruleName}: Unexpected @layer utilities here: expected @layer components`,
    ]);
    expect(await lint('@layer components { .a { display: grid; } }', STYLES)).toEqual([
      `${ruleName}: Unexpected @layer components here: expected @layer reset | base | utilities`,
    ]);
  });

  it('reports layer statements and anonymous layers', async () => {
    expect(await lint('@layer features, components;\n@layer { .a { display: grid; } }', FEATURE)).toEqual([
      `${ruleName}: Unexpected @layer statement: the layer order is declared only by the generated tokens stylesheet`,
      `${ruleName}: Unexpected anonymous @layer: expected @layer features`,
    ]);
  });

  it('accepts @import into a layer the directory owns (sub-layers included)', async () => {
    const code =
      "@import url('./a.css') layer(features);\n@import './b.css' layer(features.timeline) supports(display: grid);";
    expect(await lint(code, FEATURE)).toEqual([]);
    expect(await lint("@import url('./reset.css') layer(reset);", STYLES)).toEqual([]);
  });

  it('reports unlayered, anonymous-layer and foreign-layer @import', async () => {
    const code = [
      "@import url('./a.css');",
      "@import url('./a.css') screen;",
      "@import url('./a.css') layer;",
      "@import url('./a.css') layer(components);",
      "@import url('./a.css') layer(components.features);",
    ].join('\n');
    expect(await lint(code, FEATURE)).toEqual([
      `${ruleName}: Expected @import to name its layer: … layer(features)`,
      `${ruleName}: Expected @import to name its layer: … layer(features)`,
      `${ruleName}: Unexpected anonymous layer in @import: expected layer(features)`,
      `${ruleName}: Unexpected layer(components) in @import here: expected layer(features)`,
      `${ruleName}: Unexpected layer(components.features) in @import here: expected layer(features)`,
    ]);
  });

  it('reports CSS in a directory without a layer mapping, but not empty files', async () => {
    expect(await lint('@layer features { .a { display: grid; } }', 'src/theme/theme.css')).toEqual([
      `${ruleName}: No cascade-layer mapping for "src/theme/theme.css": add its directory to ${ruleName}`,
    ]);
    expect(await lint('', 'src/theme/empty.css')).toEqual([]);
  });

  it('skips anonymous input (no path to map)', async () => {
    const outcome = await lintWithRules({ [ruleName]: [MAP] }, { code: '.a { display: grid; }' });
    expect(outcome.findings).toEqual([]);
  });
});
