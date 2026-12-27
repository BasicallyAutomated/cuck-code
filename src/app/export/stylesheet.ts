/**
 * The stylesheet of an exported HTML file, from the brand's tokens as the running app has them: every token the
 * rules use is copied into the file's `:root` (its value read from the live document, so a rebrand changes exported
 * files too), and the rules themselves only name tokens. Colours stay `light-dark()` pairs, so the file follows the
 * reader's light or dark preference. Fonts fall back to the stack's generic family when the brand's font is not
 * installed where the file is opened.
 */
// eslint-disable-next-line local/no-path-imports -- brand-independent scope vocabulary, as in src/workers/markdown/highlight.ts ('#brand' does not expose it).
import { SYNTAX_SCOPES } from '../../../brand/syntax-scopes.ts';

/** Machine values with spaces, typed as the tokens they are. */
type Rule = 'thin solid var(--color-border)';
type ColorScheme = 'light' | 'light dark';
const RULE: Rule = 'thin solid var(--color-border)';
const BOTH_SCHEMES: ColorScheme = 'light dark';
type MediaQuery = '@media print';
const PRINT_MEDIA: MediaQuery = '@media print';

type Declarations = Readonly<Record<string, string>>;
type Rules = Readonly<Record<string, Declarations>>;

const kebab = (name: string): string => name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);

/** The syntax scopes' colour tokens and classes (the classes the markdown pipeline writes into code blocks). */
const SYNTAX = SYNTAX_SCOPES.map((scope) => ({ token: `--color-syntax-${kebab(scope)}`, className: `syn-${scope}` }));

/** The file's rules: selectors → declarations, every value a token or a keyword. */
const RULES: Rules = {
  body: {
    margin: '0',
    background: 'var(--color-bg)',
    color: 'var(--color-fg)',
    'font-family': 'var(--font-sans)',
    'font-size': 'var(--font-size-md)',
    'line-height': 'var(--line-height-md)',
  },
  main: {
    'max-inline-size': 'var(--layout-content-max-width)',
    'margin-inline': 'auto',
    'padding-block': 'var(--space-8)',
    'padding-inline': 'var(--space-4)',
  },
  'h1, h2, h3, h4': { 'font-family': 'var(--font-display)', 'line-height': 'var(--line-height-xl)' },
  h1: { 'font-size': 'var(--font-size-3xl)' },
  h2: { 'font-size': 'var(--font-size-2xl)' },
  h3: { 'font-size': 'var(--font-size-xl)' },
  a: { color: 'var(--color-accent)' },
  code: { 'font-family': 'var(--font-mono)', 'font-size': 'var(--font-size-sm)' },
  pre: {
    'overflow-x': 'auto',
    'padding-block': 'var(--space-3)',
    'padding-inline': 'var(--space-4)',
    'border-radius': 'var(--radius-container)',
    background: 'var(--color-code-bg)',
    color: 'var(--color-code-fg)',
  },
  blockquote: {
    'margin-inline': '0',
    'padding-inline-start': 'var(--space-4)',
    'border-inline-start': 'var(--space-1) solid var(--color-border)',
    color: 'var(--color-fg-muted)',
  },
  table: { 'border-collapse': 'collapse' },
  'th, td': {
    'padding-block': 'var(--space-1)',
    'padding-inline': 'var(--space-2)',
    border: RULE,
    'text-align': 'start',
  },
  img: { 'max-inline-size': '100%' },
  hr: { border: 'none', 'border-block-start': RULE },
};

/** In print the file is dark ink on paper, whatever the reader's scheme. */
const PRINT_RULES: Rules = {
  ':root': { 'color-scheme': 'light' },
  main: { padding: '0' },
};

function serialize(rules: Rules, indent = ''): string[] {
  return Object.entries(rules).flatMap(([selector, declarations]) => [
    `${indent}${selector} {`,
    ...Object.entries(declarations).map(([property, value]) => `${indent}  ${property}: ${value};`),
    `${indent}}`,
  ]);
}

/** Every custom property the rules (and the syntax classes) read. */
export function stylesheetTokens(): readonly string[] {
  const values = [...Object.values(RULES), ...Object.values(PRINT_RULES)].flatMap((declarations) =>
    Object.values(declarations),
  );
  const named = new Set(values.flatMap((value) => [...value.matchAll(/var\((--[\w-]+)\)/g)].map((m) => m[1] ?? '')));
  for (const { token } of SYNTAX) named.add(token);
  named.delete('');
  return [...named].sort();
}

/** The file's CSS; `read` answers a token's value (the live document's computed value). */
export function exportStylesheet(read: (token: string) => string): string {
  const root: Record<string, string> = { 'color-scheme': BOTH_SCHEMES };
  for (const token of stylesheetTokens()) {
    const value = read(token).trim();
    if (value !== '') root[token] = value;
  }
  const syntax: Rules = Object.fromEntries(
    SYNTAX.map(({ token, className }) => [`.${className}`, { color: `var(${token})` }]),
  );
  return [
    ...serialize({ ':root': root }),
    ...serialize(RULES),
    ...serialize(syntax),
    `${PRINT_MEDIA} {`,
    ...serialize(PRINT_RULES, '  '),
    '}',
  ].join('\n');
}

/** Reads tokens from the running document's root (the brand's `virtual:brand-tokens.css`). */
export function liveTokenReader(): (token: string) => string {
  const style = getComputedStyle(document.documentElement);
  return (token) => style.getPropertyValue(token);
}
