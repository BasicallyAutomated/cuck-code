// The active brand (honours BRAND_FILE): only brand-independent assertions. Literal output is pinned on the
// frozen reference fixture, so editing the brand file never breaks this suite.
import { brand as activeBrand } from '#brand';
import { describe, expect, it } from 'vitest';
import { SYNTAX_SCOPES } from '../../brand/syntax-scopes.ts';
import { brand as rebrand } from '../../tests/fixtures/brands/rebrand.ts';
import { brand } from '../../tests/fixtures/brands/reference.ts';
import { mixOklab, mustParseColor, toHex } from './color.ts';
import { fontFamilyList, generateTokensCss, LAYER_STATEMENT, tokenNames } from './tokens.ts';

const css = generateTokensCss(brand);

/** Every custom property declared anywhere in a stylesheet (not merely referenced via var()). */
function declaredProperties(stylesheet: string): Set<string> {
  return new Set([...stylesheet.matchAll(/(?:^|[;{\s])(--[\w-]+)\s*:/g)].map((match) => match[1] ?? ''));
}

/** The brand tokens only: the UI kit's `--cc-*` aliases of them are declared too (checked in their own test). */
function declaredBrandProperties(stylesheet: string): Set<string> {
  return new Set([...declaredProperties(stylesheet)].filter((name) => !name.startsWith('--cc-')));
}

/** The body of the first rule whose prelude is exactly `selector` inside `@media query` (or top level). */
function ruleBody(stylesheet: string, selector: string, query?: string): string {
  const scope = query === undefined ? stylesheet : stylesheet.slice(stylesheet.indexOf(`@media ${query}`));
  const start = scope.indexOf(`${selector} {`);
  expect(start, `${selector} in ${query ?? 'top level'}`).toBeGreaterThanOrEqual(0);
  return scope.slice(start, scope.indexOf('}', start));
}

describe('generateTokensCss', () => {
  it('matches the snapshot for the reference brand', () => {
    expect(css).toMatchSnapshot();
  });

  it("writes an echo (`'1': 'accent'`) as the role's pair, and follows the role when it changes", () => {
    const accent = { light: '#2a4b8c', dark: '#c4d2f0' };
    const echoing = {
      ...brand,
      color: {
        ...brand.color,
        accent,
        chart: { ...brand.color.chart, '1': 'accent' },
        syntax: { ...brand.color.syntax, keyword: 'accent' },
      },
    } as const;
    const out = generateTokensCss(echoing);
    expect(out).toContain('--color-chart-1: light-dark(#2a4b8c, #c4d2f0);');
    expect(out).toContain('--color-syntax-keyword: light-dark(#2a4b8c, #c4d2f0);');
  });

  it('opens with the cascade-layer order as its first statement', () => {
    expect(css.startsWith(`${LAYER_STATEMENT}\n`)).toBe(true);
    expect(LAYER_STATEMENT).toBe('@layer reset, tokens, base, features, components, utilities;');
    expect(css).toMatch(/\n@layer tokens \{\n {2}:root \{\n {4}color-scheme: light dark;/);
  });

  it('emits colors as light-dark() pairs of normalized hex and switches color-scheme per [data-theme]', () => {
    expect(css).toContain('--color-bg: light-dark(#fbfaff, #13111a);');
    expect(css).toContain('--color-overlay: light-dark(#1b172480, #08060c9e);');
    expect(css).toContain('--color-scrollbar-track: light-dark(transparent, transparent);');
    expect(css).toContain('--color-syntax-built-in: light-dark(#5a34a8, #cbb5ff);');
    expect(ruleBody(css, ":root[data-theme='light']")).toContain('color-scheme: light;');
    expect(ruleBody(css, ":root[data-theme='dark']")).toContain('color-scheme: dark;');
  });

  it('precomputes hover/active shades per scheme by mixing fg into the base in OKLab', () => {
    const shade = (role: 'accent' | 'surface', scheme: 'light' | 'dark', amount: number): string =>
      toHex(mixOklab(mustParseColor(brand.color[role][scheme]), mustParseColor(brand.color.fg[scheme]), amount));
    // Single-word roles, so the token segment equals the role name.
    for (const role of ['accent', 'surface'] as const) {
      expect(css).toContain(
        `--color-${role}-hover: light-dark(${shade(role, 'light', brand.derive.hoverMix)}, ${shade(role, 'dark', brand.derive.hoverMix)});`,
      );
      expect(css).toContain(
        `--color-${role}-active: light-dark(${shade(role, 'light', brand.derive.activeMix)}, ${shade(role, 'dark', brand.derive.activeMix)});`,
      );
    }
    expect(css).toMatch(/--color-surface-raised-hover: light-dark\(#[0-9a-f]{6}, #[0-9a-f]{6}\);/);
    expect(css).toMatch(/--color-message-user-active: light-dark\(#[0-9a-f]{6}, #[0-9a-f]{6}\);/);
    expect(css).not.toContain('color-mix(');
  });

  it('swaps shadows for dark schemes via the media query and [data-theme=dark]', () => {
    expect(ruleBody(css, ':root')).toContain(`--shadow-md: ${brand.shadow.md.light};`);
    expect(ruleBody(css, ":root:not([data-theme='light'])", '(prefers-color-scheme: dark)')).toContain(
      `--shadow-md: ${brand.shadow.md.dark};`,
    );
    expect(ruleBody(css, ":root[data-theme='dark']")).toContain(`--shadow-md: ${brand.shadow.md.dark};`);
  });

  it('zeroes durations under reduced motion and strengthens low-emphasis colors under prefers-contrast', () => {
    // The resolved root attribute (theme-boot), and the media query where no script set it.
    for (const motion of [
      ruleBody(css, ":root[data-reduced-motion='true']"),
      ruleBody(css, ':root:not([data-reduced-motion])', '(prefers-reduced-motion: reduce)'),
    ]) {
      for (const step of Object.keys(brand.motion.duration)) expect(motion).toContain(`--duration-${step}: 0ms;`);
      // The motion loop stops; the breath (opacity-only stand-in for motion) keeps its period.
      expect(motion).toContain('--loop-drift: 0ms;');
      expect(motion).not.toContain('--loop-breath');
    }
    // Only while the high-contrast choice is not offered (no attribute), and never over forced colors.
    const contrast = ruleBody(
      css,
      ':root:not([data-high-contrast])',
      '(prefers-contrast: more) and (forced-colors: none)',
    );
    expect(contrast).toContain('--color-border: var(--color-border-strong);');
    expect(contrast).toContain('--color-fg-muted: var(--color-fg);');
    expect(contrast).toContain('--color-fg-subtle: var(--color-fg);');
  });

  it('maps every color token onto system colors under forced-colors, after the contrast block', () => {
    const forced = ruleBody(css, ':root', '(forced-colors: active)');
    const colorTokens = tokenNames(brand).filter((name) => name.startsWith('--color-'));
    expect(declaredProperties(forced)).toEqual(new Set(colorTokens));
    const systemColors = new Set([...forced.matchAll(/: ([A-Za-z]+);/g)].map((match) => match[1]));
    expect(systemColors).toEqual(
      new Set([
        'Canvas',
        'CanvasText',
        'GrayText',
        'Highlight',
        'HighlightText',
        'LinkText',
        'ButtonFace',
        'ButtonText',
        'ButtonBorder',
      ]),
    );
    expect(forced).toContain('--color-accent: Highlight;');
    expect(forced).toContain('--color-accent-fg: HighlightText;');
    expect(forced).toContain('--color-syntax-link: LinkText;');
    expect(forced).toContain('--color-focus-ring: Highlight;');
    expect(css.indexOf('@media (forced-colors: active)')).toBeGreaterThan(
      css.indexOf('@media (prefers-contrast: more)'),
    );
  });

  it('emits syntax classes and the boot-error rule in @layer base', () => {
    const base = css.slice(css.indexOf('@layer base {'));
    for (const scope of SYNTAX_SCOPES) expect(base).toContain(`.syn-${scope} {`);
    expect(base).toContain('.syn-builtIn {\n    color: var(--color-syntax-built-in);\n  }');
    expect(base).toContain('#app-boot-error {\n    display: none;\n  }');
    expect(base).toMatch(/:root\[data-boot-error\] #app-boot-error \{\n {4}display: block;/);
  });

  it('aliases each radius role to the step the brand maps it to', () => {
    expect(css).toContain('--radius-control: var(--radius-md);');
    expect(css).toContain('--radius-panel: var(--radius-xl);');
    expect(css).toContain('--radius-pill: var(--radius-full);');
    expect(generateTokensCss(rebrand)).toContain(`--radius-control: var(--radius-${rebrand.radiusRoles.control});`);
  });

  it('quotes font family names but never CSS keywords', () => {
    expect(css).toContain("--font-sans: 'Reference Sans', system-ui, 'Segoe UI', 'Noto Sans', sans-serif;");
    expect(css).toContain("--font-mono: 'Reference Mono', ui-monospace, 'Consolas', 'Noto Sans Mono', monospace;");
    expect(css).toContain("--font-display: 'Reference Serif', ui-serif, 'Georgia', 'Noto Serif', serif;");
    expect(generateTokensCss(rebrand)).toContain("--font-sans: system-ui, 'Segoe UI', 'Cantarell',");
  });
});

describe('fontFamilyList', () => {
  it('recognizes generic keywords in any case and emits them bare and canonical', () => {
    // Quoting 'Monospace' would name a family that does not exist and silently lose the generic fallback.
    expect(fontFamilyList('Foo', ['Monospace', 'Sans-Serif', 'SYSTEM-UI', 'blinkmacsystemfont', '-Apple-System'])).toBe(
      "'Foo', monospace, sans-serif, system-ui, BlinkMacSystemFont, -apple-system",
    );
  });

  it('drops case-insensitive duplicates, keeping the first spelling', () => {
    expect(fontFamilyList('Acme Sans', ['acme sans', 'Monospace', 'monospace', 'Noto Sans'])).toBe(
      "'Acme Sans', monospace, 'Noto Sans'",
    );
  });

  it('quotes CSS-wide keywords so they stay family names', () => {
    expect(fontFamilyList('Default', ['inherit'])).toBe("'Default', 'inherit'");
  });
});

describe('tokenNames', () => {
  it.each([
    ['reference', brand],
    ['active', activeBrand],
    ['rebrand', rebrand],
  ])('lists exactly the custom properties the %s brand stylesheet declares (and nothing else)', (_, config) => {
    const names = tokenNames(config);
    expect(new Set(names).size).toBe(names.length);
    expect(declaredBrandProperties(generateTokensCss(config))).toEqual(new Set(names));
    // Every token has its kit alias, and nothing else is declared under the kit prefix.
    expect(
      [...declaredProperties(generateTokensCss(config))].filter((name) => name.startsWith('--cc-')).sort(),
    ).toEqual(names.map((name) => `--cc-${name.slice(2)}`).sort());
  });

  it('follows the token naming contract', () => {
    const names = new Set(tokenNames(brand));
    for (const expected of [
      '--color-surface-raised',
      '--color-message-user-fg',
      '--color-code-fg',
      '--color-syntax-built-in',
      '--color-accent-hover',
      '--color-message-user-active',
      '--color-motif',
      '--font-sans',
      '--font-display',
      '--font-size-2xl',
      '--line-height-xs',
      '--font-weight-semibold',
      '--letter-spacing-tight',
      '--space-0',
      '--space-0_5',
      '--space-1_5',
      '--space-16',
      '--radius-full',
      '--radius-inline',
      '--radius-control',
      '--radius-field',
      '--radius-container',
      '--radius-message',
      '--radius-overlay',
      '--radius-panel',
      '--radius-pill',
      '--shadow-lg',
      '--duration-fast',
      '--easing-emphasized',
      '--easing-glide',
      '--loop-drift',
      '--loop-breath',
      '--z-tooltip',
      '--icon-size-md',
      '--icon-stroke',
      '--focus-ring-width',
      '--focus-ring-offset',
      '--focus-ring-color',
      '--scrollbar-size',
      '--layout-nav-rail-width',
      '--layout-history-loader-height',
      '--layout-touch-target',
      '--layout-panel-gap',
      '--layout-min-row',
    ]) {
      expect(names.has(expected), expected).toBe(true);
    }
    expect(names.has('--color-syntax')).toBe(false);
    expect([...names].filter((name) => name.startsWith('--color-syntax-'))).toHaveLength(SYNTAX_SCOPES.length);
    expect(css).toContain('--layout-min-row: 44px;');
    expect(css).toContain('--focus-ring-color: var(--color-focus-ring);');
  });

  it('is brand-independent in shape: every brand declares the same vocabulary', () => {
    expect(tokenNames(rebrand)).toEqual(tokenNames(brand));
    expect(tokenNames(activeBrand)).toEqual(tokenNames(brand));
  });
});
