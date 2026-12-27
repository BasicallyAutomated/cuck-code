/**
 * Syntax-highlighting scopes — ONE list shared by:
 *  - brand.config.ts (every scope must have a {light, dark} color: enforced by the schema),
 *  - the token generator (emits `.syn-<scope> { color: var(--color-syntax-<scope>) }`),
 *  - the markdown worker (normalizes highlight.js `hljs-*` classes onto these names).
 * Our own names (not hljs's) keep themes stable if the highlighter is ever swapped (e.g. Shiki).
 */
export const SYNTAX_SCOPES = [
  'keyword',
  'builtIn',
  'type',
  'literal',
  'number',
  'string',
  'regexp',
  'symbol',
  'function',
  'title',
  'params',
  'variable',
  'attr',
  'property',
  'tag',
  'selector',
  'comment',
  'meta',
  'punctuation',
  'operator',
  'addition',
  'deletion',
  'section',
  'link',
] as const;

export type SyntaxScope = (typeof SYNTAX_SCOPES)[number];

/**
 * highlight.js scope (first class, without the `hljs-` prefix) → our scope.
 * Unlisted hljs scopes render uncolored (inherit the code foreground).
 */
export const HLJS_TO_SYNTAX: Readonly<Record<string, SyntaxScope>> = {
  keyword: 'keyword',
  built_in: 'builtIn',
  type: 'type',
  literal: 'literal',
  number: 'number',
  string: 'string',
  char: 'string',
  subst: 'variable',
  regexp: 'regexp',
  symbol: 'symbol',
  bullet: 'symbol',
  function: 'function',
  title: 'title',
  class: 'title',
  params: 'params',
  variable: 'variable',
  'template-variable': 'variable',
  'template-tag': 'tag',
  attr: 'attr',
  attribute: 'attr',
  property: 'property',
  tag: 'tag',
  name: 'tag',
  'selector-tag': 'selector',
  'selector-id': 'selector',
  'selector-class': 'selector',
  'selector-attr': 'selector',
  'selector-pseudo': 'selector',
  comment: 'comment',
  doctag: 'comment',
  quote: 'comment',
  meta: 'meta',
  punctuation: 'punctuation',
  operator: 'operator',
  addition: 'addition',
  deletion: 'deletion',
  section: 'section',
  link: 'link',
};

/** CSS class emitted for a scope (worker) and styled by the generated syntax.css. */
export const syntaxClass = (scope: SyntaxScope): string => `syn-${scope}`;
