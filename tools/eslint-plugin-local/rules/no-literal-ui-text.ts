/**
 * local/no-literal-ui-text — every user-facing string comes from the copy catalog (`t('key')`).
 *
 * Port of the house rule (JSX positions) plus a heuristic "sentence" pass for non-JSX code:
 *
 *  JSX pass (always on):
 *   - letter-containing JSX text;
 *   - string/template literals rendered as JSX children, through `?:`, `&&`, `||`, `??`, `+`, arrays
 *     and TS casts (so `{'Send' as CopyText}` cannot sneak past the `CopyText` brand);
 *   - user-visible attributes (aria-label, title, alt, placeholder, label, …) on intrinsic elements,
 *     `value` on `<input type=button|submit|reset>`;
 *   - any prop on a component (including option objects/arrays such as `items={[{ label }]}`) unless it
 *     is a known non-text prop (NON_TEXT_PROPS, `…Key`, `…Id`, `on*`, `data-*`, non-text `aria-*`) or —
 *     with type information — the type DECLARED for it enumerates the value (`size?: 'sm' | 'md'`), which
 *     makes it a token picked from a set, not prose (see `isDeclaredToken`: generics count only through
 *     their constraint, so `<T extends string>` props and `Object.freeze` tables stay checked);
 *   - `document.title = …`, toast calls (`toast(…)`, `toastManager.add/update/show/promise(…)`);
 *   - a string literal cast to `CopyText` anywhere — only `t()` / `useCopy()` may produce it.
 *
 *  Sentence pass (`sentences: true`; configured for src/{ui,features,app,theme,platform}/**):
 *   any string literal that *looks like prose* — whitespace between letters, ends in . ! ? …, or starts
 *   with an uppercase letter followed by a lowercase one ('Send') — except
 *   - positions that are never rendered: import/export sources, object/property keys, TS type positions,
 *     directives, equality comparisons and `case` tests, `displayName`, the first argument of t() /
 *     translate and of selector / media-query / event-name / string-search calls (`startsWith('Mac')`);
 *   - developer diagnostics: `console.*`, `platform.log(…)`, `log(…)`, `logger.<level>(…)` / `log.<level>(…)`,
 *     level functions imported from a logging module (`info` from '@tauri-apps/plugin-log'),
 *     `assert` / `invariant`, `new …Error(…)` (and `super(…)` in Error subclasses), `throw` arguments;
 *   - machine values: values of non-text / CSS / HTML-token keys (`{ kind: 'Timeout' }`,
 *     `{ overflow: 'hidden auto' }`, `{ rel: 'noopener noreferrer' }`), style and header objects,
 *     style objects typed `CSSProperties`;
 *   - machine shapes: `Bearer ${token}`, URLs, MIME types, CSS custom properties, event names, chords, media queries,
 *     compound identifiers ('NetworkError', 'ArrowUp'), lowercase CSS / HTML token lists ('1fr auto',
 *     'a[href], button:not([disabled])', 'allow-scripts allow-same-origin');
 *   - single-word key names that double as labels ('Enter', 'Delete', 'Home') only where bound to a
 *     key-named variable / property / function (`const CLOSE_KEYS = ['Escape']`);
 *   - with type information, literals whose declared type enumerates them.
 *  Exemptions are positional on purpose: a near miss such as `setError('Could not load.')` or
 *  `dialog.warn('Delete this?')` must fail, because `Text.children` accepts any ReactNode and nothing
 *  else stops a literal from rendering.
 */
import {
  attributeName,
  calleeName,
  intrinsicTagName,
  is,
  isTsWrapper,
  memberPath,
  nameOf,
  staticString,
  valueConsumer,
  type JSXAttribute,
  type JSXOpeningElement,
  type Node,
  type TemplateLiteral,
} from '../ast.ts';
import {
  declaredTypeNames,
  defineRule,
  findVariable,
  isDeclaredToken,
  typeInfo,
  words,
  type RuleContext,
  type Visitors,
} from '../rule.ts';

const LETTER = /\p{L}/u;

/** Attributes that are user-visible text on any element. */
const UI_ATTRS: ReadonlySet<string> = new Set(
  words('title alt placeholder label aria-label aria-description aria-placeholder aria-roledescription aria-valuetext'),
);

/**
 * Component props that never carry user-visible text. The first block is the house set verbatim;
 * the rest are this repo's token/enumeration props (packages/ui/src/types.ts) and common enumerated props of
 * the libraries wrapped by packages/ui/src. Type information covers anything else typed as a literal union.
 */
export const NON_TEXT_PROPS: ReadonlySet<string> = new Set([
  // house set
  ...words(`className class id key to href src type name role rel target method action lang dir htmlFor autoComplete
    inputMode enterKeyHint pattern accept form variant size as icon tone testId path index replace end caseSensitive
    navigate basename data-testid value defaultValue align side position mode loading decoding`),
  // CSS values, never text (packages/ui/src hands `style` through to virtualizer scrollers)
  'style',
  // packages/ui/src token and enumeration props
  ...words(`iconPosition placement weight shape orientation gap padding paddingBlock paddingInline justify surface
    radius minColumn presentation state maxHeight politeness status layout theme scheme`),
  // machine strings rendered through a formatter, never as-is
  ...words('chord sendShortcut stopShortcut code language dateTime locale currency timeZone'),
  // enumerated props of wrapped libraries (Base UI, react-router) and HTML enumerations
  ...words(`swipeDirection positionMethod collisionBoundary modal priority spellCheck autoCapitalize autoCorrect
    translate hidden crossOrigin referrerPolicy fetchPriority sizes srcSet encType capture wrap behavior direction kind`),
]);

/** NON_TEXT_PROPS that mean form data on a JSX element but often hold display text in a plain object. */
const TEXT_IN_OBJECTS: ReadonlySet<string> = new Set(words('name value defaultValue'));

/**
 * Object keys whose values are CSS keyword lists or HTML token lists ('hidden auto', '1fr auto',
 * 'noopener noreferrer'). `content` and `quotes` are deliberately absent: their values render.
 */
const STYLE_AND_TOKEN_KEYS: ReadonlySet<string> = new Set(
  words(`overflow overflowX overflowY overflowBlock overflowInline overscrollBehavior overscrollBehaviorX
    overscrollBehaviorY display position visibility cursor pointerEvents userSelect touchAction boxSizing whiteSpace
    wordBreak overflowWrap textWrap textOverflow hyphens textTransform textAlign verticalAlign fontFamily fontStyle
    fontVariant fontVariantNumeric fontFeatureSettings fontVariationSettings fontSynthesis gridTemplate
    gridTemplateColumns gridTemplateRows gridTemplateAreas gridArea gridColumn gridRow gridAutoFlow gridAutoColumns
    gridAutoRows placeItems placeContent placeSelf alignItems alignContent alignSelf justifyContent justifyItems
    justifySelf flex flexFlow flexDirection flexWrap flexBasis transition transitionProperty transitionTimingFunction
    transitionBehavior animation animationName animationTimingFunction animationFillMode animationDirection
    animationComposition willChange contain containerType containerName contentVisibility containIntrinsicSize
    scrollbarGutter scrollbarWidth scrollbarColor scrollSnapType scrollSnapAlign scrollSnapStop scrollBehavior
    objectFit objectPosition backgroundRepeat backgroundPosition backgroundSize backgroundClip backgroundAttachment
    maskImage maskRepeat maskPosition mixBlendMode isolation transform transformOrigin transformBox
    textDecoration textDecorationLine textDecorationStyle textUnderlinePosition listStyle listStyleType
    listStylePosition resize appearance colorScheme forcedColorAdjust printColorAdjust writingMode unicodeBidi
    tableLayout borderCollapse captionSide fieldSizing interpolateSize
    rel sandbox allow part exportparts`),
);

/** ARIA attributes whose values are IDREFs or enumerations; only UI_ATTRS among aria-* hold text. */
const isNonTextAria = (name: string): boolean => name.startsWith('aria-') && !UI_ATTRS.has(name);

const isNonTextProp = (name: string): boolean =>
  NON_TEXT_PROPS.has(name) ||
  /(Key|Id)$/.test(name) ||
  /^on[A-Z]/.test(name) ||
  name.startsWith('data-') ||
  isNonTextAria(name);

/** Sentence pass: a value under this object key is a token, not prose. */
const isTokenKey = (key: string): boolean =>
  (isNonTextProp(key) && !TEXT_IN_OBJECTS.has(key)) || STYLE_AND_TOKEN_KEYS.has(key);

const TRANSLATE_FUNCTIONS: ReadonlySet<string> = new Set(['t', 'translate']);
const TOAST_METHODS: ReadonlySet<string> = new Set(['add', 'update', 'show', 'promise']);
/** Calls whose first argument is a selector, media query, CSS property, event name or search string. */
const MACHINE_ARGUMENT_CALLS: ReadonlySet<string> = new Set(
  words(`querySelector querySelectorAll closest matches matchMedia getPropertyValue setProperty removeProperty
    addEventListener removeEventListener dispatchEvent getAttribute setAttribute hasAttribute removeAttribute
    toggleAttribute getElementById Event CustomEvent Symbol for
    startsWith endsWith includes indexOf lastIndexOf test match matchAll search split replace replaceAll`),
);

/** Error classes: `new Error(…)`, `new ApiError(…)`, `new DOMException(…)` — never `setError(…)`. */
const ERROR_CLASS = /^(?:[A-Z][\w$]*)?(?:Error|Exception)$/;
const LOG_LEVELS: ReadonlySet<string> = new Set(words('log info warn error debug trace'));
const ASSERTIONS: ReadonlySet<string> = new Set(words('assert invariant'));
/** Receivers that are loggers by name: `logger.warn(…)`, `log.info(…)` — not `dialog.warn(…)`. */
const LOGGER_RECEIVER = /^(?:log|logger)$/i;
/** Modules whose level functions are loggers: '@tauri-apps/plugin-log', './logger.ts'. */
const LOG_MODULE = /(?:^|[/-])(?:log|logger|logging)(?:\.[cm]?[jt]sx?)?$/;

// A letter, at most two punctuation marks, whitespace, at most two punctuation marks, a letter:
// "Send message", "Hello, world", "Note: x", "(beta) build".
const WORD_GAP = /\p{L}\p{M}*[^\s\p{L}\p{N}]{0,2}\s+[^\s\p{L}\p{N}]{0,2}\p{L}/u;
const SENTENCE_END = /[.!?…]$/u;
const CAPITALIZED_WORD = /^\p{Lu}\p{Ll}/u;

// ── allowlisted shapes ──────────────────────────────────────────────────────────────────────────
const URL_SHAPE = /^(?:(?:https?|wss?|mailto|tel|data|blob|ipc|tauri|asset|about|file):|\/\/?)\S*$/i;
// Case-sensitive on purpose: MIME types are written lowercase, while 'Show/Hide' and 'Yes/No' are labels.
const MIME_SHAPE = /^[a-z]+\/[a-z0-9][\w.+-]*(?:\s*;\s*[\w-]+=[\w.-]+)*$/;
const CSS_CUSTOM_PROPERTY = /^--[\w-]+$/;
const EVENT_NAME = /^[a-z][\w-]*(?:[:.][\w-]+)*$/;
const CHORD = /^(?:(?:Mod|Ctrl|Control|Alt|Option|Opt|Shift|Meta|Cmd|Command)\+)+\S+$/;
const MEDIA_FEATURE = String.raw`\(\s*[a-z-]+\s*(?::[^()]*)?\)`;
const MEDIA_QUERY = new RegExp(
  String.raw`^(?:(?:not|only)\s+)?(?:(?:all|screen|print)\s*(?:and\s+)?)?${MEDIA_FEATURE}(?:\s*(?:and|or|,)\s*(?:not\s+)?${MEDIA_FEATURE})*$`,
  'i',
);
// A compound identifier — 'NetworkError', 'ArrowUp', 'KeyK', 'Digit1', 'MacIntel' — never a label,
// which would be written with a space.
const COMPOUND_IDENTIFIER = /^\p{Lu}\p{Ll}+(?:\p{Lu}\p{Ll}*|\d+)+$/u;
// KeyboardEvent.key names that are also plausible labels; exempt only in a key context (see keyContext).
const AMBIGUOUS_KEY_NAME =
  /^(?:Enter|Escape|Esc|Tab|Backspace|Delete|Insert|Home|End|Shift|Control|Alt|Meta|Space|Spacebar|Dead|Process|Unidentified)$/;
const KEY_CONTEXT = /key/i;

/** Bare CSS keywords, HTML tag names and token-list words that appear in machine token lists. */
const MACHINE_WORDS: ReadonlySet<string> = new Set(
  words(`auto none hidden visible scroll clip normal inherit initial unset revert flex grid block inline contents
    center start end stretch baseline row column dense wrap nowrap both opacity transform color background all ease
    linear infinite alternate forwards backwards smooth instant contain cover fill solid transparent currentcolor
    a button input select textarea summary details iframe audio video area
    noopener noreferrer nofollow username email tel url off on`),
);
/** Characters prose words do not contain but CSS values, selectors and token lists do. */
const CODE_CHARACTER = /[-\d[\](){}:#.=*>+~/_@$%|^]/;

/** 'hidden auto', '1fr auto', 'tabular-nums slashed-zero', 'a[href], button:not([disabled])'. */
function isMachineTokenList(text: string): boolean {
  if (/\p{Lu}/u.test(text) || SENTENCE_END.test(text)) return false;
  const tokens = text.split(/[\s,]+/u).filter((token) => token !== '');
  return tokens.length > 0 && tokens.every((token) => CODE_CHARACTER.test(token) || MACHINE_WORDS.has(token));
}

const isMachineShape = (text: string): boolean =>
  URL_SHAPE.test(text) ||
  MIME_SHAPE.test(text) ||
  CSS_CUSTOM_PROPERTY.test(text) ||
  EVENT_NAME.test(text) ||
  CHORD.test(text) ||
  MEDIA_QUERY.test(text) ||
  COMPOUND_IDENTIFIER.test(text) ||
  isMachineTokenList(text);

export function isSentenceLike(text: string): boolean {
  const trimmed = text.trim();
  return (
    LETTER.test(trimmed) && (WORD_GAP.test(trimmed) || SENTENCE_END.test(trimmed) || CAPITALIZED_WORD.test(trimmed))
  );
}

type Options = readonly [{ readonly sentences: boolean }];

interface RenderedString {
  readonly node: Node;
  readonly text: string;
}

/** Yields string-ish nodes that would end up rendered, walking through ?:, &&, ||, ??, +, arrays, casts. */
function* renderedStrings(node: Node | null | undefined): Generator<RenderedString> {
  if (!node) return;
  if (is(node, 'Literal')) {
    if (typeof node.value === 'string') yield { node, text: node.value };
  } else if (is(node, 'TemplateLiteral')) {
    for (const quasi of node.quasis) yield { node: quasi, text: quasi.value.cooked ?? quasi.value.raw };
  } else if (is(node, 'ConditionalExpression')) {
    yield* renderedStrings(node.consequent);
    yield* renderedStrings(node.alternate);
  } else if (is(node, 'LogicalExpression') || (is(node, 'BinaryExpression') && node.operator === '+')) {
    yield* renderedStrings(node.left);
    yield* renderedStrings(node.right);
  } else if (is(node, 'ArrayExpression')) {
    for (const element of node.elements) yield* renderedStrings(element);
  } else if (is(node, 'JSXExpressionContainer') || isTsWrapper(node)) {
    yield* renderedStrings(node.expression);
  }
}

/** Rendered strings plus the text-bearing values of option objects/arrays (toast specs, `items={[{ label }]}`). */
function* displayedStrings(node: Node | null | undefined, depth = 0): Generator<RenderedString> {
  if (!node || depth > 4) return;
  if (is(node, 'ObjectExpression')) {
    for (const property of node.properties) {
      if (!is(property, 'Property')) continue;
      const key = property.computed ? staticString(property.key) : nameOf(property.key);
      if (key !== undefined && isNonTextProp(key)) continue;
      yield* displayedStrings(property.value, depth + 1);
    }
  } else if (is(node, 'ArrayExpression')) {
    for (const element of node.elements) yield* displayedStrings(element, depth + 1);
  } else if (is(node, 'JSXExpressionContainer') || isTsWrapper(node)) {
    yield* displayedStrings(node.expression, depth);
  } else if (is(node, 'ConditionalExpression')) {
    yield* displayedStrings(node.consequent, depth);
    yield* displayedStrings(node.alternate, depth);
  } else if (is(node, 'LogicalExpression')) {
    yield* displayedStrings(node.left, depth);
    yield* displayedStrings(node.right, depth);
  } else {
    yield* renderedStrings(node);
  }
}

function isVisibleAttribute(attribute: JSXAttribute, opening: JSXOpeningElement): boolean {
  const name = attributeName(attribute);
  if (UI_ATTRS.has(name)) return true;
  const tag = intrinsicTagName(opening);
  if (tag === undefined) return !isNonTextProp(name);
  if (tag === 'input' && name === 'value') {
    const typeAttribute = opening.attributes.find((a) => is(a, 'JSXAttribute') && attributeName(a) === 'type');
    const inputType = is(typeAttribute, 'JSXAttribute') ? staticString(typeAttribute.value) : undefined;
    return inputType === 'button' || inputType === 'submit' || inputType === 'reset';
  }
  return false;
}

/** The expression whose declared type decides a literal or template quasi, with its static text. */
function typedExpressionOf(node: Node): { readonly expression: Node; readonly value: string } | undefined {
  const expression = is(node, 'TemplateElement') ? node.parent : node;
  const value = staticString(expression);
  return expression && value !== undefined ? { expression, value } : undefined;
}

/**
 * The name a value is bound to: the variable, property, assignment target or callee it flows into,
 * looking through arrays, `new Set([…])` / `new Map([…])`, casts and `?:` / `&&` / `||` / `??`.
 */
function bindingName(node: Node): string | undefined {
  let child = node;
  let parent = node.parent ?? null;
  while (
    parent &&
    (is(parent, 'ArrayExpression') ||
      isTsWrapper(parent) ||
      (is(parent, 'ConditionalExpression') && parent.test !== child) ||
      is(parent, 'LogicalExpression') ||
      (is(parent, 'NewExpression') && /^(?:Set|Map)$/.test(calleeName(parent.callee) ?? '')))
  ) {
    child = parent;
    parent = parent.parent ?? null;
  }
  if (is(parent, 'VariableDeclarator')) return parent.init === child ? nameOf(parent.id) : undefined;
  if (is(parent, 'Property')) return parent.value === child ? nameOf(parent.key) : undefined;
  if (is(parent, 'AssignmentExpression')) return parent.right === child ? memberPath(parent.left)?.at(-1) : undefined;
  if (is(parent, 'CallExpression') || is(parent, 'NewExpression')) return calleeName(parent.callee);
  return undefined;
}

/** Objects of CSS values or HTTP headers: `style: {…}`, `const scrollerStyle = {…}`, `new Headers({…})`. */
const STYLE_OR_HEADERS = /^(?:(?:\w*S|s)tyles?|(?:\w*H|h)eaders)$/;

const MODULE_SPECIFIER_PARENTS = new Set([
  'ImportDeclaration',
  'ExportNamedDeclaration',
  'ExportAllDeclaration',
  'ImportExpression',
  'ImportAttribute',
  'TSExternalModuleReference',
  'TSModuleDeclaration',
]);
const KEYED_PARENTS = new Set([
  'Property',
  'PropertyDefinition',
  'MethodDefinition',
  'AccessorProperty',
  'TSPropertySignature',
  'TSMethodSignature',
]);

export default defineRule<Options>({
  meta: {
    type: 'problem',
    docs: { description: 'User-facing text must come from the copy catalog (t("…")), never a literal.' },
    schema: [
      {
        type: 'object',
        properties: { sentences: { type: 'boolean' } },
        additionalProperties: false,
      },
    ],
    defaultOptions: [{ sentences: false }],
    messages: {
      literal: 'User-facing text must come from the copy catalog (t("…")), not a literal: {{text}}',
      sentence:
        'This string looks like user-facing text; put it in src/copy and use t("…") (or move machine strings to a typed constant): {{text}}',
      castCopyText: 'Only t() / useCopy() may produce CopyText; casting a literal bypasses the copy catalog: {{text}}',
    },
  },
  create(context: RuleContext<Options>) {
    const [{ sentences }] = context.options;
    const types = typeInfo(context);
    const reported = new Set<Node>();

    const report = (node: Node, messageId: string, text: string): void => {
      if (reported.has(node)) return;
      reported.add(node);
      context.report({ node, messageId, data: { text: text.trim().slice(0, 40) } });
    };

    const isTypedToken = (node: Node): boolean => {
      const typed = types && typedExpressionOf(node);
      return types !== undefined && typed !== undefined && isDeclaredToken(types, typed.expression, typed.value);
    };

    /** `import { info } from '@tauri-apps/plugin-log'` → true for `info`. */
    const isImportedFromLogModule = (identifier: Node & { readonly name: string }): boolean => {
      const variable = findVariable(context.sourceCode.getScope(identifier), identifier.name);
      return (variable?.defs ?? []).some(
        (def) =>
          def.type === 'ImportBinding' &&
          is(def.parent, 'ImportDeclaration') &&
          LOG_MODULE.test(String(def.parent.source.value)),
      );
    };

    /** `console.x(…)`, `platform.log(…)`, `log(…)`, `logger.warn(…)`, plugin-log's `info(…)`, `assert(…)`. */
    const isDiagnosticCall = (callee: Node): boolean => {
      if (is(callee, 'Identifier')) {
        if (ASSERTIONS.has(callee.name) || callee.name === 'log') return true;
        return LOG_LEVELS.has(callee.name) && isImportedFromLogModule(callee);
      }
      const path = memberPath(callee);
      const method = path?.at(-1) ?? '';
      const receiver = path?.at(-2);
      if (receiver === undefined) return false;
      if (receiver === 'console') return true;
      if (receiver === 'platform' && method === 'log') return true;
      return LOGGER_RECEIVER.test(receiver) && LOG_LEVELS.has(method);
    };

    /** `super(message)` inside `class X extends SomeError`. */
    const isErrorSuperCall = (callee: Node): boolean => {
      if (callee.type !== 'Super') return false;
      for (let node = callee.parent ?? null; node; node = node.parent ?? null) {
        if (node.type === 'ClassDeclaration' || node.type === 'ClassExpression') {
          const superClass = (node as Node & { readonly superClass?: Node | null }).superClass;
          return ERROR_CLASS.test(superClass ? (calleeName(superClass) ?? '') : '');
        }
      }
      return false;
    };

    /** True when the literal sits in a position that is never rendered (see the file comment). */
    const isUnrenderedPosition = (node: Node): boolean => {
      const parent = node.parent ?? null;
      if (!parent) return false;
      if (MODULE_SPECIFIER_PARENTS.has(parent.type)) return true;
      // Type positions: `type A = 'x'`, `T['x']`, enum member names.
      if (parent.type === 'TSLiteralType' || parent.type === 'TSEnumMember') return true;
      if (KEYED_PARENTS.has(parent.type) && (parent as Node & { readonly key?: Node }).key === node) return true;
      if (is(parent, 'MemberExpression') && parent.computed && parent.property === node) return true;
      if (is(parent, 'ExpressionStatement') && parent.directive !== undefined) return true;
      if (is(parent, 'SwitchCase')) return parent.test === node;
      if (is(parent, 'BinaryExpression') && parent.operator === 'in' && parent.left === node) return true;

      const { consumer, child } = valueConsumer(node);
      if (!consumer) return false;
      if (is(consumer, 'JSXExpressionContainer') || is(consumer, 'JSXAttribute')) return true; // the JSX pass owns these
      if (consumer.type === 'ThrowStatement') return true;
      if (is(consumer, 'BinaryExpression') && /^[!=]==?$/.test(consumer.operator)) return true;
      if (is(consumer, 'AssignmentExpression') && consumer.right === child) {
        return memberPath(consumer.left)?.at(-1) === 'displayName';
      }
      if (is(consumer, 'Property') && consumer.value === child) {
        const key = consumer.computed ? staticString(consumer.key) : nameOf(consumer.key);
        if (key === 'displayName' || (key !== undefined && isTokenKey(key))) return true;
        const object = consumer.parent;
        return is(object, 'ObjectExpression') && STYLE_OR_HEADERS.test(bindingName(object) ?? '');
      }
      if (is(consumer, 'CallExpression') || is(consumer, 'NewExpression')) {
        const index = consumer.arguments.indexOf(child);
        if (index < 0) return false;
        if (is(consumer, 'NewExpression') && ERROR_CLASS.test(calleeName(consumer.callee) ?? '')) return true;
        if (is(consumer, 'CallExpression') && (isDiagnosticCall(consumer.callee) || isErrorSuperCall(consumer.callee)))
          return true;
        const path = memberPath(consumer.callee);
        if (/^(?:set|append)$/.test(path?.at(-1) ?? '') && /(?:^h|H)eaders$/.test(path?.at(-2) ?? '')) return true;
        const callee = calleeName(consumer.callee);
        if (
          index === 0 &&
          callee !== undefined &&
          (TRANSLATE_FUNCTIONS.has(callee) || MACHINE_ARGUMENT_CALLS.has(callee))
        )
          return true;
      }
      return false;
    };

    /** With type information: a value in an object literal declared as a CSS style object. */
    const isTypedStyleValue = (node: Node): boolean => {
      if (!types) return false;
      const { consumer, child } = valueConsumer(node);
      if (!is(consumer, 'Property') || consumer.value !== child || !is(consumer.parent, 'ObjectExpression'))
        return false;
      const names = declaredTypeNames(types, consumer.parent);
      return names.has('CSSProperties') || names.has('Properties');
    };

    /** `allowTokens`: component props and option objects, where a declared literal-union type means "token". */
    const checkRendered = (expression: Node | undefined, { allowTokens }: { readonly allowTokens: boolean }): void => {
      for (const { node, text } of allowTokens ? displayedStrings(expression) : renderedStrings(expression)) {
        if (!LETTER.test(text)) continue;
        if (allowTokens && isTypedToken(node)) continue;
        report(node, 'literal', text);
      }
    };

    const checkSentence = (node: Node, text: string): void => {
      const trimmed = text.trim();
      if (!isSentenceLike(trimmed) || isMachineShape(trimmed)) return;
      if (AMBIGUOUS_KEY_NAME.test(trimmed) && KEY_CONTEXT.test(bindingName(node) ?? '')) return;
      if (isUnrenderedPosition(node) || isTypedToken(node) || isTypedStyleValue(node)) return;
      report(node, 'sentence', text);
    };

    const sentenceVisitors: Visitors = sentences
      ? {
          Literal(node) {
            if (typeof node.value === 'string') checkSentence(node, node.value);
          },
          TemplateLiteral(node) {
            const text = templateText(node);
            if (text !== undefined && !isAuthorizationValue(node)) checkSentence(node, text);
          },
        }
      : {};

    return {
      ...sentenceVisitors,
      JSXText(node) {
        if (LETTER.test(node.value)) report(node, 'literal', node.value);
      },
      JSXExpressionContainer(node) {
        const parentType = node.parent?.type;
        if (parentType === 'JSXElement' || parentType === 'JSXFragment')
          checkRendered(node.expression, { allowTokens: false });
      },
      JSXAttribute(node) {
        const opening = node.parent;
        if (!node.value || !is(opening, 'JSXOpeningElement')) return;
        if (!isVisibleAttribute(node, opening)) return;
        checkRendered(node.value, { allowTokens: intrinsicTagName(opening) === undefined });
      },
      AssignmentExpression(node) {
        const target = memberPath(node.left);
        if (target?.at(-1) === 'title' && target.at(-2) === 'document')
          checkRendered(node.right, { allowTokens: false });
      },
      CallExpression(node) {
        const path = memberPath(node.callee);
        const isToast =
          (path?.length === 1 && path[0] === 'toast') ||
          (path !== undefined &&
            path.length >= 2 &&
            /toast/i.test(path.at(-2) ?? '') &&
            TOAST_METHODS.has(path.at(-1) ?? ''));
        if (isToast) for (const argument of node.arguments) checkRendered(argument, { allowTokens: true });
      },
      TSAsExpression(node) {
        checkCopyTextCast(node.expression, node.typeAnnotation);
      },
      TSSatisfiesExpression(node) {
        checkCopyTextCast(node.expression, node.typeAnnotation);
      },
      TSTypeAssertion(node) {
        checkCopyTextCast(node.expression, node.typeAnnotation);
      },
    };

    function checkCopyTextCast(expression: Node, annotation: Node | undefined): void {
      if (!is(annotation, 'TSTypeReference') || nameOf(annotation.typeName) !== 'CopyText') return;
      for (const { node, text } of renderedStrings(expression)) {
        if (LETTER.test(text)) report(node, 'castCopyText', text);
      }
    }
  },
});

/** `Bearer ${token}`: an HTTP Authorization value, the scheme followed by exactly one interpolation. */
function isAuthorizationValue(node: TemplateLiteral): boolean {
  const [scheme, rest] = node.quasis.map((quasi) => quasi.value.cooked ?? quasi.value.raw);
  return node.quasis.length === 2 && rest === '' && /^(?:Basic|Bearer|Digest|Token) $/.test(scheme ?? '');
}

/**
 * Static text of a template literal with each `${…}` replaced by a placeholder word, so
 * `${count} messages` reads as prose; undefined when the quasis contain no letters at all.
 */
function templateText(node: TemplateLiteral): string | undefined {
  const quasis = node.quasis.map((quasi) => quasi.value.cooked ?? quasi.value.raw);
  return quasis.some((quasi) => LETTER.test(quasi)) ? quasis.join('x') : undefined;
}
