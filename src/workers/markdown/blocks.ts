/**
 * DocBuilder — turns a growing markdown text into stable, numbered blocks (worker only).
 *
 * One engine serves both paths: a stream appends deltas and calls `update()` per coalesced patch; a
 * finished message is appended in segments of about SEGMENT_CHARS, cut at line ends (progress pings
 * between them, so the worker's watchdog sees a long message working, not wedged), and finalised. The text
 * is parsed TAIL-ONLY: everything before `stable` has been promoted and is never parsed again (except a
 * block whose references resolve late, see below), and an open long list or table is parsed through a
 * window from its first unpromoted item (see OpenGroup) — so each step parses about one segment, whatever
 * the shape of the message. Only a single node that cannot be split (one huge paragraph) is re-parsed as
 * it grows, and segments grow with it, which keeps the total work linear.
 *
 * Promotion (streamdown's rule, generalised): CommonMark decides block structure line by line and never
 * reopens a closed block, so top-level node i is final once node i+1 exists and its start is certain (its
 * first line is complete; a table also needs its delimiter row). Streamdown's "blank line + two following
 * blocks" is a special case. The last node is final only as a fenced code block with a complete closing
 * line. And the parsed region is only ever cut where the next node parses the same on its own (see
 * `contextFree`): every later parse starts there, and micromark reads some lines differently after a
 * still-open construct. These rules are checked by property tests (streamed result == one-shot render,
 * promoted blocks never change silently) over generated documents and line-by-line structure changes.
 *
 * Grouped containers (see group.ts): every top-level fence streams as plain monospace line chunks promoted
 * every FENCE_CHUNK_LINES complete lines (and is then parsed through a window from its first open line,
 * like lists and tables) and is highlighted ONCE when it closes (the plain chunks are re-emitted
 * highlighted: same text, same lines, so the same height); lists/tables of at least
 * CONTAINER_CHUNK_CHARS promote completed items/rows in chunks of ≥ CONTAINER_CHUNK_CHARS (greedy from the
 * start, so a chunk boundary never moves). A one-shot render produces the same chunks.
 *
 * References without a whole-document bailout: link and footnote definitions are per-document state. A
 * stable definition is "known" to the parser through a STUB prefix: one `[label]: x` line for each known
 * label the parsed text mentions (the parser only needs the label to exist; rendering takes the content
 * from the registered definition, and a block's render root holds only the definitions it references), so
 * a parse costs the size of its own text, however many definitions came before. Stable blocks render
 * against stable definitions only; when a definition becomes stable, only blocks that mention its label (a
 * cheap over-approximation from their source) are re-parsed, and re-emitted if their output changed.
 * Footnotes are numbered by first reference in document order; a late resolution that renumbers re-emits
 * the blocks whose numbers changed. The footnote section is the document's trailing block (and, while
 * streaming, a block of its own after the tail, so a tail update does not carry it). At most
 * MAX_LINK_DEFINITIONS / MAX_FOOTNOTE_DEFINITIONS definitions are registered per document; later ones
 * render as their text.
 *
 * Every block's `hash` covers its source and everything else its output depends on (resolved
 * definitions, footnote numbers, chunk position), so `(ordinal, hash)` identifies a rendering.
 */
import type { ElementContent, Root as HastRoot } from 'hast';
import type {
  Definition,
  FootnoteDefinition,
  List,
  ListItem,
  Nodes as MdastNodes,
  Root as MdastRoot,
  RootContent as MdastRootContent,
  Table,
  TableRow,
} from 'mdast';
import remend from 'remend';
import { hashParts, hashString } from '../../lib/hash.ts';
import { footnoteRefId, type FootnoteEntry, type FootnoteSection } from './footnotes.ts';
import type { BlockGroup, GroupKind } from './group.ts';
import { cloneGuardState, createGuardState, guardLine, normalizeNewlines, restoreSentinels } from './guard.ts';
import { highlightSegments, segmentsToHast, splitSegmentsByLines, type Segment } from './highlight.ts';
import { fenceLanguage, type Pipeline } from './pipeline.ts';
import type { HastBlock } from './protocol.ts';

/** Complete lines per promoted chunk of an open fence. */
export const FENCE_CHUNK_LINES = 32;
/** Lists/tables at least this long (source chars) stream in chunks of at least this size. */
export const CONTAINER_CHUNK_CHARS = 4096;
/** Larger documents render as plain text blocks (bounded worker time for any input). */
export const MAX_DOCUMENT_CHARS = 262_144;
/**
 * One-shot renders feed the builder in segments of about this size, cut at line ends, with a progress ping
 * after each: one step costs a few tens of ms even for tables (the costliest common shape, ≈ 3 ms/KB here),
 * far inside the watchdog budget (250 ms + 1 ms/KB) on slower machines too.
 */
export const SEGMENT_CHARS = 8192;
/** Link reference definitions registered per document (later ones render as their text). */
export const MAX_LINK_DEFINITIONS = 512;
/** Footnote definitions registered per document (later ones render as their text). */
export const MAX_FOOTNOTE_DEFINITIONS = 256;
/** A builder working through many late-resolved blocks reports progress at least this often. */
const PROGRESS_INTERVAL_MS = 50;

const REMEND_OPTIONS = { katex: false, inlineKatex: false } as const;
/** Ends the definitions prefix: an HTML comment block closes every open container on its own line. */
const PREFIX_TERMINATOR = '<!---->\n';
const FENCE_OPENER = /^( {0,3})(`{3,}|~{3,})(.*)$/;
const FENCE_CLOSER = /^ {0,3}(`{3,}|~{3,})[ \t]*$/;
const LABEL_CANDIDATE = /\[((?:[^[\]\\]|\\.){1,999})\]/g;
const FIRST_LABEL = /\[((?:[^[\]\\]|\\.){1,999})\]/;

export interface BuiltBlock extends HastBlock {
  readonly nodeCount: number;
}

export interface UpdateOptions {
  /** The text is complete: everything is promoted and the footnote section is emitted. */
  readonly final: boolean;
  /** Render the unstable tail (streams); one-shot renders skip it. Default true. */
  readonly renderTail?: boolean;
}

export interface BuilderOptions {
  /** Liveness ping, called while one update works through many late-resolved blocks. */
  readonly progress?: () => void;
}

export interface UpdateResult {
  /** Blocks promoted or re-emitted by this update, in emission order. */
  readonly emitted: readonly BuiltBlock[];
  readonly tail: BuiltBlock | null;
  /**
   * With a tail: the footnote section so far, right after the tail (its ordinal is the tail's + 1, or the
   * next stable ordinal without a tail); null when no footnote is referenced yet or no tail is rendered.
   */
  readonly section: BuiltBlock | null;
}

/** Per-message id namespace (valid as an HTML id, independent of the key's characters). */
export const idPrefixFor = (key: string): string => `m${hashString(key)}-`;

// ── text helpers ─────────────────────────────────────────────────────────────────────────────────

const lineStartOf = (text: string, offset: number): number => text.lastIndexOf('\n', offset - 1) + 1;
const firstLineComplete = (text: string, offset: number): boolean => text.includes('\n', offset);

/**
 * Whether a node that starts at `kid.start` can no longer turn out to be something else. One complete
 * line decides most block starts; a GFM table needs its delimiter row too (until then its header line may
 * still be the last line of a paragraph, as "| - |" can become "| - | - |" and stop matching the header).
 */
function startIsCertain(kid: Located, text: string): boolean {
  const first = text.indexOf('\n', kid.start);
  if (first === -1) return false;
  return kid.node.type !== 'table' || text.includes('\n', first + 1);
}
const hasBlankLine = (text: string): boolean => /\n[ \t]*\n/.test(text);

/**
 * Block starts that parse the same whatever precedes them (they may interrupt any open construct): a
 * fence opener, an ATX heading, a thematic break, a block quote, a bullet item with content, an ordered
 * item numbered 1 with content.
 */
const CONTEXT_FREE_START =
  /^ {0,3}(?:`{3,}[^`\n]*$|~{3,}|#{1,6}(?:[ \t]|$)|([-*_])(?:[ \t]*\1){2,}[ \t]*$|>|[-*+][ \t]+\S|0*1[.)][ \t]+\S)/;

/**
 * Whether `next` would parse the same if the text started at `next` (the condition for cutting the
 * parsed region there). micromark evaluates a line that follows a still-open construct (a paragraph,
 * indented code, HTML, a table, a list…) in "interrupt" mode: "2) two" after indented code is a
 * paragraph there but a list on its own. A predecessor that ends with its own last line (a heading, a
 * thematic break, a fenced code block) or a blank line (except after indented code) resets that; otherwise
 * only a context-free start is safe (behaviour probed against micromark 4). Nodes that overlap (a setext
 * heading starts where the definitions before it start) are never cut apart. After a container (list,
 * block quote, footnote definition) an INDENTED next line is never a cut point, blank line or not: its
 * indentation is first matched against the container — "-\n\n\tTabbed\n    indented" is two code blocks
 * after the empty list item but one on its own.
 */
function contextFree(previous: Located, next: Located, text: string): boolean {
  if (previous.end > next.start) return false;
  const type = previous.node.type;
  const fenced = fenceParts(previous, text, true) !== undefined;
  if (type === 'heading' || type === 'thematicBreak' || fenced) return true;
  const lineEnd = text.indexOf('\n', next.start);
  const firstLine = text.slice(next.start, lineEnd === -1 ? text.length : lineEnd);
  const container = type === 'list' || type === 'blockquote' || type === 'footnoteDefinition';
  if (container && /^[ \t]/.test(firstLine)) return false;
  // Indented code looks past blank lines for more indented lines, so a blank line does not reset it.
  if (type !== 'code' && hasBlankLine(text.slice(previous.end, next.start))) return true;
  return CONTEXT_FREE_START.test(firstLine);
}

/** mdast identifier normalization (micromark-util-normalize-identifier, then lowercased like mdast). */
function normalizeLabel(label: string): string {
  return label
    .replace(/[\t\n\r ]+/g, ' ')
    .trim()
    .toLowerCase()
    .toUpperCase()
    .toLowerCase();
}

/** Every bracketed label in `source` that a definition could resolve later (over-approximation). */
function candidatesOf(source: string): ReadonlySet<string> {
  const out = new Set<string>();
  for (const match of source.matchAll(LABEL_CANDIDATE)) {
    const label = match[1] ?? '';
    out.add(normalizeLabel(label.startsWith('^') ? label.slice(1) : label));
  }
  return out;
}

interface Located {
  readonly node: MdastRootContent;
  /** Start of the node's first line in the parsed text. */
  readonly start: number;
  readonly end: number;
  /** Subtract from any position inside `node` to get an offset in the text (the definitions prefix). */
  readonly shift: number;
}

/** Offset in the parsed text of a position inside a located node. */
const at = (kid: Located, point: { readonly offset?: number | undefined } | undefined, fallback: number): number =>
  point?.offset === undefined ? fallback : point.offset - kid.shift;

/**
 * Top-level nodes of `text` parsed after a `prefixLength`-long prefix. Selected by END offset: a setext
 * heading that follows link definitions in one content block starts where the definitions start, so a
 * node may begin inside the prefix (re-parse context) and still belong to `text`.
 */
function locate(root: MdastRoot, prefixLength: number, text: string): Located[] {
  const out: Located[] = [];
  for (const node of root.children) {
    const end = node.position?.end.offset ?? 0;
    if (end <= prefixLength) continue;
    const start = Math.max(prefixLength, node.position?.start.offset ?? prefixLength);
    out.push({ node, start: lineStartOf(text, start - prefixLength), end: end - prefixLength, shift: prefixLength });
  }
  return out;
}

// ── fences ───────────────────────────────────────────────────────────────────────────────────────

interface FenceParts {
  readonly language: string | undefined;
  readonly openerComplete: boolean;
  /** The closing fence line exists AND is complete (or the document ended). */
  readonly closed: boolean;
  /** Complete content lines (indentation removed like CommonMark does). */
  readonly lines: readonly string[];
  /** The incomplete last content line, if any. */
  readonly partial: string | undefined;
}

function fenceParts(kid: Located, text: string, final: boolean): FenceParts | undefined {
  if (kid.node.type !== 'code') return undefined;
  const openerEnd = text.indexOf('\n', kid.start);
  const openerLine = text.slice(kid.start, openerEnd === -1 ? text.length : openerEnd);
  const opener = FENCE_OPENER.exec(openerLine);
  if (!opener) return undefined;
  const indent = opener[1]?.length ?? 0;
  const marker = opener[2] ?? '';
  const nodeText = text.slice(kid.start, kid.end);
  const body = nodeText.endsWith('\n') ? nodeText.slice(0, -1) : nodeText;
  const lastBreak = body.lastIndexOf('\n');
  const closer = lastBreak === -1 ? null : FENCE_CLOSER.exec(body.slice(lastBreak + 1));
  const closerLine =
    closer !== null && (closer[1] ?? '').startsWith(marker.charAt(0)) && (closer[1] ?? '').length >= marker.length;
  const closed = closerLine && (final || text.charAt(kid.end) === '\n');
  const contentStart = openerEnd === -1 ? kid.end : openerEnd + 1;
  const contentEnd = closerLine ? kid.start + lastBreak + 1 : kid.end;
  const content = contentStart < contentEnd ? text.slice(contentStart, contentEnd) : '';
  const raw = content.split('\n');
  let partial = raw.pop();
  if (partial === '') partial = undefined;
  if ((final || closerLine) && partial !== undefined) {
    raw.push(partial);
    partial = undefined;
  }
  // The guard also runs over fence content (see guard.ts): its sentinels go back to what they replaced.
  const strip = (line: string): string => {
    let cut = 0;
    while (cut < indent && line.charAt(cut) === ' ') cut++;
    return restoreSentinels(line.slice(cut));
  };
  return {
    language: fenceLanguage(kid.node.lang),
    openerComplete: openerEnd !== -1 || final,
    closed,
    lines: raw.map(strip),
    partial: partial === undefined ? undefined : strip(partial),
  };
}

const linesText = (lines: readonly string[]): string => lines.map((line) => `${line}\n`).join('');

// ── containers ───────────────────────────────────────────────────────────────────────────────────

/** Greedy chunk boundaries over item sizes: [start, end) item ranges; the last may be open-ended. */
function chunkRanges(sizes: readonly number[]): [number, number][] {
  const ranges: [number, number][] = [];
  let start = 0;
  let size = 0;
  sizes.forEach((itemSize, index) => {
    size += itemSize;
    if (size >= CONTAINER_CHUNK_CHARS) {
      ranges.push([start, index + 1]);
      start = index + 1;
      size = 0;
    }
  });
  if (start < sizes.length) ranges.push([start, sizes.length]);
  return ranges;
}

interface ContainerParts {
  readonly kind: 'list' | 'table';
  /** Item (list) or row (table, row 0 = header + delimiter) sizes in source chars. */
  readonly sizes: readonly number[];
  /** Leading items/rows that can no longer change. */
  readonly complete: number;
}

function containerParts(kid: Located, text: string, final: boolean): ContainerParts | undefined {
  const { node } = kid;
  if (node.type !== 'list' && node.type !== 'table') return undefined;
  const children: readonly (ListItem | TableRow)[] = node.children;
  const starts = children.map((child) => lineStartOf(text, at(kid, child.position?.start, kid.start)));
  const sizes = children.map(
    (_, index) => (starts[index + 1] ?? kid.end) - (index === 0 ? kid.start : (starts[index] ?? 0)),
  );
  let complete = children.length;
  if (!final) {
    if (node.type === 'list') {
      // Item i is final once item i+1 exists with a complete first line.
      const last = starts[starts.length - 1] ?? kid.start;
      complete = Math.max(0, firstLineComplete(text, last) ? children.length - 1 : children.length - 2);
    } else {
      complete = 0;
      while (complete < children.length && text.charAt(at(kid, children[complete]?.position?.end, -1)) === '\n') {
        complete++;
      }
    }
  }
  return { kind: node.type, sizes, complete };
}

// ── the builder ──────────────────────────────────────────────────────────────────────────────────

interface Ctx {
  readonly linkDefs: ReadonlyMap<string, Definition>;
  readonly footnoteDefs: ReadonlyMap<string, FootnoteDefinition>;
  readonly numbering: Map<string, number>;
}

/**
 * How to re-parse a stable block when a reference resolves late. `source` is what its hash covers;
 * `lineEnd` is the line ending that followed it in the document ('' at the end of the text), re-attached
 * for the re-parse because micromark reads a last line differently at the end of the input ("<x>" ending
 * a lazy list paragraph is an HTML block when nothing follows it).
 */
type Respec = { readonly source: string; readonly lineEnd: string; readonly context: string } & (
  | { readonly kind: 'node' }
  | { readonly kind: 'list'; readonly group: BlockGroup }
  | { readonly kind: 'table'; readonly group: BlockGroup }
);

/** The line ending right after `end` in `text`, if any. */
const lineEndAt = (text: string, end: number): string => (text.charAt(end) === '\n' ? '\n' : '');

interface StableEntry {
  block: BuiltBlock;
  /** How to re-render after a late resolution; null for blocks without references (code, plain, section). */
  readonly respec: Respec | null;
  /** Resolved footnote labels referenced, in order (with repeats): drives numbering and backrefs. */
  fnLabels: readonly string[];
  readonly candidates: ReadonlySet<string>;
}

interface OpenGroup {
  readonly kind: GroupKind;
  readonly first: number;
  /** Chunks emitted so far: the group index of the next one. */
  emitted: number;
  /**
   * Lists/tables are parsed through a WINDOW: once chunks are emitted, the builder's text is cut at the
   * first item/row of the next chunk, so every later parse covers only what is still open (otherwise each
   * update would re-parse the container from its start). `base` is the group index of the window's first
   * chunk; a table window carries the header and delimiter lines in front (`carried`), so its rows still
   * parse as a table. Items and rows parse the same on their own: each is a separate inline context, and
   * chunk boundaries are greedy from a boundary, so a window yields the same chunks as the whole container.
   */
  base: number;
  carried: string;
  /**
   * Fences are windowed the same way (content is literal until the closer, so lines parse the same after
   * the carried opener line), and keep every promoted line: the fence is highlighted as a whole on close.
   */
  readonly lines: string[];
  /** List numbering from the container's first item (a window may start anywhere in the list). */
  readonly ordered: boolean;
  readonly start: number;
}

/** Where to cut the builder's text so that it starts at the open group's window (see OpenGroup). */
interface WindowCut {
  readonly at: number;
  readonly carried: string;
}

interface Annotation {
  readonly fnLabels: string[];
  readonly links: Set<string>;
}

export class DocBuilder {
  readonly #pipeline: Pipeline;
  readonly #idPrefix: string;
  /** Guarded complete lines not yet promoted (for a windowed table: after the carried header lines). */
  #complete = '';
  /** Normalized incomplete last line (guarded on every read). */
  #partial = '';
  readonly #guard = createGuardState();
  /** Document characters no longer held (the carried table header is not counted twice). */
  #consumed = 0;
  /** Length of the table header lines carried at the start of `#complete` (see OpenGroup). */
  #carried = 0;
  #plain = false;
  readonly #stable: StableEntry[] = [];
  #open: OpenGroup | null = null;
  #window: WindowCut | null = null;
  readonly #linkDefs = new Map<string, Definition>();
  readonly #footnoteDefs = new Map<string, FootnoteDefinition>();
  /** Source of each footnote definition (hashed into the section) and the line ending that followed it. */
  readonly #footnoteSources = new Map<string, { readonly source: string; readonly lineEnd: string }>();
  /**
   * Registered labels as the parser sees them (guarded, normalized; footnotes without the `^`), for the
   * stub prefix (see the module comment). Keyed apart from the identifiers, which have sentinels restored.
   */
  readonly #linkLabels = new Set<string>();
  readonly #footnoteLabels = new Set<string>();
  /** Definitions past the per-document caps: promoted as their text. */
  readonly #capped = new WeakSet<MdastRootContent>();
  #numbering = new Map<string, number>();
  #emitted: BuiltBlock[] = [];
  readonly #progress: (() => void) | undefined;
  #lastProgress = 0;
  /** What the current update's tail referenced, in the tail's scratch numbering (for the section). */
  #tailSites: { readonly ctx: Ctx; readonly labels: readonly string[] } | null = null;

  constructor(pipeline: Pipeline, idPrefix: string, options: BuilderOptions = {}) {
    this.#pipeline = pipeline;
    this.#idPrefix = idPrefix;
    this.#progress = options.progress;
  }

  /**
   * Renders everything not promoted yet as plain text from now on (the engine's fallback when an update
   * throws, and for documents whose markdown render failed).
   */
  forcePlain(): void {
    this.#plain = true;
    this.#open = null;
    this.#complete = this.#complete.slice(this.#carried);
    this.#carried = 0;
  }

  /** Appends text whose newlines are already normalized to LF. */
  append(text: string): void {
    if (text === '') return;
    const lines = (this.#partial + text).split('\n');
    this.#partial = lines.pop() ?? '';
    for (const line of lines) this.#complete += `${guardLine(line, this.#guard)}\n`;
  }

  /** Every stable block, by ordinal (after a final update: the whole document). */
  blocks(): readonly BuiltBlock[] {
    return this.#stable.map((entry) => entry.block);
  }

  /** Characters the next update parses again (what is not promoted yet): one-shot renders size segments by it. */
  pendingChars(): number {
    return this.#complete.length + this.#partial.length;
  }

  update(options: UpdateOptions): UpdateResult {
    this.#emitted = [];
    this.#window = null;
    this.#tailSites = null;
    const { final } = options;
    const renderTail = options.renderTail !== false && !final;
    const held = this.#complete.length - this.#carried + this.#partial.length;
    if (!this.#plain && this.#consumed + held > MAX_DOCUMENT_CHARS) {
      this.#plain = true;
      this.#open = null;
      this.#complete = this.#complete.slice(this.#carried);
      this.#carried = 0;
    }
    if (this.#plain) return this.#updatePlain(final, renderTail);

    const text = this.#complete + guardLine(this.#partial, cloneGuardState(this.#guard));
    const prefix = this.#prefixFor(text);
    const kids = locate(this.#pipeline.parse(prefix + text), prefix.length, text);
    const closed = final ? kids.length : this.#closedCount(kids, text);

    // 1. Definitions first, so blocks promoted in this update already resolve against them.
    const resolved = new Set<string>();
    for (const kid of kids.slice(0, closed)) this.#register(kid, text, resolved);
    // 2. Earlier blocks that mention a newly known label.
    if (resolved.size > 0) this.#resolveLate(resolved);
    // 3. Promote.
    // A node's re-parse context: the text back to the last context-free boundary (usually none).
    let runStart = kids[0]?.start ?? 0;
    kids.slice(0, closed).forEach((kid, index) => {
      const previous = kids[index - 1];
      if (previous && contextFree(previous, kid, text)) runStart = kid.start;
      const context = text.slice(runStart, Math.max(runStart, kid.start));
      this.#promote(kid, text, index === 0 ? this.#open : null, context);
    });
    if (closed > 0 || final) this.#open = null;

    if (final) {
      this.#consumed += text.length - this.#carried;
      this.#complete = '';
      this.#partial = '';
      this.#carried = 0;
      this.#emitSection();
      return { emitted: this.#emitted, tail: null, section: null };
    }
    // Everything before the first unpromoted node is consumed (complete lines only: a promoted node is
    // always followed by a complete line, and with no node left the partial line is blank).
    const next = kids[closed];
    const cut = next ? next.start : this.#complete.length;
    let tail: BuiltBlock | null = null;
    if (next && this.#chunkKind(next, text) !== null) {
      tail = this.#growGroup(next, text, renderTail);
    } else if (renderTail) {
      tail = this.#renderTailNodes(next ? text.slice(next.start) : '');
    }
    const section = renderTail ? this.#tailSection(tail) : null;
    const window = this.#takeWindow();
    const open = this.#open;
    if (window && open && window.at >= cut && window.at <= this.#complete.length) {
      // The open list/table keeps only its window (see OpenGroup).
      this.#consumed += window.at - this.#carried;
      this.#complete = window.carried + this.#complete.slice(window.at);
      this.#carried = window.carried.length;
      open.base = open.emitted;
      open.carried = window.carried;
    } else if (cut > 0) {
      // A cut is 0 or past the carried header (which belongs to the container that starts the text).
      this.#consumed += cut - this.#carried;
      this.#complete = this.#complete.slice(cut);
      this.#carried = 0;
    }
    return { emitted: this.#emitted, tail, section };
  }

  /** The window cut `#growGroup` computed in this update, if any (read once). */
  #takeWindow(): WindowCut | null {
    const window = this.#window;
    this.#window = null;
    return window;
  }

  // ── promotion ──────────────────────────────────────────────────────────────────────────────────

  #closedCount(kids: readonly Located[], text: string): number {
    const count = kids.length;
    const last = kids[count - 1];
    if (!last) return 0;
    if (fenceParts(last, text, false)?.closed === true) return count;
    let closed = Math.max(0, startIsCertain(last, text) ? count - 1 : count - 2);
    // The parsed region may only be cut where the next node does not depend on what precedes it.
    while (closed > 0) {
      const previous = kids[closed - 1];
      const following = kids[closed];
      if (!previous || !following || contextFree(previous, following, text)) break;
      closed--;
    }
    return closed;
  }

  /**
   * The stub definitions prefix for parsing `text`: one `[label]: x` per registered label that `text`
   * mentions (a link label as written, and a footnote label when it starts with `^`). Its cost is the
   * size of `text`, not of every definition so far.
   */
  #prefixFor(text: string): string {
    if (this.#linkLabels.size === 0 && this.#footnoteLabels.size === 0) return '';
    const stubs = new Set<string>();
    for (const match of text.matchAll(LABEL_CANDIDATE)) {
      const raw = match[1] ?? '';
      const label = normalizeLabel(raw);
      if (this.#linkLabels.has(label)) stubs.add(`[${label}]: x`);
      if (raw.startsWith('^')) {
        const note = normalizeLabel(raw.slice(1));
        if (this.#footnoteLabels.has(note)) stubs.add(`[^${note}]: x`);
      }
    }
    return stubs.size === 0 ? '' : `${[...stubs].join('\n\n')}\n\n${PREFIX_TERMINATOR}`;
  }

  #register(kid: Located, text: string, resolved: Set<string>): void {
    const { node } = kid;
    const source = text.slice(kid.start, kid.end);
    // The label as the parser saw it (a definition starts with it).
    const raw = FIRST_LABEL.exec(source)?.[1] ?? '';
    if (node.type === 'definition') {
      if (this.#linkDefs.has(node.identifier)) return;
      if (this.#linkDefs.size >= MAX_LINK_DEFINITIONS) {
        this.#capped.add(node);
        return;
      }
      this.#linkDefs.set(node.identifier, node);
      this.#linkLabels.add(normalizeLabel(raw));
    } else if (node.type === 'footnoteDefinition') {
      if (this.#footnoteDefs.has(node.identifier)) return;
      if (this.#footnoteDefs.size >= MAX_FOOTNOTE_DEFINITIONS) {
        this.#capped.add(node);
        return;
      }
      this.#footnoteDefs.set(node.identifier, node);
      this.#footnoteSources.set(node.identifier, { source, lineEnd: lineEndAt(text, kid.end) });
      this.#footnoteLabels.add(normalizeLabel(raw.slice(1)));
    } else {
      return;
    }
    resolved.add(node.identifier);
  }

  /** Calls the progress hook if it has not been called for a while (cheap enough to call per block). */
  #tick(): void {
    if (!this.#progress) return;
    const now = performance.now();
    if (now - this.#lastProgress < PROGRESS_INTERVAL_MS) return;
    this.#lastProgress = now;
    this.#progress();
  }

  #chunkKind(kid: Located, text: string): GroupKind | null {
    const fence = fenceParts(kid, text, false);
    if (fence) return fence.openerComplete ? 'code' : null;
    if (kid.node.type === 'list' || kid.node.type === 'table') {
      if (this.#open?.kind === kid.node.type || kid.end - kid.start >= CONTAINER_CHUNK_CHARS) return kid.node.type;
    }
    return null;
  }

  #promote(kid: Located, text: string, open: OpenGroup | null, context: string): void {
    const { node } = kid;
    if (node.type === 'definition' || node.type === 'footnoteDefinition') {
      // A definition past the cap is shown as what it is: text.
      if (this.#capped.has(node))
        this.#push(this.#plainBlock(this.#stable.length, text.slice(kid.start, kid.end)), this.#stable.length);
      return;
    }
    const fence = fenceParts(kid, text, true);
    if (fence) {
      this.#emitFence(fence, open?.kind === 'code' ? open : null);
      return;
    }
    if (
      (node.type === 'list' || node.type === 'table') &&
      (open?.kind === node.type || kid.end - kid.start >= CONTAINER_CHUNK_CHARS)
    ) {
      const parts = containerParts(kid, text, true);
      if (parts) {
        this.#emitContainer(kid, text, parts, open?.kind === node.type ? open : null, true, context);
        return;
      }
    }
    const source = text.slice(kid.start, kid.end);
    const ordinal = this.#stable.length;
    const annotation = this.#annotate([node], ordinal, this.#ctx());
    this.#push(
      {
        block: this.#renderBlock([node], ordinal, ['node', source], annotation, this.#ctx()),
        respec: { kind: 'node', source, lineEnd: lineEndAt(text, kid.end), context },
        fnLabels: annotation.fnLabels,
        candidates: candidatesOf(source),
      },
      ordinal,
    );
  }

  /** Emits (or re-emits, highlighted) every chunk of a fence whose content is complete. */
  #emitFence(fence: FenceParts, open: OpenGroup | null): void {
    const first = open ? open.first : this.#stable.length;
    // A windowed fence: the lines before the window were promoted (and cut) earlier.
    const lines = open ? [...open.lines.slice(0, open.base * FENCE_CHUNK_LINES), ...fence.lines] : fence.lines;
    const segments = splitSegmentsByLines(highlightSegments(linesText(lines), fence.language), FENCE_CHUNK_LINES);
    segments.forEach((chunk, index) => {
      const block = this.#codeChunk(first + index, this.#group('code', first, index, fence), chunk, true);
      this.#push({ block, respec: null, fnLabels: [], candidates: new Set() }, first + index);
    });
  }

  #codeChunk(ordinal: number, group: BlockGroup, segments: readonly Segment[], highlighted: boolean): BuiltBlock {
    const text = segments.map((segment) => segment.text).join('');
    const children = segmentsToHast(segments);
    const hast: HastRoot = { type: 'root', children, data: { markdownGroup: group } };
    let nodeCount = 1 + children.length;
    for (const child of children) if (child.type === 'element') nodeCount += child.children.length;
    return {
      ordinal,
      hash: hashParts(['code', group.language ?? '', String(group.index), highlighted ? 'h' : 'p', text]),
      hast,
      codeTexts: [text],
      nodeCount,
    };
  }

  #group(kind: GroupKind, first: number, index: number, extra: { readonly language?: string | undefined }): BlockGroup {
    const group: BlockGroup = { kind, id: first, index };
    return extra.language === undefined ? group : { ...group, language: extra.language };
  }

  /**
   * Chunk ranges of the parsed part of a container (its window, see OpenGroup): item/row index ranges in
   * `parts`, for the group's chunks from `open.base` on. A carried table header is not part of any chunk.
   */
  #ranges(parts: ContainerParts, open: OpenGroup | null): [number, number][] {
    if (parts.kind !== 'table' || !open || open.carried === '') return chunkRanges(parts.sizes);
    return chunkRanges(parts.sizes.slice(1)).map(([start, end]) => [start + 1, end + 1]);
  }

  /** Emits the container's chunks [open.emitted, …): all of them when `closed`, else only complete ones. */
  #emitContainer(
    kid: Located,
    text: string,
    parts: ContainerParts,
    open: OpenGroup | null,
    closed: boolean,
    context = '',
  ): number {
    const first = open ? open.first : this.#stable.length;
    const base = open ? open.base : 0;
    const ranges = this.#ranges(parts, open);
    let emitted = open ? open.emitted : 0;
    while (emitted - base < ranges.length) {
      const local = emitted - base;
      const range = ranges[local];
      if (!range || (!closed && range[1] > parts.complete) || (!closed && local === ranges.length - 1)) break;
      this.#emitContainerChunk(kid, text, parts.kind, first, emitted, range, emitted === 0 ? context : '', open);
      emitted++;
    }
    return emitted;
  }

  #emitContainerChunk(
    kid: Located,
    text: string,
    kind: 'list' | 'table',
    first: number,
    index: number,
    range: readonly [number, number],
    context: string,
    open: OpenGroup | null,
  ): void {
    const source = this.#containerSource(kid, text, kind, range);
    const children = (kid.node as List | Table).children;
    // A chunk that is not the last ends at the next item's line start, its line ending included.
    const lineEnd = range[1] < children.length ? '' : lineEndAt(text, kid.end);
    const ordinal = first + index;
    const group = this.#containerGroup(kid.node, kind, first, index, range, open);
    const ctx = this.#ctx();
    const nodes = this.#containerNodes(kid, kind, range, text);
    const annotation = this.#annotate(nodes, ordinal, ctx);
    this.#push(
      {
        block: this.#renderContainerChunk(nodes, ordinal, group, source, annotation, ctx),
        respec: { kind, source, lineEnd, context, group },
        fnLabels: annotation.fnLabels,
        candidates: candidatesOf(source),
      },
      ordinal,
    );
  }

  /** Re-parseable source of a container chunk (tables carry their header + delimiter lines). */
  #containerSource(kid: Located, text: string, kind: 'list' | 'table', range: readonly [number, number]): string {
    const children = (kid.node as List | Table).children as readonly (ListItem | TableRow)[];
    const startOf = (index: number): number =>
      index === 0 ? kid.start : lineStartOf(text, at(kid, children[index]?.position?.start, kid.end));
    const end = range[1] < children.length ? startOf(range[1]) : kid.end;
    const body = text.slice(startOf(range[0]), end);
    if (kind === 'list' || range[0] === 0) return body;
    return text.slice(kid.start, startOf(1)) + body;
  }

  #containerGroup(
    node: MdastRootContent,
    kind: 'list' | 'table',
    first: number,
    index: number,
    range: readonly [number, number],
    open: OpenGroup | null,
  ): BlockGroup {
    if (kind === 'table' || node.type !== 'list') return { kind, id: first, index };
    const items = node.children.slice(range[0], range[1]);
    return {
      kind,
      id: first,
      index,
      // A window starts mid-list: the numbering comes from the list's first item.
      ordered: open ? open.ordered : node.ordered === true,
      start: open ? open.start : (node.start ?? 1),
      taskList: items.some((item) => typeof item.checked === 'boolean'),
    };
  }

  /** The mdast to render for a chunk: a sub-list (own looseness) or a sub-table (header + rows). */
  #containerNodes(
    kid: Located,
    kind: 'list' | 'table',
    range: readonly [number, number],
    text: string,
  ): MdastRootContent[] {
    const { node } = kid;
    if (kind === 'list' && node.type === 'list') {
      const items = node.children.slice(range[0], range[1]);
      const spread =
        items.some((item) => item.spread === true) ||
        items.some((item, index) => {
          const nextItem = items[index + 1];
          if (!nextItem) return false;
          return hasBlankLine(text.slice(at(kid, item.position?.end, 0), at(kid, nextItem.position?.start, 0)));
        });
      const list: List = {
        type: 'list',
        ordered: node.ordered ?? false,
        start: node.start ?? null,
        spread,
        children: items,
      };
      return [list];
    }
    if (node.type === 'table') {
      const header = node.children[0];
      const rows = node.children.slice(Math.max(1, range[0]), range[1]);
      const table: Table = { type: 'table', align: node.align ?? null, children: header ? [header, ...rows] : rows };
      return [table];
    }
    return [];
  }

  #renderContainerChunk(
    nodes: MdastRootContent[],
    ordinal: number,
    group: BlockGroup,
    source: string,
    annotation: Annotation,
    ctx: Ctx,
  ): BuiltBlock {
    const rendered = this.#renderBlock(nodes, ordinal, [group.kind, source, String(group.index)], annotation, ctx);
    const container = rendered.hast.children[0];
    let children: HastRoot['children'] = [];
    if (container?.type === 'element') {
      children =
        group.kind === 'table' && group.index > 0
          ? container.children.filter((child) => child.type === 'element' && child.tagName === 'tbody')
          : container.children;
    }
    return {
      ...rendered,
      hast: { type: 'root', children, data: { markdownGroup: group } },
      nodeCount: Math.max(1, rendered.nodeCount - 1),
    };
  }

  /** The trailing chunkable node (open fence / long list or table): promote complete chunks, return the rest. */
  #growGroup(kid: Located, text: string, renderTail: boolean): BuiltBlock | null {
    const kind = this.#chunkKind(kid, text);
    if (kind === null) return null;
    if (this.#open?.kind !== kind) {
      const list = kid.node.type === 'list' ? kid.node : null;
      this.#open = {
        kind,
        first: this.#stable.length,
        emitted: 0,
        base: 0,
        carried: '',
        lines: [],
        ordered: list?.ordered === true,
        start: list?.start ?? 1,
      };
    }
    const open = this.#open;
    if (kind === 'code') {
      const fence = fenceParts(kid, text, false);
      if (!fence) return null;
      // `fence.lines` are the window's: they start at the window's first chunk (`open.base`).
      const local = (index: number): number => (index - open.base) * FENCE_CHUNK_LINES;
      const full = open.base + Math.floor(fence.lines.length / FENCE_CHUNK_LINES);
      for (let index = open.emitted; index < full; index++) {
        const lines = fence.lines.slice(local(index), local(index + 1));
        open.lines.push(...lines);
        const block = this.#codeChunk(
          open.first + index,
          this.#group('code', open.first, index, fence),
          [{ text: linesText(lines), scope: undefined }],
          false,
        );
        this.#push({ block, respec: null, fnLabels: [], candidates: new Set() }, open.first + index);
      }
      open.emitted = Math.max(open.emitted, full);
      if (open.emitted > open.base) {
        // Chunks were promoted: the next parse starts at the first line still open, after the opener.
        const openerEnd = text.indexOf('\n', kid.start) + 1;
        let at = openerEnd;
        for (let line = 0; line < local(open.emitted); line++) at = text.indexOf('\n', at) + 1;
        this.#window = { at, carried: text.slice(kid.start, openerEnd) };
      }
      if (!renderTail) return null;
      const rest = linesText(fence.lines.slice(local(open.emitted))) + (fence.partial ?? '');
      const tail = this.#codeChunk(
        open.first + open.emitted,
        this.#group('code', open.first, open.emitted, fence),
        rest === '' ? [] : [{ text: rest, scope: undefined }],
        false,
      );
      return { ...tail, hash: hashParts(['code-tail', tail.hash]) };
    }
    const parts = containerParts(kid, text, false);
    if (!parts) return null;
    open.emitted = this.#emitContainer(kid, text, parts, open, false);
    const ranges = this.#ranges(parts, open);
    const from = ranges[open.emitted - open.base]?.[0];
    if (from === undefined) return null;
    if (open.emitted > open.base) {
      // Chunks were promoted: the next parse starts at the first item/row still open.
      const children = (kid.node as List | Table).children as readonly (ListItem | TableRow)[];
      const startOf = (index: number): number =>
        index === 0 ? kid.start : lineStartOf(text, at(kid, children[index]?.position?.start, kid.end));
      this.#window = {
        at: startOf(from),
        carried: parts.kind === 'table' ? text.slice(kid.start, startOf(1)) : '',
      };
    }
    if (!renderTail) return null;
    const range: [number, number] = [from, parts.sizes.length];
    const ordinal = open.first + open.emitted;
    const group = this.#containerGroup(kid.node, parts.kind, open.first, open.emitted, range, open);
    const ctx = this.#scratchCtx();
    const nodes = this.#containerNodes(kid, parts.kind, range, text);
    const annotation = this.#annotate(nodes, ordinal, ctx);
    this.#tailSites = { ctx, labels: annotation.fnLabels };
    const source = this.#containerSource(kid, text, parts.kind, range);
    const block = this.#renderContainerChunk(nodes, ordinal, group, source, annotation, ctx);
    return { ...block, hash: hashParts(['container-tail', block.hash]) };
  }

  #push(entry: StableEntry, ordinal: number): void {
    const existing = this.#stable[ordinal];
    if (existing) {
      if (existing.block.hash === entry.block.hash) return;
      this.#stable[ordinal] = entry;
    } else {
      if (ordinal !== this.#stable.length) throw new Error(`markdown: ordinal ${String(ordinal)} skips ahead`);
      this.#stable.push(entry);
    }
    this.#emitted.push(entry.block);
  }

  // ── rendering ──────────────────────────────────────────────────────────────────────────────────

  #ctx(): Ctx {
    return { linkDefs: this.#linkDefs, footnoteDefs: this.#footnoteDefs, numbering: this.#numbering };
  }

  /** Stable definitions plus a numbering copy the tail may extend without touching stable state. */
  #scratchCtx(extraLinks: readonly Definition[] = [], extraNotes: readonly FootnoteDefinition[] = []): Ctx {
    const linkDefs = new Map(this.#linkDefs);
    for (const def of extraLinks) if (!linkDefs.has(def.identifier)) linkDefs.set(def.identifier, def);
    const footnoteDefs = new Map(this.#footnoteDefs);
    for (const def of extraNotes) if (!footnoteDefs.has(def.identifier)) footnoteDefs.set(def.identifier, def);
    return { linkDefs, footnoteDefs, numbering: new Map(this.#numbering) };
  }

  /**
   * Walks the nodes' references in document order: numbers resolved footnote calls (assigning the next
   * number to a new label) and annotates them; records which link definitions they use.
   */
  #annotate(nodes: readonly MdastNodes[], ordinal: number, ctx: Ctx): Annotation {
    const annotation: Annotation = { fnLabels: [], links: new Set() };
    const stack: MdastNodes[] = [...nodes].reverse();
    while (stack.length > 0) {
      const node = stack.pop();
      if (!node) break;
      if (node.type === 'footnoteReference') {
        if (ctx.footnoteDefs.has(node.identifier)) {
          let number = ctx.numbering.get(node.identifier);
          if (number === undefined) {
            number = ctx.numbering.size + 1;
            ctx.numbering.set(node.identifier, number);
          }
          annotation.fnLabels.push(node.identifier);
          node.data = {
            ...node.data,
            footnoteCall: { number, refId: footnoteRefId(ordinal, annotation.fnLabels.length) },
          };
        } else if (node.data?.footnoteCall) {
          const { footnoteCall: _drop, ...rest } = node.data;
          node.data = rest;
        }
      } else if (
        (node.type === 'linkReference' || node.type === 'imageReference') &&
        ctx.linkDefs.has(node.identifier)
      ) {
        annotation.links.add(node.identifier);
      }
      if ('children' in node) {
        for (let i = node.children.length - 1; i >= 0; i--) {
          const child = node.children[i];
          if (child) stack.push(child);
        }
      }
    }
    return annotation;
  }

  #signature(annotation: Annotation, ordinal: number, ctx: Ctx): string {
    if (annotation.fnLabels.length === 0 && annotation.links.size === 0) return '';
    return JSON.stringify([
      annotation.fnLabels.map((label) => ctx.numbering.get(label) ?? 0),
      [...annotation.links].map((id) => {
        const def = ctx.linkDefs.get(id);
        return [id, def?.url ?? '', def?.title ?? null];
      }),
      annotation.fnLabels.length > 0 ? ordinal : null,
    ]);
  }

  #renderBlock(
    nodes: readonly MdastRootContent[],
    ordinal: number,
    hashKey: readonly string[],
    annotation: Annotation,
    ctx: Ctx,
    extra: readonly MdastRootContent[] = [],
  ): BuiltBlock {
    // Only the definitions this block references (all of them would make every render cost their total).
    const definitions: Definition[] = [];
    for (const id of annotation.links) {
      const definition = ctx.linkDefs.get(id);
      if (definition) definitions.push(definition);
    }
    const root: MdastRoot = { type: 'root', children: [...nodes, ...definitions, ...extra] };
    const output = this.#pipeline.render(root, this.#idPrefix);
    return {
      ordinal,
      hash: hashParts([...hashKey, this.#signature(annotation, ordinal, ctx)]),
      hast: output.hast,
      codeTexts: output.codeTexts,
      nodeCount: output.nodeCount,
    };
  }

  /** The streaming tail: remended, parsed against stable definitions (the section follows on its own). */
  #renderTailNodes(source: string): BuiltBlock | null {
    const ordinal = this.#stable.length;
    const remended = remend(source, REMEND_OPTIONS);
    let nodes: MdastRootContent[] = [];
    if (remended.trim() !== '') {
      const prefix = this.#prefixFor(remended);
      nodes = locate(this.#pipeline.parse(prefix + remended), prefix.length, remended).map((kid) => kid.node);
    }
    const ctx = this.#scratchCtx(
      nodes.filter((node): node is Definition => node.type === 'definition'),
      nodes.filter((node): node is FootnoteDefinition => node.type === 'footnoteDefinition'),
    );
    const annotation = this.#annotate(nodes, ordinal, ctx);
    this.#tailSites = { ctx, labels: annotation.fnLabels };
    if (nodes.length === 0) return null;
    const single = nodes.length === 1 && remended === source;
    const hashKey = single ? ['node', source.trimEnd()] : ['tail', remended];
    return this.#renderBlock(nodes, ordinal, hashKey, annotation, ctx);
  }

  /** The streaming section: stable references plus the tail's, numbered like the tail (see UpdateResult). */
  #tailSection(tail: BuiltBlock | null): BuiltBlock | null {
    const sites = this.#tailSites;
    const ctx = sites?.ctx ?? this.#scratchCtx();
    const ordinal = tail ? tail.ordinal + 1 : this.#stable.length;
    return this.#sectionBlock(
      ctx,
      ordinal,
      tail && sites ? { ordinal: tail.ordinal, labels: sites.labels } : undefined,
    );
  }

  // ── footnote section ───────────────────────────────────────────────────────────────────────────

  #sectionNode(
    ctx: Ctx,
    extraSites?: { readonly ordinal: number; readonly labels: readonly string[] },
  ): FootnoteSection | null {
    const sites = new Map<string, string[]>();
    const addSites = (ordinal: number, labels: readonly string[]): void => {
      labels.forEach((label, index) => {
        let list = sites.get(label);
        if (!list) {
          list = [];
          sites.set(label, list);
        }
        list.push(footnoteRefId(ordinal, index + 1));
      });
    };
    for (const entry of this.#stable) addSites(entry.block.ordinal, entry.fnLabels);
    if (extraSites) addSites(extraSites.ordinal, extraSites.labels);
    const entries: FootnoteEntry[] = [];
    for (const [label, number] of [...ctx.numbering].sort((a, b) => a[1] - b[1])) {
      const definition = ctx.footnoteDefs.get(label);
      if (definition) entries.push({ number, definition, refIds: sites.get(label) ?? [] });
    }
    return entries.length === 0 ? null : { type: 'footnoteSection', entries };
  }

  #sectionKey(section: FootnoteSection): string {
    return JSON.stringify(
      section.entries.map((entry) => [
        entry.number,
        this.#footnoteSources.get(entry.definition.identifier)?.source ??
          JSON.stringify(entry.definition.position ?? null),
        entry.refIds,
      ]),
    );
  }

  /** The section block at `ordinal` (with `extraSites`: the streaming tail's calls), or null when empty. */
  #sectionBlock(
    ctx: Ctx,
    ordinal: number,
    extraSites?: { readonly ordinal: number; readonly labels: readonly string[] },
  ): BuiltBlock | null {
    const section = this.#sectionNode(ctx, extraSites);
    if (!section) return null;
    // Footnote calls inside definitions resolve against the numbering so far (no new numbers, no
    // backrefs); the annotation also lists the link definitions the definitions use.
    const annotation = this.#annotate(
      section.entries.map((entry) => entry.definition),
      ordinal,
      { ...ctx, numbering: new Map(ctx.numbering) },
    );
    return this.#renderBlock([], ordinal, ['footnotes', this.#sectionKey(section)], annotation, ctx, [section]);
  }

  #emitSection(): void {
    const ordinal = this.#stable.length;
    const block = this.#sectionBlock(this.#ctx(), ordinal);
    if (block) this.#push({ block, respec: null, fnLabels: [], candidates: new Set() }, ordinal);
  }

  // ── late resolution ────────────────────────────────────────────────────────────────────────────

  #reparse(respec: Respec): MdastRootContent[] {
    const { context } = respec;
    const source = respec.source + respec.lineEnd;
    const prefix = this.#prefixFor(context + source);
    const kids = locate(this.#pipeline.parse(prefix + context + source), prefix.length + context.length, source);
    if (respec.kind === 'node') return kids.map((kid) => kid.node);
    const kid = kids.find((candidate) => candidate.node.type === respec.kind);
    if (!kid) return [];
    const count = (kid.node as List | Table).children.length;
    const range: [number, number] = respec.kind === 'table' && respec.group.index > 0 ? [1, count] : [0, count];
    return this.#containerNodes(kid, respec.kind, range, source);
  }

  #rerender(entry: StableEntry, nodes: MdastRootContent[], annotation: Annotation): BuiltBlock {
    const { respec } = entry;
    const { ordinal } = entry.block;
    if (!respec || respec.kind === 'node') {
      return this.#renderBlock(nodes, ordinal, ['node', respec?.source ?? ''], annotation, this.#ctx());
    }
    return this.#renderContainerChunk(nodes, ordinal, respec.group, respec.source, annotation, this.#ctx());
  }

  #resolveLate(resolved: ReadonlySet<string>): void {
    // Footnote definitions are content too (rendered in the section): refresh those that mention a label.
    for (const [identifier, { source, lineEnd }] of this.#footnoteSources) {
      // Definitions registered by this update were parsed together with every label it resolves.
      if (resolved.has(identifier) || ![...candidatesOf(source)].some((label) => resolved.has(label))) continue;
      this.#tick();
      const prefix = this.#prefixFor(source + lineEnd);
      const fresh = locate(this.#pipeline.parse(prefix + source + lineEnd), prefix.length, source + lineEnd).find(
        (kid) => kid.node.type === 'footnoteDefinition',
      )?.node;
      if (fresh?.type === 'footnoteDefinition') this.#footnoteDefs.set(identifier, fresh);
    }
    const reparsed = new Map<number, MdastRootContent[]>();
    this.#stable.forEach((entry, index) => {
      if (!entry.respec || ![...entry.candidates].some((label) => resolved.has(label))) return;
      this.#tick();
      const nodes = this.#reparse(entry.respec);
      reparsed.set(index, nodes);
      // Labels only (numbers are recomputed below for the whole document).
      entry.fnLabels = this.#annotate(nodes, entry.block.ordinal, { ...this.#ctx(), numbering: new Map() }).fnLabels;
    });
    const numbering = new Map<string, number>();
    for (const entry of this.#stable) {
      for (const label of entry.fnLabels) if (!numbering.has(label)) numbering.set(label, numbering.size + 1);
    }
    const renumbered = new Set<string>();
    for (const [label, number] of numbering) if (this.#numbering.get(label) !== number) renumbered.add(label);
    this.#numbering = numbering;
    this.#stable.forEach((entry, index) => {
      if (!entry.respec) return;
      const affected = reparsed.has(index) || entry.fnLabels.some((label) => renumbered.has(label));
      if (!affected) return;
      this.#tick();
      const nodes = reparsed.get(index) ?? this.#reparse(entry.respec);
      const annotation = this.#annotate(nodes, entry.block.ordinal, this.#ctx());
      const block = this.#rerender(entry, nodes, annotation);
      if (block.hash === entry.block.hash) return;
      entry.block = block;
      entry.fnLabels = annotation.fnLabels;
      this.#emitted.push(block);
    });
  }

  // ── plain fallback (oversized documents) ───────────────────────────────────────────────────────

  #updatePlain(final: boolean, renderTail: boolean): UpdateResult {
    const text = final ? this.#complete + this.#partial : this.#complete;
    let start = 0;
    while (start < text.length) {
      let end = text.indexOf('\n', start + CONTAINER_CHUNK_CHARS);
      if (end === -1) {
        if (!final) break;
        end = text.length;
      } else {
        end += 1;
      }
      this.#push(this.#plainBlock(this.#stable.length, text.slice(start, end)), this.#stable.length);
      start = end;
    }
    this.#consumed += start;
    if (final) {
      this.#complete = '';
      this.#partial = '';
      return { emitted: this.#emitted, tail: null, section: null };
    }
    this.#complete = this.#complete.slice(start);
    const rest = this.#complete + this.#partial;
    const tail = renderTail && rest !== '' ? this.#plainBlock(this.#stable.length, rest).block : null;
    return { emitted: this.#emitted, tail, section: null };
  }

  #plainBlock(ordinal: number, text: string): StableEntry {
    const lines = restoreSentinels(text).replace(/\n$/, '').split('\n');
    const children: ElementContent[] = [];
    lines.forEach((line, index) => {
      if (index > 0) children.push({ type: 'element', tagName: 'br', properties: {}, children: [] });
      if (line !== '') children.push({ type: 'text', value: line });
    });
    const hast: HastRoot = { type: 'root', children: [{ type: 'element', tagName: 'p', properties: {}, children }] };
    return {
      block: { ordinal, hash: hashParts(['plain', text]), hast, codeTexts: [], nodeCount: 2 + children.length },
      respec: null,
      fnLabels: [],
      candidates: new Set(),
    };
  }
}

// ── whole documents ──────────────────────────────────────────────────────────────────────────────

export interface RenderedDocument {
  readonly blocks: readonly BuiltBlock[];
  readonly nodeCount: number;
}

function finish(builder: DocBuilder): RenderedDocument {
  builder.update({ final: true });
  const blocks = builder.blocks();
  return { blocks, nodeCount: blocks.reduce((sum, block) => sum + block.nodeCount, 0) };
}

/** Renders a complete document in one step (tests use it as the oracle for the incremental paths). */
export function renderDocumentSync(pipeline: Pipeline, content: string, idPrefix: string): RenderedDocument {
  const builder = new DocBuilder(pipeline, idPrefix);
  builder.append(normalizeNewlines(content));
  return finish(builder);
}

/** A document as plain text blocks (the fallback when its markdown render failed). */
export function renderPlainDocument(pipeline: Pipeline, content: string, idPrefix: string): RenderedDocument {
  const builder = new DocBuilder(pipeline, idPrefix);
  builder.forcePlain();
  builder.append(normalizeNewlines(content));
  return finish(builder);
}

/**
 * Renders a complete document in segments, awaiting `between()` after each (the worker yields and pings
 * the RPC watchdog there, so a long message never looks like a wedged worker). A segment is about
 * SEGMENT_CHARS, or as much as the builder still holds unpromoted when that is more: a node that cannot be
 * windowed is re-parsed by every update, so growing the segments with it keeps the total work linear.
 */
export async function renderDocument(
  pipeline: Pipeline,
  content: string,
  idPrefix: string,
  between: () => Promise<void> | void,
  options: BuilderOptions = {},
): Promise<RenderedDocument> {
  const builder = new DocBuilder(pipeline, idPrefix, options);
  const text = normalizeNewlines(content);
  let start = 0;
  while (text.length - start > SEGMENT_CHARS) {
    const lineEnd = text.indexOf('\n', start + Math.max(SEGMENT_CHARS, builder.pendingChars()));
    if (lineEnd === -1) break;
    builder.append(text.slice(start, lineEnd + 1));
    builder.update({ final: false, renderTail: false });
    start = lineEnd + 1;
    await between();
  }
  builder.append(text.slice(start));
  return finish(builder);
}
