/**
 * The code engine's look, from the brand — shared by CodeEditor and DiffView (both load it in their runtime chunk):
 *  - `codeTheme`: an EditorView theme whose every value is a brand token (`var(--…)`): the code surface and ink,
 *    the gutter, the selection, the cursor and the active line, the focus ring, the mono face; tooltips, panels
 *    (search, lint), completion lists, diagnostics and the merge view's changes. Values are custom properties, so
 *    the light and dark schemes (and forced colours, through the tokens) switch without rebuilding the editor;
 *  - `codeHighlighting`: syntax colour through the brand's syntax tokens — each Lezer highlight tag maps onto a
 *    `syn-<scope>` class (brand/syntax-scopes.ts), the same classes the markdown worker gives highlight.js output,
 *    so code in the editor looks exactly like code in a CodeBlock.
 * Its rules live in a constructed stylesheet (style-mod, made CSP-safe by tools/vite-plugin-csp-styles).
 */
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { EditorView } from '@codemirror/view';
import { tagHighlighter, tags, type Tag } from '@lezer/highlight';
import type { Extension } from '@codemirror/state';
import { syntaxClass, type SyntaxScope } from '../../theme/syntax-scopes.ts';

/** Lezer tags → the brand's syntax scope (unlisted tags stay in the code ink, as highlight.js leaves them). */
export const CODE_HIGHLIGHT_RULES: readonly (readonly [readonly Tag[], SyntaxScope])[] = [
  [
    [
      tags.keyword,
      tags.controlKeyword,
      tags.moduleKeyword,
      tags.operatorKeyword,
      tags.definitionKeyword,
      tags.modifier,
    ],
    'keyword',
  ],
  [[tags.bool, tags.null, tags.atom], 'literal'],
  [[tags.self], 'variable'],
  [[tags.special(tags.variableName)], 'variable'],
  [[tags.number, tags.integer, tags.float, tags.unit, tags.color], 'number'],
  [
    [tags.string, tags.special(tags.string), tags.docString, tags.character, tags.attributeValue, tags.escape],
    'string',
  ],
  [[tags.regexp], 'regexp'],
  [[tags.labelName, tags.list], 'symbol'],
  [
    [
      tags.function(tags.variableName),
      tags.function(tags.propertyName),
      tags.function(tags.definition(tags.variableName)),
      tags.className,
      tags.definition(tags.className),
    ],
    'title',
  ],
  [[tags.typeName, tags.namespace], 'type'],
  [[tags.standard(tags.variableName), tags.standard(tags.name), tags.macroName], 'builtIn'],
  [[tags.propertyName], 'property'],
  [[tags.attributeName], 'attr'],
  [[tags.tagName, tags.angleBracket], 'tag'],
  [[tags.comment, tags.lineComment, tags.blockComment, tags.docComment, tags.quote], 'comment'],
  [[tags.meta, tags.documentMeta, tags.annotation, tags.processingInstruction], 'meta'],
  [
    [
      tags.operator,
      tags.derefOperator,
      tags.arithmeticOperator,
      tags.logicOperator,
      tags.bitwiseOperator,
      tags.compareOperator,
      tags.updateOperator,
      tags.definitionOperator,
      tags.typeOperator,
      tags.controlOperator,
    ],
    'operator',
  ],
  [[tags.inserted], 'addition'],
  [[tags.deleted], 'deletion'],
  [[tags.heading], 'section'],
  [[tags.link, tags.url], 'link'],
];

/** Highlighting through the `syn-*` classes (styled by the brand's generated syntax rules). */
export const codeHighlighting: Extension = syntaxHighlighting(
  tagHighlighter(CODE_HIGHLIGHT_RULES.map(([tagList, scope]) => ({ tag: [...tagList], class: syntaxClass(scope) }))),
);

/** Emphasis in prose languages (markdown): weight and slant, which no syntax colour carries. */
const proseStyle: Extension = syntaxHighlighting(
  HighlightStyle.define([
    { tag: tags.strong, fontWeight: 'var(--cc-font-weight-bold)' },
    { tag: tags.emphasis, fontStyle: 'italic' },
    { tag: tags.strikethrough, textDecoration: 'line-through' },
    { tag: tags.heading, fontWeight: 'var(--cc-font-weight-semibold)' },
  ]),
);

/** A hairline border in a colour token (`thin solid var(--…)`), built from its machine words. */
export const hairline = (token: `--${string}`): string => ['thin', 'solid', `var(${token})`].join(' ');

const ring = {
  outline: 'var(--cc-focus-ring-width) solid var(--cc-focus-ring-color)',
  outlineOffset: 'calc(var(--cc-focus-ring-width) * -1)',
};

const theme = EditorView.theme({
  '&': {
    color: 'var(--cc-color-code-fg)',
    backgroundColor: 'var(--cc-color-code-bg)',
    fontSize: 'var(--cc-font-size-sm)',
  },
  '&.cm-focused': ring,
  '.cm-scroller': {
    fontFamily: 'var(--cc-font-mono)',
    lineHeight: 'var(--cc-line-height-sm)',
    fontVariantLigatures: 'none',
  },
  '.cm-content': {
    caretColor: 'var(--cc-color-accent)',
    paddingBlock: 'var(--cc-space-2)',
  },
  '.cm-line': { paddingInline: 'var(--cc-space-2)' },
  '.cm-cursor, .cm-dropCursor': { borderInlineStartColor: 'var(--cc-color-accent)' },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection':
    { backgroundColor: 'var(--cc-color-selection)' },
  '.cm-activeLine': { backgroundColor: 'var(--cc-color-surface-hover)' },
  '.cm-gutters': {
    backgroundColor: 'var(--cc-color-code-bg)',
    color: 'var(--cc-color-fg-muted)',
    borderInlineEnd: hairline('--cc-color-border'),
  },
  '.cm-activeLineGutter': { backgroundColor: 'var(--cc-color-surface-hover)', color: 'var(--cc-color-code-fg)' },
  '.cm-lineNumbers .cm-gutterElement': { paddingInline: 'var(--cc-space-2) var(--cc-space-1)' },
  '.cm-foldPlaceholder': {
    backgroundColor: 'var(--cc-color-surface-sunken)',
    border: hairline('--cc-color-border'),
    color: 'var(--cc-color-fg-muted)',
    borderRadius: 'var(--cc-radius-inline)',
  },
  '&.cm-focused .cm-matchingBracket': { backgroundColor: 'var(--cc-color-accent-subtle)', outline: 'none' },
  '&.cm-focused .cm-nonmatchingBracket': { color: 'var(--cc-color-danger)', backgroundColor: 'transparent' },
  '.cm-searchMatch': {
    backgroundColor: 'var(--cc-color-warning-subtle)',
    outline: hairline('--cc-color-warning'),
  },
  '.cm-searchMatch.cm-searchMatch-selected': { backgroundColor: 'var(--cc-color-accent-subtle)' },
  '.cm-selectionMatch': { backgroundColor: 'var(--cc-color-accent-subtle)' },
  // Tooltips (hover, diagnostics, completion): a raised surface in the sans face.
  '.cm-tooltip': {
    backgroundColor: 'var(--cc-color-surface-raised)',
    color: 'var(--cc-color-fg)',
    border: hairline('--cc-color-border'),
    borderRadius: 'var(--cc-radius-control)',
    boxShadow: 'var(--cc-shadow-md)',
    fontFamily: 'var(--cc-font-sans)',
    fontSize: 'var(--cc-font-size-sm)',
    lineHeight: 'var(--cc-line-height-sm)',
    overflow: 'hidden',
  },
  '.cm-tooltip-hover': {
    maxInlineSize: 'var(--cc-layout-content-max-width)',
    padding: 'var(--cc-space-1) var(--cc-space-2)',
    whiteSpace: 'pre-wrap',
    fontFamily: 'var(--cc-font-mono)',
  },
  '.cm-tooltip.cm-tooltip-autocomplete > ul': { fontFamily: 'var(--cc-font-mono)' },
  '.cm-tooltip.cm-tooltip-autocomplete > ul > li': { padding: 'var(--cc-space-0_5) var(--cc-space-2)' },
  '.cm-tooltip.cm-tooltip-autocomplete > ul > li[aria-selected]': {
    backgroundColor: 'var(--cc-color-accent-subtle)',
    color: 'var(--cc-color-fg)',
  },
  '.cm-completionDetail': { color: 'var(--cc-color-fg-muted)', fontStyle: 'normal' },
  '.cm-completionMatchedText': { textDecoration: 'none', fontWeight: 'var(--cc-font-weight-semibold)' },
  // Panels (search, lint): the surface under the code, controls in the brand's control shapes.
  '.cm-panels': {
    backgroundColor: 'var(--cc-color-surface)',
    color: 'var(--cc-color-fg)',
    fontFamily: 'var(--cc-font-sans)',
    fontSize: 'var(--cc-font-size-sm)',
  },
  '.cm-panels.cm-panels-top': { borderBlockEnd: hairline('--cc-color-border') },
  '.cm-panels.cm-panels-bottom': { borderBlockStart: hairline('--cc-color-border') },
  '.cm-panel.cm-search': { padding: 'var(--cc-space-1) var(--cc-space-2)' },
  '.cm-panel.cm-search label': { fontSize: 'var(--cc-font-size-sm)' },
  '.cm-panel.cm-search [name=close]': { color: 'var(--cc-color-fg-muted)', insetInlineEnd: 'var(--cc-space-1)' },
  '.cm-textfield': {
    backgroundColor: 'var(--cc-color-bg)',
    color: 'var(--cc-color-fg)',
    border: hairline('--cc-color-border-strong'),
    borderRadius: 'var(--cc-radius-field)',
    padding: 'var(--cc-space-0_5) var(--cc-space-1)',
    fontSize: 'var(--cc-font-size-sm)',
  },
  '.cm-button': {
    backgroundColor: 'var(--cc-color-surface-raised)',
    backgroundImage: 'none',
    color: 'var(--cc-color-fg)',
    border: hairline('--cc-color-border'),
    borderRadius: 'var(--cc-radius-control)',
    padding: 'var(--cc-space-0_5) var(--cc-space-2)',
    fontSize: 'var(--cc-font-size-sm)',
  },
  '.cm-button:hover': { backgroundColor: 'var(--cc-color-surface-raised-hover)' },
  '.cm-button:active': { backgroundColor: 'var(--cc-color-surface-raised-active)', backgroundImage: 'none' },
  '.cm-textfield:focus-visible, .cm-button:focus-visible, .cm-panel input[type=checkbox]:focus-visible': {
    outline: 'var(--cc-focus-ring-width) solid var(--cc-focus-ring-color)',
    outlineOffset: 'var(--cc-focus-ring-offset)',
  },
  '.cm-panel input[type=checkbox]': { accentColor: 'var(--cc-color-accent)' },
  // Diagnostics: a wavy underline in the severity's tone, a dot in the gutter, the message in a tooltip.
  '.cm-lintRange': { backgroundImage: 'none', textDecorationLine: 'underline', textDecorationStyle: 'wavy' },
  '.cm-lintRange-error': { textDecorationColor: 'var(--cc-color-danger)' },
  '.cm-lintRange-warning': { textDecorationColor: 'var(--cc-color-warning)' },
  '.cm-lintRange-info, .cm-lintRange-hint': { textDecorationColor: 'var(--cc-color-accent)' },
  '.cm-lint-marker': {
    content: 'normal',
    inlineSize: 'calc(var(--cc-icon-size-sm) / 2)',
    blockSize: 'calc(var(--cc-icon-size-sm) / 2)',
    borderRadius: 'var(--cc-radius-full)',
    marginBlockStart: 'calc(var(--cc-icon-size-sm) / 4)',
  },
  '.cm-lint-marker-error': { backgroundColor: 'var(--cc-color-danger)' },
  '.cm-lint-marker-warning': { backgroundColor: 'var(--cc-color-warning)' },
  '.cm-lint-marker-info, .cm-lint-marker-hint': { backgroundColor: 'var(--cc-color-accent)' },
  '.cm-diagnostic': { padding: 'var(--cc-space-1) var(--cc-space-2)', borderInlineStartWidth: 'var(--cc-space-0_5)' },
  '.cm-diagnostic-error': { borderInlineStartColor: 'var(--cc-color-danger)' },
  '.cm-diagnostic-warning': { borderInlineStartColor: 'var(--cc-color-warning)' },
  '.cm-diagnostic-info, .cm-diagnostic-hint': { borderInlineStartColor: 'var(--cc-color-accent)' },
  '.cm-diagnosticSource': { color: 'var(--cc-color-fg-muted)', opacity: 1 },
  '.cm-panel.cm-panel-lint ul [aria-selected]': { backgroundColor: 'var(--cc-color-accent-subtle)' },
  '.cm-panel.cm-panel-lint ul:focus [aria-selected]': {
    backgroundColor: 'var(--cc-color-accent-subtle)',
    color: 'var(--cc-color-fg)',
  },
  // The merge view (DiffView): removed lines washed with the deletion token, added ones with the addition token.
  '&.cm-merge-a .cm-changedLine, .cm-deletedChunk': { backgroundColor: 'var(--cc-color-danger-subtle)' },
  '&.cm-merge-b .cm-changedLine, .cm-inlineChangedLine': { backgroundColor: 'var(--cc-color-success-subtle)' },
  // Changed words: underlined in the diff's own tone (the wash behind the line already says added or removed).
  '&.cm-merge-a .cm-changedText, .cm-deletedChunk .cm-deletedText': {
    background: 'none',
    textDecorationLine: 'underline',
    textDecorationColor: 'var(--cc-color-syntax-deletion)',
    textDecorationThickness: 'var(--cc-focus-ring-width)',
  },
  '&.cm-merge-b .cm-changedText': {
    background: 'none',
    textDecorationLine: 'underline',
    textDecorationColor: 'var(--cc-color-syntax-addition)',
    textDecorationThickness: 'var(--cc-focus-ring-width)',
  },
  '&.cm-merge-b .cm-deletedText': { background: 'var(--cc-color-danger-subtle)' },
  '.cm-collapsedLines': {
    color: 'var(--cc-color-fg-muted)',
    background: 'var(--cc-color-surface-sunken)',
    fontFamily: 'var(--cc-font-sans)',
    padding: 'var(--cc-space-1) var(--cc-space-3)',
  },
  '&.cm-merge-a .cm-changedLineGutter, .cm-deletedLineGutter': { background: 'var(--cc-color-syntax-deletion)' },
  '&.cm-merge-b .cm-changedLineGutter': { background: 'var(--cc-color-syntax-addition)' },
  '.cm-inlineChangedLineGutter': { background: 'var(--cc-color-accent)' },
  '.cm-changeGutter': { inlineSize: 'var(--cc-space-0_5)', paddingInlineStart: 0 },
});

/** The whole look: theme, syntax classes, prose emphasis. */
export const codeTheme: Extension = [theme, codeHighlighting, proseStyle];
