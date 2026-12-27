/**
 * The default theme (A1.14): every `--cc-*` token (packages/ui/src/theme/tokens.ts, CC_TOKENS) with the app's own
 * values, derived from the brand file. Pure (no I/O): brand-sync writes it to packages/ui/src/theme/default.css
 * (`@cuckcode/ui/theme/default.css`, the default brand's copy, for the kit's tests and hosts), and the brand plugin
 * serves it for the build's own brand as `virtual:brand-default-theme.css`, which is what the app loads (src/main.tsx).
 * A host such as the AutoHUB plugin loads neither and maps the tokens onto its own theme instead.
 *
 * It is the brand generator's token set (tools/vite-plugin-brand/tokens.ts) under the `--cc-` prefix: the same
 * declarations, so the two cannot drift (tokens.test.ts checks the names, brand-default-theme.test.ts the file).
 * A colour token holds a whole colour value (`light-dark(…)`), never a bare channel triple.
 *
 * The rules sit in the layer `tokens.default` (A1.11): a sub-layer of the app's `tokens`, so the app's generated sheet
 * (tools/vite-plugin-brand/tokens.ts), whose kit aliases follow the person's theme, motion and contrast choices and
 * the build's BRAND_FILE, always wins over these defaults, whatever order the two are loaded in. A host that loads
 * this file without the app's layers still gets every token (its own unlayered rules win over it).
 */
import type { BrandConfig } from '../brand/types.ts';
import { block, darkShadowDeclarations, media, rootDeclarations } from '../tools/vite-plugin-brand/tokens.ts';
import { GENERATED_HEADER } from './lib/generated.ts';

export const DEFAULT_THEME_FILE = 'packages/ui/src/theme/default.css';

/** The cascade layer the default theme is declared in (below the app's own `tokens` rules). */
export const DEFAULT_THEME_LAYER = 'tokens.default';

const prefixed = (name: string): string => `--cc-${name.slice(2)}`;

/** `var(--radius-md)` becomes `var(--cc-radius-md)`: a value that points at another token points at its twin. */
const prefixValue = (value: string): string => value.replaceAll(/var\(--([a-z0-9_-]+)/g, 'var(--cc-$1');

type Declaration = readonly [string, string];
const twin = ([name, value]: Declaration): Declaration => [prefixed(name), prefixValue(value)];

export function defaultThemeCss(brand: BrandConfig): string {
  const root = rootDeclarations(brand).map(twin);
  const darkShadows = darkShadowDeclarations(brand).map(twin);
  return (
    [
      `/* ${GENERATED_HEADER} */`,
      '/*',
      ' * The default theme: every --cc-* token with the brand’s own values (see scripts/brand-default-theme.ts).',
      ' * Only the app loads this file (src/main.tsx), under its generated token sheet; a host maps the same tokens onto',
      ' * its own theme.',
      ' */',
      `@layer ${DEFAULT_THEME_LAYER} {`,
      block(':root', [['color-scheme', 'light dark'], ...root], '  '),
      block(":root[data-theme='light']", [['color-scheme', 'light']], '  '),
      block(":root[data-theme='dark']", [['color-scheme', 'dark'], ...darkShadows], '  '),
      media('(prefers-color-scheme: dark)', ":root:not([data-theme='light'])", darkShadows),
      '}',
    ].join('\n') + '\n'
  );
}
