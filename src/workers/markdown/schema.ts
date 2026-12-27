/**
 * The ONE allowlist of what rendered markdown may contain — shared by the worker (sanitize schema, final
 * shape) and the main-thread adapter (its components map is typed `Record<AllowedTag, …>`, so adding a
 * tag here without a renderer is a compile error, and its pre-pass drops every property not listed).
 *
 * Plain data plus type-only imports: the main thread imports this module without pulling the sanitizer
 * (or any parser) into its bundle.
 */
import type { Options as SanitizeSchema } from 'rehype-sanitize';

/**
 * MathML the math pass (./math.ts) may emit: KaTeX's output, after its own allowlist. Never allowed by the
 * sanitize schema — only that trusted pass, which runs after sanitizing, creates them.
 */
export const MATH_TAGS = [
  'math',
  'semantics',
  'mrow',
  'mi',
  'mn',
  'mo',
  'ms',
  'mtext',
  'mspace',
  'msup',
  'msub',
  'msubsup',
  'mfrac',
  'msqrt',
  'mroot',
  'mover',
  'munder',
  'munderover',
  'mtable',
  'mtr',
  'mtd',
  'mlabeledtr',
  'mstyle',
  'mpadded',
  'mphantom',
  'menclose',
  'merror',
  'mmultiscripts',
  'mprescripts',
  'none',
] as const;

export type MathTag = (typeof MATH_TAGS)[number];

const MATH_TAG_SET: ReadonlySet<string> = new Set(MATH_TAGS);

export function isMathTag(tagName: string): tagName is MathTag {
  return MATH_TAG_SET.has(tagName);
}

const TOKEN_ATTRIBUTES = ['mathvariant'] as const;
const OPERATOR_ATTRIBUTES = [
  'fence',
  'separator',
  'stretchy',
  'symmetric',
  'largeop',
  'movablelimits',
  'accent',
  'lspace',
  'rspace',
  'minsize',
  'maxsize',
  'form',
] as const;
const ALIGNMENT_ATTRIBUTES = ['columnalign', 'rowalign'] as const;

/** MathML attributes kept per tag (as KaTeX writes them; colours and links never). */
export const MATH_PROPERTIES: Readonly<Record<MathTag, readonly string[]>> = {
  math: ['display'],
  semantics: [],
  mrow: [],
  mi: TOKEN_ATTRIBUTES,
  mn: TOKEN_ATTRIBUTES,
  mo: [...TOKEN_ATTRIBUTES, ...OPERATOR_ATTRIBUTES],
  ms: TOKEN_ATTRIBUTES,
  mtext: TOKEN_ATTRIBUTES,
  mspace: ['width', 'height', 'depth', 'linebreak'],
  msup: [],
  msub: [],
  msubsup: [],
  mfrac: ['linethickness'],
  msqrt: [],
  mroot: [],
  mover: ['accent'],
  munder: ['accentunder'],
  munderover: ['accent', 'accentunder'],
  mtable: [
    ...ALIGNMENT_ATTRIBUTES,
    'columnspacing',
    'rowspacing',
    'columnlines',
    'rowlines',
    'frame',
    'framespacing',
    'displaystyle',
    'width',
  ],
  mtr: ALIGNMENT_ATTRIBUTES,
  mtd: [...ALIGNMENT_ATTRIBUTES, 'columnspan', 'rowspan'],
  mlabeledtr: ALIGNMENT_ATTRIBUTES,
  mstyle: ['displaystyle', 'scriptlevel', 'mathvariant'],
  mpadded: ['width', 'height', 'depth', 'lspace', 'voffset'],
  mphantom: [],
  menclose: ['notation'],
  merror: [],
  mmultiscripts: [],
  mprescripts: [],
  none: [],
};

/** Every element tag the worker may emit and the adapter renders. Anything else becomes text. */
export const ALLOWED_TAGS = [
  'a',
  'blockquote',
  'br',
  'code',
  'del',
  'em',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'hr',
  'img',
  'input',
  'li',
  'ol',
  'p',
  'pre',
  'section',
  'span',
  'strong',
  'sup',
  'table',
  'tbody',
  'td',
  'th',
  'thead',
  'tr',
  'ul',
  ...MATH_TAGS,
] as const;

export type AllowedTag = (typeof ALLOWED_TAGS)[number];

const ALLOWED_TAG_SET: ReadonlySet<string> = new Set(ALLOWED_TAGS);

export function isAllowedTag(tagName: string): tagName is AllowedTag {
  return ALLOWED_TAG_SET.has(tagName);
}

/**
 * Final shape: hast property names (camelCase) each tag may carry when it reaches the adapter. The data-*
 * properties are added by the worker AFTER sanitizing (trusted structure, never user-controlled):
 *  - pre: `dataLanguage` (sanitized info word), `dataCodeIndex` (index into HastBlock.codeTexts);
 *  - img: `dataImageIndex` (per-block image index, for the "loaded" UI state);
 *  - li / ul / ol: `dataTaskItem` / `dataTaskList` (GFM task lists; replaces GitHub's class names so
 *    `className` stays limited to `syn-*` / `language-*`);
 *  - footnote anchors, items, label and section: `dataFootnote*`, namespaced `id`s;
 *  - sup: `dataCite` (a citation marker "[n]" in text, see ./citations.ts);
 *  - span: `dataMention` (an "@handle" in text, see ./mentions.ts);
 *  - MathML: MATH_PROPERTIES (./math.ts).
 */
export const RENDER_PROPERTIES: Readonly<Record<AllowedTag, readonly string[]>> = {
  ...MATH_PROPERTIES,
  // ariaLabel: the pipeline's back-reference label (from the catalog strings in the handshake). The adapter
  // labels its button from the catalog on the main thread instead (UI text props take CopyText only).
  a: ['href', 'id', 'dataFootnoteRef', 'dataFootnoteBackref', 'dataFootnoteNumber', 'ariaDescribedBy', 'ariaLabel'],
  blockquote: [],
  br: [],
  code: ['className'],
  del: [],
  em: [],
  h1: [],
  h2: ['id', 'dataFootnoteLabel'],
  h3: [],
  h4: [],
  h5: [],
  h6: [],
  hr: [],
  img: ['src', 'alt', 'dataImageIndex'],
  input: ['checked'],
  li: ['id', 'dataTaskItem'],
  ol: ['start', 'dataTaskList'],
  p: [],
  pre: ['dataLanguage', 'dataCodeIndex'],
  section: ['dataFootnotes'],
  span: ['className', 'dataMention'],
  strong: [],
  sup: ['dataCite'],
  table: [],
  tbody: [],
  td: ['align'],
  th: ['align'],
  thead: [],
  tr: [],
  ul: ['dataTaskList'],
};

/** `className` tokens that may survive: highlight scopes and the fence language. */
export const ALLOWED_CLASS = /^(?:syn-[a-zA-Z]+|language-[\w#+.-]{1,32})$/;

/** URL schemes a link may use (anything else renders as text). Mailto is reduced further by the policy. */
export const LINK_PROTOCOLS = ['http', 'https', 'mailto'] as const;
/** URL schemes a remote image may use (it is still only fetched on request, through the media proxy). */
export const IMAGE_PROTOCOLS = ['http', 'https'] as const;

/**
 * rehype-sanitize schema for what mdast-util-to-hast (plus our footnote handlers) emits — GitHub-style,
 * minus everything the adapter does not render. Ids are NOT clobber-prefixed here (clobberPrefix ''):
 * user content cannot create ids (raw HTML is turned into text first) and the pipeline namespaces every
 * id per message afterwards, which also keeps footnote `href`s and `id`s consistent.
 */
export const SANITIZE_SCHEMA: SanitizeSchema = {
  tagNames: ALLOWED_TAGS.filter((tag) => tag !== 'span' && !isMathTag(tag)),
  attributes: {
    a: ['href', 'id', 'dataFootnoteRef', 'dataFootnoteBackref', 'dataFootnoteNumber', 'ariaDescribedBy', 'ariaLabel'],
    code: [['className', /^language-./]],
    h2: ['id', 'dataFootnoteLabel'],
    img: ['src', 'alt'],
    input: [['type', 'checkbox'], ['disabled', true], 'checked'],
    li: ['id', ['className', 'task-list-item']],
    ol: ['start', ['className', 'contains-task-list']],
    section: ['dataFootnotes'],
    td: ['align'],
    th: ['align'],
    ul: [['className', 'contains-task-list']],
  },
  required: { input: { type: 'checkbox', disabled: true } },
  protocols: { href: [...LINK_PROTOCOLS], src: [...IMAGE_PROTOCOLS] },
  ancestors: { tbody: ['table'], td: ['table'], th: ['table'], thead: ['table'], tr: ['table'] },
  clobber: [],
  clobberPrefix: '',
  strip: ['script', 'style'],
  allowComments: false,
  allowDoctypes: false,
};
