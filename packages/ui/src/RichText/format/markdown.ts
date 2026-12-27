/**
 * The rich-text document (src/lib/rich-text.ts) → GFM markdown. A pure, synchronous walk: the editor calls it on
 * every change, so `onChange` always carries what is on screen (no parser, nothing async; the parse back, markdown
 * → document, runs in the markdown worker: src/workers/markdown/editor-doc.ts).
 *
 * The output is the canonical form of the round-trip suite (tests/unit/rich-text/round-trip.test.ts): markdown →
 * editor → markdown is stable, and a document already in this form comes back unchanged. The normalisations (what a
 * first round trip may rewrite) are listed in docs/recipes/use-the-rich-text-editor.md › Normalisations:
 *  - bullets are `-` (`*` for a list right after another bullet list, so the two stay apart), ordered markers `1.`
 *    (`1)` likewise), emphasis `_` (`*` inside a word), strong `**`, strike `~~`, fences ``` (longer when the code
 *    holds backticks), thematic breaks `---`, hard breaks a backslash (`<br>` in headings and table cells);
 *  - text is escaped where it would otherwise read as syntax, and only there (`snake_case` stays as is);
 *  - empty paragraphs and trailing hard breaks are dropped; the first table row is the header row;
 *  - raw nodes (`rawBlock`, `rawInline`) are written back exactly as they were read;
 *  - citations (`citation` nodes, ./citations.ts) are written `[^n]`, numbered by first reference, and their
 *    definitions (`[^n]: [Title](url)`) follow the text, one per line.
 */
import {
  RICH_TEXT_NODE as N,
  numberAttr,
  stringAttr,
  type RichTextMarkJson,
  type RichTextNodeJson,
} from '../../lib/rich-text.ts';
import { CITATION_NODE, citationDefinitions, citationNumbers, citationOf, documentCitations } from './citations.ts';

/** How a custom mark (an extension's) is written: the delimiters around its text. */
export interface MarkdownMarkRule {
  readonly open: string;
  readonly close: string;
}

/** Hooks for nodes and marks the built-in serialiser does not know (an extension added through `extensions`). */
export interface MarkdownSerializeOptions {
  readonly marks?: Readonly<Record<string, MarkdownMarkRule>>;
  /** A custom block: its markdown (may span lines). `blocks` serialises child blocks the standard way. */
  readonly nodes?: Readonly<
    Record<string, (node: RichTextNodeJson, blocks: (children: readonly RichTextNodeJson[]) => string) => string>
  >;
  /** Set by `toMarkdown`: each citation label's number (by first reference); absent, a citation keeps its label. */
  readonly citationNumbers?: ReadonlyMap<string, string>;
}

// ── inline ───────────────────────────────────────────────────────────────────────────────────────

const WORD = /[\p{L}\p{N}]/u;
const ENTITY_LIKE = /^&(?:#[0-9]{1,7}|#[xX][0-9a-fA-F]{1,6}|[A-Za-z][A-Za-z0-9]{1,31});/;
const TAG_START = /[A-Za-z/!?]/;

/** Mark nesting order: the outermost first (a link holds formatting; code and math hold nothing). */
const MARK_RANK: Readonly<Record<string, number>> = { link: 0, bold: 1, italic: 2, strike: 3, code: 9, math: 9 };
const rankOf = (mark: RichTextMarkJson): number => MARK_RANK[mark.type] ?? 5;

/** Marks whose delimiters may not touch whitespace on their inner side (CommonMark's flanking rules). */
const FLANKING: ReadonlySet<string> = new Set(['bold', 'italic', 'strike']);
/** Marks written as one literal span (no escaping inside, no other mark changes inside). */
const SPAN: ReadonlySet<string> = new Set(['code', 'math']);

interface InlineContext {
  /** In a table cell: `|` is escaped and a hard break is `<br>`. */
  readonly table: boolean;
  /** In a heading: a hard break is `<br>`. */
  readonly heading: boolean;
  /** `$` must be escaped (the block holds math, or enough dollars to read as math). */
  readonly dollars: boolean;
  readonly options: MarkdownSerializeOptions;
}

function escapeText(text: string, context: InlineContext): string {
  let out = '';
  // A delimiter can only meet the text at its first or last non-space character (edge spaces move outside marks).
  const first = text.search(/\S/);
  const last = text.length - 1 - text.split('').reverse().join('').search(/\S/);
  for (let i = 0; i < text.length; i++) {
    const char = text.charAt(i);
    const previous = i > 0 ? text.charAt(i - 1) : '';
    const next = text.charAt(i + 1);
    switch (char) {
      case '\\':
        out += '\\\\';
        break;
      case '*':
      case '`':
      case '[':
      case ']':
        out += `\\${char}`;
        break;
      case '_':
        // Inside a word an underscore can neither open nor close emphasis: `snake_case` stays readable.
        out += WORD.test(previous) && WORD.test(next) ? '_' : '\\_';
        break;
      case '~':
        // Strike needs two tildes: a lone one inside the text is plain; at an edge it may meet a delimiter.
        out += previous === '~' || next === '~' || i === first || i === last ? '\\~' : '~';
        break;
      case '<':
        out += TAG_START.test(next) ? '\\<' : '<';
        break;
      case '&':
        out += ENTITY_LIKE.test(text.slice(i)) ? '\\&' : '&';
        break;
      case '$':
        out += context.dollars ? '\\$' : '$';
        break;
      case '|':
        out += context.table ? '\\|' : '|';
        break;
      default:
        out += char;
    }
  }
  return out;
}

const sameMark = (a: RichTextMarkJson, b: RichTextMarkJson): boolean =>
  a.type === b.type && JSON.stringify(a.attrs ?? {}) === JSON.stringify(b.attrs ?? {});

const sameMarks = (a: readonly RichTextMarkJson[], b: readonly RichTextMarkJson[]): boolean =>
  a.length === b.length &&
  a.every((mark, index) => {
    const other = b[index];
    return other !== undefined && sameMark(mark, other);
  });

const sortedMarks = (node: RichTextNodeJson): RichTextMarkJson[] =>
  [...(node.marks ?? [])].sort((a, b) => rankOf(a) - rankOf(b));

/** A code span with a fence one longer than any backtick run inside, padded where CommonMark would trim. */
function codeSpan(text: string): string {
  const content = text.replace(/\n/g, ' ');
  const longest = Math.max(0, ...[...content.matchAll(/`+/g)].map((match) => match[0].length));
  const fence = '`'.repeat(longest + 1);
  const pad = content.startsWith('`') || content.endsWith('`') || (/^ .* $/.test(content) && content.trim() !== '');
  return pad ? `${fence} ${content} ${fence}` : `${fence}${content}${fence}`;
}

function mathSpan(tex: string): string {
  const content = tex.replace(/\n/g, ' ');
  return content.includes('$') ? `$$${content}$$` : `$${content}$`;
}

const linkDestination = (url: string): string =>
  url === '' || /[\s()<>]/.test(url) ? `<${url.replace(/[<>]/g, (char) => `\\${char}`)}>` : url;

const linkTitle = (title: unknown): string =>
  typeof title === 'string' && title !== '' ? ` "${title.replace(/["\\]/g, (char) => `\\${char}`)}"` : '';

const escapeLabel = (text: string): string => text.replace(/[\\[\]]/g, (char) => `\\${char}`);

/** `<url>` when the link is its own text (an autolink), else undefined. */
function autolink(href: string, text: string): string | undefined {
  if (/^https?:\/\/[^\s<>]+$/i.test(href) && text === href) return `<${href}>`;
  if (href.toLowerCase() === `mailto:${text}`.toLowerCase() && /^[^\s@<>]+@[^\s@<>]+$/.test(text)) return `<${text}>`;
  return undefined;
}

function openMark(mark: RichTextMarkJson, italicMarker: string, context: InlineContext): string {
  switch (mark.type) {
    case 'bold':
      return '**';
    case 'italic':
      return italicMarker;
    case 'strike':
      return '~~';
    case 'link':
      return '[';
    default:
      return context.options.marks?.[mark.type]?.open ?? '';
  }
}

function closeMark(mark: RichTextMarkJson, italicMarker: string, context: InlineContext): string {
  switch (mark.type) {
    case 'bold':
      return '**';
    case 'italic':
      return italicMarker;
    case 'strike':
      return '~~';
    case 'link': {
      const href = stringAttr(mark, 'href');
      return `](${linkDestination(href)}${linkTitle(mark.attrs?.['title'])})`;
    }
    default:
      return context.options.marks?.[mark.type]?.close ?? '';
  }
}

/** One inline piece: literal output, and the marks it sits in. */
interface Piece {
  readonly marks: readonly RichTextMarkJson[];
  /** Written as is (already escaped / a span / a node's syntax). */
  readonly out: string;
  /** Plain text of the piece (for autolinks and flanking decisions). */
  readonly plain: string;
  /** A text piece (its edges may hold whitespace to move outside flanking delimiters). */
  readonly text: boolean;
}

function pieces(nodes: readonly RichTextNodeJson[], context: InlineContext): Piece[] {
  const out: Piece[] = [];
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    if (node === undefined) continue;
    const marks = sortedMarks(node);
    const span = marks.find((mark) => SPAN.has(mark.type));
    if (node.type === N.text && span !== undefined) {
      // A code or math span runs over every following text node with exactly the same marks (formatting that
      // changes inside it cannot be written: the span holds literal text).
      let text = node.text ?? '';
      const outer = marks.filter((mark) => !SPAN.has(mark.type));
      while (nodes[i + 1]?.type === N.text && sameMarks(sortedMarks(nodes[i + 1] as RichTextNodeJson), marks)) {
        i++;
        text += nodes[i]?.text ?? '';
      }
      out.push({
        marks: outer,
        out: span.type === 'math' ? mathSpan(text) : codeSpan(text),
        plain: text,
        text: false,
      });
      continue;
    }
    switch (node.type) {
      case N.text:
        out.push({ marks, out: escapeText(node.text ?? '', context), plain: node.text ?? '', text: true });
        break;
      case N.hardBreak:
        out.push({ marks, out: context.table || context.heading ? '<br>' : '\\\n', plain: '\n', text: false });
        break;
      case N.image: {
        const src = stringAttr(node, 'src');
        const alt = stringAttr(node, 'alt');
        out.push({
          marks: marks.filter((mark) => mark.type === 'link'),
          out: `![${escapeLabel(alt)}](${linkDestination(src)}${linkTitle(node.attrs?.['title'])})`,
          plain: alt,
          text: false,
        });
        break;
      }
      case N.rawInline:
        out.push({ marks, out: stringAttr(node, 'source'), plain: stringAttr(node, 'source'), text: false });
        break;
      case CITATION_NODE: {
        const { label } = citationOf(node);
        const number = context.options.citationNumbers?.get(label) ?? label;
        out.push({ marks, out: `[^${number}]`, plain: `[${number}]`, text: false });
        break;
      }
      default: {
        // An unknown inline node (an extension's): its text, so nothing is lost.
        const text = (node.content ?? []).map((child) => child.text ?? '').join('') || (node.text ?? '');
        out.push({ marks, out: escapeText(text, context), plain: text, text: true });
      }
    }
  }
  // Hard breaks at the end of a block mean nothing in markdown (a trailing backslash is a literal one).
  while (out.length > 0 && out[out.length - 1]?.plain === '\n' && !out[out.length - 1]?.text) out.pop();
  return out;
}

/**
 * The first character written after `mark` closes, for a mark opening at piece `from` inside `outer` (the marks open
 * around it, outermost first): it stays open while the pieces keep `outer` and then `mark` as their leading marks
 * (a mark that sorts before it would close it). After it come an outer mark's closer, the whitespace held back from
 * the run's end, the next piece's openers (its leading whitespace first), or the next piece's text ('' at the end).
 */
function charAfterRun(
  all: readonly Piece[],
  from: number,
  mark: RichTextMarkJson,
  outer: readonly RichTextMarkJson[],
): string {
  const prefix = [...outer, mark];
  const continues = (piece: Piece): boolean =>
    prefix.every((wanted, at) => {
      const have = piece.marks[at];
      return have !== undefined && sameMark(have, wanted);
    });
  let i = from;
  while (i < all.length && continues(all[i] as Piece)) i++;
  const next = all[i];
  if (next === undefined) return '';
  const last = all[i - 1];
  let keep = 0;
  while (
    keep < outer.length &&
    next.marks[keep] !== undefined &&
    sameMark(next.marks[keep] as RichTextMarkJson, outer[keep] as RichTextMarkJson)
  )
    keep++;
  if (keep < outer.length) return '*';
  if (last?.text === true && /\s$/.test(last.out)) return ' ';
  const opens = next.marks.slice(keep);
  // The next piece's leading whitespace goes before its emphasis openers.
  if (next.text && opens.some((m) => FLANKING.has(m.type)) && /^\s/.test(next.out)) return ' ';
  if (opens.some((m) => FLANKING.has(m.type) || m.type === 'link')) return '*';
  return next.out.charAt(0);
}

/** The plain text a link holds (for autolink detection): its pieces while the link mark lasts. */
function linkPlain(all: readonly Piece[], from: number, link: RichTextMarkJson): { plain: string; simple: boolean } {
  let plain = '';
  let simple = true;
  for (let i = from; i < all.length; i++) {
    const piece = all[i];
    if (!piece?.marks.some((mark) => sameMark(mark, link))) break;
    plain += piece.plain;
    if (!piece.text || piece.marks.length > 1) simple = false;
  }
  return { plain, simple };
}

/** Adjacent text nodes with the same marks as one (an editor's document never has them; built JSON may). */
function mergeTextNodes(nodes: readonly RichTextNodeJson[]): readonly RichTextNodeJson[] {
  const out: RichTextNodeJson[] = [];
  for (const node of nodes) {
    const last = out[out.length - 1];
    if (last?.type === N.text && node.type === N.text && sameMarks(sortedMarks(last), sortedMarks(node))) {
      out[out.length - 1] = { ...last, text: (last.text ?? '') + (node.text ?? '') };
    } else {
      out.push(node);
    }
  }
  return out;
}

function countDollars(nodes: readonly RichTextNodeJson[]): { dollars: number; math: boolean } {
  let dollars = 0;
  let math = false;
  for (const node of nodes) {
    if ((node.marks ?? []).some((mark) => mark.type === 'math')) math = true;
    else if (node.type === N.text) dollars += (node.text ?? '').split('$').length - 1;
  }
  return { dollars, math };
}

/** Inline content → markdown (one string; hard breaks are newlines). */
export function inlineToMarkdown(
  nodes: readonly RichTextNodeJson[],
  options: { readonly table?: boolean; readonly heading?: boolean },
  serialize: MarkdownSerializeOptions = {},
): string {
  const { dollars, math } = countDollars(nodes);
  const context: InlineContext = {
    table: options.table === true,
    heading: options.heading === true,
    dollars: dollars >= 2 || (dollars >= 1 && math),
    options: serialize,
  };
  const all = pieces(mergeTextNodes(nodes), context);
  let out = '';
  /** The marks open right now, outermost first, each with the italic marker it opened with. */
  const open: { mark: RichTextMarkJson; marker: string }[] = [];
  /** Whitespace held back from the end of the last text piece (it goes after closing delimiters). */
  let pendingSpace = '';
  /** The last closer written cannot close before a word character: encode the next one if it is. */
  let guardNext = false;
  let skipUntilLinkEnds: RichTextMarkJson | null = null;

  const lastChar = (): string => (pendingSpace !== '' ? ' ' : lastCodePoint(out));

  for (let index = 0; index < all.length; index++) {
    const piece = all[index];
    if (piece === undefined) continue;
    if (skipUntilLinkEnds !== null) {
      if (piece.marks.some((mark) => skipUntilLinkEnds !== null && sameMark(mark, skipUntilLinkEnds))) continue;
      skipUntilLinkEnds = null;
    }
    // Close what this piece does not continue (from the innermost).
    let keep = 0;
    while (keep < open.length && keep < piece.marks.length) {
      const current = open[keep];
      const wanted = piece.marks[keep];
      if (current === undefined || wanted === undefined || !sameMark(current.mark, wanted)) break;
      keep++;
    }
    const closing = open.splice(keep).reverse();
    for (const { mark, marker } of closing) {
      const before = lastCodePoint(out);
      out += closeMark(mark, marker, context);
      // A closer right after punctuation is right-flanking only before a space or more punctuation.
      // An underscore never closes before a word character either.
      guardNext = FLANKING.has(mark.type) && (isPunctuation(before) || marker === '_');
    }
    if (pendingSpace !== '') guardNext = false;
    out += pendingSpace;
    pendingSpace = '';

    let body = piece.out;
    const opening = piece.marks.slice(keep);
    if (piece.text && opening.some((mark) => FLANKING.has(mark.type))) {
      // Whitespace never sits just inside an emphasis delimiter: move it before the opener.
      const lead = /^\s+/.exec(body)?.[0] ?? '';
      if (lead !== '') guardNext = false;
      out += lead;
      body = body.slice(lead.length);
    }
    let first = true;
    for (const mark of opening) {
      if (mark.type === 'link') {
        const { plain, simple } = linkPlain(all, index, mark);
        const auto = simple ? autolink(stringAttr(mark, 'href'), plain) : undefined;
        if (auto !== undefined && opening.length === 1) {
          out += auto;
          skipUntilLinkEnds = mark;
          body = '';
          break;
        }
      }
      // `_` reads as emphasis only with no word character just outside it; inside a word it must be `*`.
      const outer = [...open.map((entry) => entry.mark)];
      const before = lastChar();
      const after = charAfterRun(all, index, mark, outer);
      // Italic: `_` reads as emphasis only with no word character just outside it, `*` merges with a `*` beside
      // it (a bold's `**`). Next to a star it is `_`, with the word character beside it encoded; else `*` inside
      // a word and `_` elsewhere.
      const marker = before === '*' || after === '*' ? '_' : isWordLike(before) || isWordLike(after) ? '*' : '_';
      if (mark.type === 'italic' && marker === '_' && isWordLike(before)) out = encodeLastCodePoint(out);
      const delimiter = openMark(mark, marker, context);
      if (first && FLANKING.has(mark.type) && isWordLike(lastChar())) {
        // An opener after a word character is left-flanking only before a word character: when punctuation
        // follows (another delimiter, an escape), the word character before it is written as a reference.
        const after = opening.length > 1 ? '*' : body.charAt(0);
        if (after === '' || isPunctuation(after)) out = encodeLastCodePoint(out);
      }
      // A `!` written just before a link's `[` would make the link an image.
      // (Escaped already when an odd number of backslashes precedes it.)
      if (mark.type === 'link' && /(?:^|[^\\])(?:\\\\)*!$/.test(out)) out = `${out.slice(0, -1)}\\!`;
      guardNext = false;
      out += delimiter;
      open.push({ mark, marker });
      first = false;
    }
    if (skipUntilLinkEnds !== null) continue;

    if (guardNext && isWordLike(body.charAt(0))) body = encodeFirstCodePoint(body);
    if (body !== '') guardNext = false;

    const next = all[index + 1];
    const closesFlanking =
      piece.text && open.some(({ mark }) => FLANKING.has(mark.type) && !next?.marks.some((m) => sameMark(m, mark)));
    if (closesFlanking) {
      const trail = /\s+$/.exec(body)?.[0] ?? '';
      body = body.slice(0, body.length - trail.length);
      out += body;
      pendingSpace = trail;
    } else {
      out += body;
    }
  }
  for (const { mark, marker } of open.reverse()) out += closeMark(mark, marker, context);
  out += pendingSpace;
  return out;
}

const PUNCTUATION = /[\p{P}\p{S}]/u;
const WHITESPACE = /\s/u;
const isPunctuation = (char: string): boolean => char !== '' && PUNCTUATION.test(char);
/** Neither whitespace nor punctuation (CommonMark's flanking rules treat these alike). */
const isWordLike = (char: string): boolean => char !== '' && !WHITESPACE.test(char) && !PUNCTUATION.test(char);
const lastCodePoint = (text: string): string => /[\s\S]$/u.exec(text)?.[0] ?? '';
const reference = (char: string): string => `&#x${(char.codePointAt(0) ?? 0).toString(16).toUpperCase()};`;
/**
 * A word character next to a delimiter written as a character reference (so the delimiter flanks punctuation).
 * The reference ends in `;`, so an intraword `_` beside it would now read as a delimiter: it is escaped too.
 */
const encodeLastCodePoint = (text: string): string => {
  const last = lastCodePoint(text);
  if (last === '') return text;
  const rest = text.slice(0, text.length - last.length);
  return (rest.endsWith('_') && !rest.endsWith('\\_') ? `${rest.slice(0, -1)}\\_` : rest) + reference(last);
};
const encodeFirstCodePoint = (text: string): string => {
  const first = /^[\s\S]/u.exec(text)?.[0] ?? '';
  if (first === '') return text;
  const rest = text.slice(first.length);
  return reference(first) + (rest.startsWith('_') ? `\\${rest}` : rest);
};

// ── blocks ───────────────────────────────────────────────────────────────────────────────────────

/** Encodes whitespace at the start and end of a line, which markdown would drop. */
function protectEdges(line: string): string {
  let out = line;
  const lead = /^[ \t]+/.exec(out)?.[0];
  if (lead !== undefined) out = (lead.startsWith('\t') ? '&#x9;' : '&#x20;') + out.slice(1);
  const trail = /(?<!\\)[ \t]+$/.exec(out)?.[0];
  if (trail !== undefined && out.trim() !== '') {
    out = out.slice(0, out.length - 1) + (trail.endsWith('\t') ? '&#x9;' : '&#x20;');
  }
  return out;
}

const LINE_START_RULES: readonly (readonly [RegExp, (line: string) => string])[] = [
  // ATX heading, block quote.
  [/^#{1,6}(?:[ \t]|$)/, (line) => `\\${line}`],
  [/^>/, (line) => `\\${line}`],
  // Bullet item (`*` is always escaped already).
  [/^[-+](?:[ \t]|$)/, (line) => `\\${line}`],
  // Ordered item.
  [/^\d{1,9}[.)](?:[ \t]|$)/, (line) => line.replace(/^(\d+)([.)])/, '$1\\$2')],
  // Setext underline or thematic break (a line of only `-`, `=` or `_`, maybe spaced).
  [/^(?:=+|-+|(?:-[ \t]*){3,}|(?:\\_[ \t]*){3,})[ \t]*$/, (line) => `\\${line}`],
  // Fence of tildes (backticks are always escaped already).
  [/^~{3,}/, (line) => `\\${line}`],
];

/** Escapes what would start a block at the start of a paragraph line. */
function protectLineStart(line: string): string {
  for (const [pattern, fix] of LINE_START_RULES) if (pattern.test(line)) return fix(line);
  return line;
}

function paragraphLines(node: RichTextNodeJson, serialize: MarkdownSerializeOptions): string {
  const text = inlineToMarkdown(node.content ?? [], {}, serialize);
  return text
    .split('\n')
    .map((line) => protectLineStart(protectEdges(line)))
    .join('\n');
}

function heading(node: RichTextNodeJson, serialize: MarkdownSerializeOptions): string {
  const level = Math.min(6, Math.max(1, numberAttr(node, 'level', 1)));
  let text = protectEdges(inlineToMarkdown(node.content ?? [], { heading: true }, serialize).replace(/\n/g, ' '));
  // A trailing run of `#` after a space would read as the heading's closing sequence.
  if (/(?:^|[ \t])#+$/.test(text)) text = `${text.slice(0, -1)}\\#`;
  return text === '' ? '#'.repeat(level) : `${'#'.repeat(level)} ${text}`;
}

function codeBlock(node: RichTextNodeJson): string {
  const text = (node.content ?? []).map((child) => child.text ?? '').join('');
  const language = stringAttr(node, 'language');
  const longest = Math.max(0, ...[...text.matchAll(/^[ \t]*(`{3,}|~{3,})/gm)].map((match) => match[1]?.length ?? 0));
  const tildes = language.includes('`');
  const fence = (tildes ? '~' : '`').repeat(Math.max(3, longest + 1));
  return `${fence}${language}\n${text === '' ? '' : `${text}\n`}${fence}`;
}

function mathBlock(node: RichTextNodeJson): string {
  const text = (node.content ?? []).map((child) => child.text ?? '').join('');
  return `$$\n${text === '' ? '' : `${text}\n`}$$`;
}

const prefixLines = (text: string, first: string, rest: string): string =>
  text
    .split('\n')
    .map((line, index) => (line === '' ? (index === 0 ? first.trimEnd() : '') : (index === 0 ? first : rest) + line))
    .join('\n');

function blockquote(node: RichTextNodeJson, state: BlockState): string {
  const inner = blocks(node.content ?? [], state);
  return inner
    .split('\n')
    .map((line) => (line === '' ? '>' : `> ${line}`))
    .join('\n');
}

/** Blocks that may follow a paragraph on the next line inside a tight list item (they interrupt it). */
const INTERRUPTS: ReadonlySet<string> = new Set([
  N.bulletList,
  N.orderedList,
  N.taskList,
  N.codeBlock,
  N.blockquote,
  N.heading,
  N.mathBlock,
]);

function listItemBody(item: RichTextNodeJson, tight: boolean, state: BlockState): string {
  const children = (item.content ?? []).filter(
    (child, index) => !(child.type === N.paragraph && (child.content ?? []).length === 0 && index > 0),
  );
  let out = '';
  let previous: RichTextNodeJson | undefined;
  for (const child of children) {
    const text = block(child, state, previous);
    if (previous !== undefined) out += tight && INTERRUPTS.has(child.type) ? '\n' : '\n\n';
    out += text;
    previous = child;
  }
  return out;
}

interface BlockState {
  readonly serialize: MarkdownSerializeOptions;
  /** The marker each list was written with: the next sibling list picks the other one. */
  readonly markers: WeakMap<RichTextNodeJson, string>;
}

function list(node: RichTextNodeJson, state: BlockState, previous: RichTextNodeJson | undefined): string {
  const tight = node.attrs?.['tight'] !== false;
  const items = node.content ?? [];
  const ordered = node.type === N.orderedList;
  const task = node.type === N.taskList;
  // A list right after another list of the same family would merge with it: the other marker keeps them apart.
  const previousMarker = previous === undefined ? undefined : state.markers.get(previous);
  const bullet = previousMarker === '-' ? '*' : '-';
  const delimiter = previousMarker === '.' ? ')' : '.';
  state.markers.set(node, ordered ? delimiter : bullet);
  const start = numberAttr(node, 'start', 1);
  return items
    .map((item, index) => {
      const marker = ordered
        ? `${String(start + index)}${delimiter} `
        : task
          ? `${bullet} [${item.attrs?.['checked'] === true ? 'x' : ' '}] `
          : `${bullet} `;
      const indent = ' '.repeat(ordered ? marker.length : 2);
      const body = listItemBody(item, tight, state);
      // GFM reads `- [ ]` alone as a plain item: an empty task holds an encoded space (the parse reads it as empty).
      if (body === '') return task ? `${marker}&#x20;` : marker.trimEnd();
      if (task && body.startsWith('\n')) return prefixLines(`&#x20;${body}`, marker, indent);
      return prefixLines(body, marker, indent);
    })
    .join(tight ? '\n' : '\n\n');
}

function tableCellText(cell: RichTextNodeJson, serialize: MarkdownSerializeOptions): string {
  const inline = (cell.content ?? []).flatMap((child, index) =>
    index === 0 ? (child.content ?? []) : [{ type: N.hardBreak }, ...(child.content ?? [])],
  );
  const text = inlineToMarkdown(inline, { table: true }, serialize).trim();
  return text === '' ? ' ' : text;
}

function table(node: RichTextNodeJson, serialize: MarkdownSerializeOptions): string {
  const rows = (node.content ?? []).map((row) => row.content ?? []);
  const columns = Math.max(1, ...rows.map((row) => row.length));
  const header = rows[0] ?? [];
  const line = (cells: readonly string[]): string => `| ${cells.join(' | ')} |`;
  const textOf = (row: readonly RichTextNodeJson[]): string[] =>
    Array.from({ length: columns }, (_, column) => {
      const cell = row[column];
      return cell === undefined ? ' ' : tableCellText(cell, serialize);
    });
  const delimiter = Array.from({ length: columns }, (_, column) => {
    const align = header[column]?.attrs?.['align'];
    return align === 'center' ? ':-:' : align === 'right' ? '--:' : align === 'left' ? ':--' : '---';
  });
  return [line(textOf(header)), line(delimiter), ...rows.slice(1).map((row) => line(textOf(row)))].join('\n');
}

function block(node: RichTextNodeJson, state: BlockState, previous: RichTextNodeJson | undefined): string {
  const custom = state.serialize.nodes?.[node.type];
  if (custom !== undefined) return custom(node, (children) => blocks(children, state));
  switch (node.type) {
    case N.paragraph:
      return paragraphLines(node, state.serialize);
    case N.heading:
      return heading(node, state.serialize);
    case N.blockquote:
      return blockquote(node, state);
    case N.bulletList:
    case N.orderedList:
    case N.taskList:
      return list(node, state, previous);
    case N.codeBlock:
      return codeBlock(node);
    case N.mathBlock:
      return mathBlock(node);
    case N.horizontalRule:
      return '---';
    case N.table:
      return table(node, state.serialize);
    case N.rawBlock:
      return stringAttr(node, 'source');
    case N.image:
      return paragraphLines({ type: N.paragraph, content: [node] }, state.serialize);
    default:
      // An unknown block (an extension's): its blocks, or its inline content as a paragraph.
      if ((node.content ?? []).some((child) => child.type === N.text || child.type === N.hardBreak)) {
        return paragraphLines(node, state.serialize);
      }
      return blocks(node.content ?? [], state);
  }
}

function isEmptyParagraph(node: RichTextNodeJson): boolean {
  return node.type === N.paragraph && (node.content ?? []).length === 0;
}

function blocks(nodes: readonly RichTextNodeJson[], state: BlockState): string {
  const parts: string[] = [];
  let previous: RichTextNodeJson | undefined;
  for (const node of nodes) {
    if (isEmptyParagraph(node)) continue;
    const text = block(node, state, previous);
    if (text === '') continue;
    parts.push(text);
    previous = node;
  }
  return parts.join('\n\n');
}

/** A rich-text document (or any node) → markdown, without a trailing newline ('' for an empty document). */
export function toMarkdown(doc: RichTextNodeJson, options: MarkdownSerializeOptions = {}): string {
  const citations = documentCitations(doc);
  const serialize = citations.length === 0 ? options : { ...options, citationNumbers: citationNumbers(citations) };
  const text = blocks(doc.type === N.doc ? (doc.content ?? []) : [doc], { serialize, markers: new WeakMap() });
  if (citations.length === 0) return text;
  const definitions = citationDefinitions(doc);
  return text === '' ? definitions : `${text}\n\n${definitions}`;
}
