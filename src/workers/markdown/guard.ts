/**
 * Parser input hygiene: newline normalization and a guard against pathological inline syntax.
 *
 * micromark is linear for ordinary prose but super-linear for a few shapes inside ONE inline context (a
 * paragraph, a heading, a table cell), measured on this stack:
 *  - closers with no opener (`a* `, `a] `, `a~~ `, `a](b `) each scan back through the whole context;
 *  - every matched pair splices the context's event list, so a context with thousands of pairs is slow;
 *  - deeply nested `[` / `![` are far worse (3,000 nested openers ≈ 8.5 s);
 *  - one `[` left open makes every later word start walk back to it (GFM's e-mail autolink check):
 *    `[` followed by 70 KB of plain words ≈ 1–5 s;
 *  - a 5,000-column table row ≈ 1 s.
 * Model output is untrusted, so before parsing every line passes through `guardLine`, which NEUTRALIZES:
 *  - every `[` without a `]` later on the same line (within MAX_LABEL_SPAN), so no label start is ever
 *    left open past its line; `[` nested deeper than MAX_BRACKET_DEPTH; more than MAX_NESTED_OPENERS
 *    `[` opened inside another one, and more than MAX_STRAY_CLOSERS `]` closing nothing — per context;
 *  - `*` / `_` / `~~` runs longer than MAX_DELIMITER_RUN, and more than MAX_STRAY_RUNS closing runs the
 *    guard cannot pair with an earlier opener — per context;
 *  - more than MAX_PIPES_PER_LINE `|` on one line (table columns);
 *  - beyond loose totals (MAX_BRACKETS_PER_CONTEXT, MAX_RUNS_PER_CONTEXT) that bound the matched pairs one
 *    context may hold and anything the finer counts cannot see;
 *  - the container marker (`>`, a bullet, an ordered item's `.`/`)`, a footnote definition's `[`) that
 *    would open the (MAX_CONTAINERS_PER_LINE + 1)th container on one line, or a container at or past
 *    MAX_CONTAINER_COLUMN: micromark nests one container per marker and its cost grows faster than the
 *    text (`- - - … x` with 4,000 markers ≈ 4 s, then a stack overflow; lists nested 500 deep by
 *    indentation ≈ 4 s). Whatever follows the neutralized marker is that line's paragraph text. The
 *    column cap bounds nesting built up across lines too: every container needs a column of its line.
 *    (Residual: micromark re-copies its event list whenever containers close, so content that closes
 *    nested containers on most lines — `- a` / `  - b` outlines, `> - x` runs — still costs more than
 *    linear time per parse; the builder's segments and windows keep each parse small.)
 *
 * Neutralizing = replacing the character with a SENTINEL (a Unicode noncharacter, U+FDD0–U+FDDA) that
 * micromark reads as plain text, and that the pipeline turns back into the original character in every
 * string of the parsed tree (`restoreSentinels`). Unlike a backslash escape it adds no token (thousands of
 * escapes in one paragraph are themselves quadratic in micromark: ≈ 20 s for 160 KB), and it is invisible
 * wherever the character was text anyway — in code spans and code blocks, URLs, HTML, unpaired closers.
 * So the guard may err towards neutralizing; the only visible cost is syntax lost in a context that
 * really exceeds a cap, or link text spanning lines (rare in model output). Input cannot forge a
 * sentinel: the reserved characters are replaced by U+FFFD on every line, fenced code included.
 *
 * What counts is chosen so that ordinary content never reaches a tight cap: matched pairs (`**bold**`,
 * `[link](url)`, `[ ]` task boxes), intraword `_` (`APP_SETTING`), list bullets and other runs that can
 * neither open nor close (micromark's own flanking rules), and everything inside a code span that the guard
 * can prove is one are not counted against them. Under-counting is what could let a slow input through,
 * so a run only counts as an opener another run may close where micromark certainly sees one: after
 * whitespace (not inside a URL or an attribute), and not where a code span may still be open.
 *
 * Inline contexts: the counters reset wherever a line CERTAINLY starts a new one whatever precedes it —
 * a blank line, an empty block quote line, an ATX heading, a thematic break, a bullet item with content,
 * an ordered item numbered 1, a fence, the next item of an ordered list the guard has followed from its
 * first line (`trackOrdered`), and the body rows of a table the guard is sure micromark sees (header right
 * after a blank line, pipes at both ends, a delimiter row with the same cell count). Anything uncertain
 * (block quote continuation lines, lazy continuation lines, pipe-less rows) keeps counting. A property
 * test checks every reset against micromark's own parse.
 *
 * Fenced code is guarded too, in a context of its own: the guard follows fences line by line but cannot
 * see the containers or HTML blocks that may end one early, so where it misjudges a fence the lines are
 * really prose — and where it does not, the sentinels are restored inside the code and change nothing.
 *
 * The guard is LINE-STABLE: a line's output depends only on that line and the state left by the lines
 * before it. That is what lets the streaming engine guard complete lines once, re-guard only the partial
 * last line on every update, and still produce exactly what a one-shot parse of the final text sees. It
 * also keeps offsets: a sentinel replaces one character with one character.
 */

export const MAX_BRACKET_DEPTH = 32;
/** Longest `[…]` the guard keeps (a reference label may not exceed 999 characters either). */
export const MAX_LABEL_SPAN = 1024;
/** `[` opened while another `[` is open, per inline context. */
export const MAX_NESTED_OPENERS = 256;
/** `]` closing nothing, per inline context. */
export const MAX_STRAY_CLOSERS = 256;
/** Every `[` and `]`, per inline context (each kept pair costs a splice of the context's events). */
export const MAX_BRACKETS_PER_CONTEXT = 2048;
export const MAX_DELIMITER_RUN = 32;
/** Closing `*` / `_` / `~~` runs not covered by an earlier opener, per inline context. */
export const MAX_STRAY_RUNS = 256;
/** Every run that can open or close, per inline context (each matched pair costs a splice too). */
export const MAX_RUNS_PER_CONTEXT = 1024;
export const MAX_PIPES_PER_LINE = 128;
/** Containers (block quotes, list items) one line may open; stays well under the pipeline's MAX_TREE_DEPTH. */
export const MAX_CONTAINERS_PER_LINE = 32;
/** A container marker at or past this column (tabs expanded) is neutralized. */
export const MAX_CONTAINER_COLUMN = 48;

// ── sentinels ────────────────────────────────────────────────────────────────────────────────────

type Neutralizable = '[' | ']' | '*' | '_' | '~' | '|' | '>' | '-' | '+' | '.' | ')';

export const SENTINELS: Readonly<Record<Neutralizable, string>> = {
  '[': '\uFDD0',
  ']': '\uFDD1',
  '*': '\uFDD2',
  _: '\uFDD3',
  '~': '\uFDD4',
  '|': '\uFDD5',
  '>': '\uFDD6',
  '-': '\uFDD7',
  '+': '\uFDD8',
  '.': '\uFDD9',
  ')': '\uFDDA',
};
/**
 * Inserted by the pipeline (after micromark, before GFM's autolink-literal scan) into very long runs of
 * e-mail/URL word characters, and removed again with the sentinels (see pipeline.ts). Reserved like them.
 */
export const RUN_BREAK = '\uFDDF';
const ORIGINALS: ReadonlyMap<string, string> = new Map([
  ...Object.entries(SENTINELS).map(([original, sentinel]): [string, string] => [sentinel, original]),
  [RUN_BREAK, ''],
]);
const RESERVED = /[\uFDD0-\uFDDA\uFDDF]/g;
const RESERVED_TEST = /[\uFDD0-\uFDDA\uFDDF]/;

/** Whether `text` holds a sentinel (cheap pre-check before walking a parsed tree). */
export const hasSentinels = (text: string): boolean => RESERVED_TEST.test(text);

/** Turns every sentinel back into the character it neutralized. */
export function restoreSentinels(text: string): string {
  return text.replace(RESERVED, (sentinel) => ORIGINALS.get(sentinel) ?? sentinel);
}

// ── state ────────────────────────────────────────────────────────────────────────────────────────

type Marker = '*' | '_' | '~';
type OpenLengths = Record<Marker, number>;

export interface GuardState {
  /** The open fence, if any (as the guard sees it; see the module comment). */
  fence: { readonly char: string; readonly length: number } | null;
  // ── the current inline context ──
  brackets: number;
  nested: number;
  strayClosers: number;
  runs: number;
  strayRuns: number;
  /** Total length of open, certainly opening runs per marker (what later closers may pair with). */
  open: OpenLengths;
  /** A backtick run was left unpaired: a code span may still be open, so no opener is certain. */
  codeMayBeOpen: boolean;
  // ── block structure the resets rely on ──
  /** The previous line was blank, or this is the first line. */
  atBoundary: boolean;
  /** Cell count of a table header candidate on the previous line. */
  header: number | null;
  /** Inside the body of a table (see the module comment). */
  table: boolean;
  /** A top-level ordered list followed from its first item: its delimiter and the current item's offset. */
  ordered: { readonly delimiter: string; readonly offset: number } | null;
  // ── diagnostics (the reset-soundness property test reads them) ──
  /** Generation of the current inline context. */
  context: number;
  /** The context the last line's inline content was counted in; null when the line had none. */
  inline: number | null;
}

const noOpen = (): OpenLengths => ({ '*': 0, _: 0, '~': 0 });

export function createGuardState(): GuardState {
  return {
    fence: null,
    brackets: 0,
    nested: 0,
    strayClosers: 0,
    runs: 0,
    strayRuns: 0,
    open: noOpen(),
    codeMayBeOpen: false,
    atBoundary: true,
    header: null,
    table: false,
    ordered: null,
    context: 0,
    inline: null,
  };
}

export function cloneGuardState(state: GuardState): GuardState {
  return { ...state, open: { ...state.open } };
}

function resetContext(state: GuardState): void {
  state.context++;
  state.brackets = 0;
  state.nested = 0;
  state.strayClosers = 0;
  state.runs = 0;
  state.strayRuns = 0;
  state.open = noOpen();
  state.codeMayBeOpen = false;
}

/** A block boundary: the context ends, and so does any table. */
function endContext(state: GuardState): void {
  resetContext(state);
  state.table = false;
}

// ── lines ────────────────────────────────────────────────────────────────────────────────────────

const FENCE_LINE = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const BLANK_LINE = /^[ \t]*$/;
/** A block quote line with nothing in it: ends the quote's paragraph (or starts a quote, which interrupts). */
const BLANK_QUOTE_LINE = /^ {0,3}>(?:[ \t]*>)*[ \t]*$/;
const THEMATIC_BREAK = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
/** Lines that always start a new inline context (they interrupt any paragraph). */
const ATX_HEADING = /^ {0,3}#{1,6}(?:[ \t]|$)/;
const BULLET_ITEM = /^ {0,3}[-+*][ \t]+\S/;
const FIRST_ORDERED_ITEM = /^ {0,3}1[.)][ \t]+\S/;
/** An ordered item with content: indentation, number, delimiter, the whitespace after the marker. */
const ORDERED_ITEM = /^( {0,3})(\d{1,9})([.)])([ \t]+)\S/;
/** Delimiter row in the strict shape: no indentation, pipes at both ends, a dash in every cell. */
const DELIMITER_ROW = /^\|(?:[ \t]*:?-+:?[ \t]*\|)+[ \t]*$/;

const isDigit = (char: string): boolean => char >= '0' && char <= '9';
/** A list marker must be followed by a space, a tab or the end of the line. */
const markerEnds = (line: string, at: number): boolean =>
  at >= line.length || line.charAt(at) === ' ' || line.charAt(at) === '\t';

/**
 * Start of the longest suffix of `line` that may be a thematic break (one of `-*_` and blanks only), or
 * the line length when there is none. A `-`/`*` that starts a thematic break is not a list marker.
 */
function thematicSuffix(line: string): number {
  let end = line.length;
  while (end > 0 && (line.charAt(end - 1) === ' ' || line.charAt(end - 1) === '\t')) end--;
  const char = line.charAt(end - 1);
  if (char !== '-' && char !== '*' && char !== '_') return line.length;
  let start = end;
  while (
    start > 0 &&
    (line.charAt(start - 1) === char || line.charAt(start - 1) === ' ' || line.charAt(start - 1) === '\t')
  )
    start--;
  return start;
}

function startsThematicBreak(line: string, at: number, suffix: number): boolean {
  if (at < suffix) return false;
  const char = line.charAt(at);
  let markers = 0;
  for (let i = at; i < line.length && markers < 3; i++) if (line.charAt(i) === char) markers++;
  return markers >= 3;
}

/**
 * Neutralizes the container marker that would open one container too many on this line (see the module
 * comment): walks the leading markers the way micromark opens containers (any indentation between them is
 * allowed, so it never counts fewer than micromark opens) and stops at the first thing that is not one.
 */
function capContainers(line: string): string {
  let column = 0;
  let count = 0;
  let suffix = -1;
  let i = 0;
  while (i < line.length) {
    const char = line.charAt(i);
    if (char === ' ') {
      column++;
      i++;
      continue;
    }
    if (char === '\t') {
      column += 4 - (column % 4);
      i++;
      continue;
    }
    /** The character to neutralize, and where the marker ends. */
    let marker = i;
    let end = i + 1;
    if (char === '>') {
      // A block quote.
    } else if (char === '-' || char === '+' || char === '*') {
      if (!markerEnds(line, i + 1)) break;
      if (char !== '+') {
        if (suffix === -1) suffix = thematicSuffix(line);
        if (startsThematicBreak(line, i, suffix)) break;
      }
    } else if (isDigit(char)) {
      let digits = i;
      while (digits < line.length && digits - i <= 9 && isDigit(line.charAt(digits))) digits++;
      const delimiter = line.charAt(digits);
      if (digits - i > 9 || (delimiter !== '.' && delimiter !== ')') || !markerEnds(line, digits + 1)) break;
      marker = digits;
      end = digits + 1;
    } else if (char === '[' && line.charAt(i + 1) === '^') {
      // A GFM footnote definition is a container too (its content starts on the same line).
      const close = line.indexOf(']', i + 2);
      if (close === -1 || close - i > MAX_LABEL_SPAN || line.charAt(close + 1) !== ':') break;
      end = close + 2;
    } else {
      break;
    }
    count++;
    if (count > MAX_CONTAINERS_PER_LINE || column >= MAX_CONTAINER_COLUMN) {
      const original = line.charAt(marker) as Neutralizable;
      return line.slice(0, marker) + SENTINELS[original] + line.slice(marker + 1);
    }
    column += end - i;
    i = end;
  }
  return line;
}

/** Guards one line (without its line ending), updating `state` for the next line. */
export function guardLine(input: string, state: GuardState): string {
  state.inline = null;
  // Container markers first: everything below sees the line as micromark will.
  const line = capContainers(input.replace(RESERVED, '\uFFFD'));
  const fence = FENCE_LINE.exec(line);
  if (state.fence) {
    const marker = fence?.[1];
    trackOrdered(line, state);
    if (
      marker !== undefined &&
      marker.startsWith(state.fence.char) &&
      marker.length >= state.fence.length &&
      BLANK_LINE.test(fence?.[2] ?? '')
    ) {
      state.fence = null;
      endContext(state);
      return line;
    }
    return guardInline(line, state);
  }
  const atBoundary = state.atBoundary;
  state.atBoundary = false;
  const header = state.header;
  state.header = null;
  if (BLANK_LINE.test(line)) {
    endContext(state);
    state.atBoundary = true;
    return line;
  }
  const sibling = trackOrdered(line, state);
  if (fence) {
    const marker = fence[1] ?? '';
    const info = fence[2] ?? '';
    // A backtick fence's info string cannot contain backticks (that line is inline code instead).
    if (!(marker.startsWith('`') && info.includes('`'))) {
      state.fence = { char: marker.charAt(0), length: marker.length };
      endContext(state);
      return line;
    }
  }
  if (THEMATIC_BREAK.test(line) || BLANK_QUOTE_LINE.test(line)) {
    // A setext underline, a thematic break, an empty quote line: whatever follows starts a new context.
    endContext(state);
    return line;
  }
  if (ATX_HEADING.test(line)) {
    // The heading is a context of its own, and so is whatever follows it.
    endContext(state);
    const out = guardInline(line, state);
    endContext(state);
    return out;
  }
  if (sibling || BULLET_ITEM.test(line) || FIRST_ORDERED_ITEM.test(line)) {
    endContext(state);
    return guardInline(line, state);
  }
  if (state.table) {
    if (line.startsWith('|')) {
      // In a table body a line starting with a pipe is always a row (it cannot start any other block),
      // and each row's cells are separate inline contexts in micromark.
      resetContext(state);
      return guardInline(line, state);
    }
    // Possibly still a (pipe-less) row, possibly not: stop resetting.
    state.table = false;
  } else if (header !== null && DELIMITER_ROW.test(line) && pipeRowCells(line) === header) {
    state.table = true;
    resetContext(state);
    return line;
  }
  // A table header can only be recognised where no paragraph or container is open: after a blank line.
  // A row wider than the pipe cap loses pipes to the guard, so micromark would count fewer cells.
  if (atBoundary) {
    const cells = pipeRowCells(line);
    state.header = cells !== null && cells < MAX_PIPES_PER_LINE ? cells : null;
  }
  return guardInline(line, state);
}

/** Column of the first non-blank character (tabs to the next multiple of 4, as CommonMark counts). */
function indentOf(line: string): number {
  let column = 0;
  for (const char of line) {
    if (char === ' ') column++;
    else if (char === '\t') column += 4 - (column % 4);
    else break;
  }
  return column;
}

/**
 * Follows a top-level ordered list so that its later items (numbered 2+, which cannot interrupt a
 * paragraph) still reset the context — but only where that is certain: the list started with an item
 * numbered 1 in column 0 (so it is not nested in an unseen container), and every line since was a
 * sibling item (same delimiter, less indented than the current item's content), a line indented at least
 * that far (content of the item), or blank. Anything else — a lazy continuation line included — stops
 * following it. Returns whether `line` is a sibling item.
 */
function trackOrdered(line: string, state: GuardState): boolean {
  const current = state.ordered;
  const item = ORDERED_ITEM.exec(line);
  const indent = indentOf(line);
  if (!item) {
    if (current && !BLANK_LINE.test(line) && indent < current.offset) state.ordered = null;
    return false;
  }
  const lead = item[1]?.length ?? 0;
  const number = item[2] ?? '';
  const delimiter = item[3] ?? '';
  const gap = item[4] ?? '';
  // Content offset of this item; odd spacing (tabs, indented code as content) is not followed.
  const offset = /^ {1,4}$/.test(gap) ? lead + number.length + 1 + gap.length : -1;
  if (current && indent < current.offset && delimiter === current.delimiter) {
    state.ordered = offset === -1 ? null : { delimiter, offset };
    return true;
  }
  if (current && indent >= current.offset) return false;
  state.ordered = number === '1' && lead === 0 && offset !== -1 ? { delimiter, offset } : null;
  return false;
}

/**
 * Cells of a row in the strict shape — an unescaped `|` first and last, some content — as micromark counts
 * them (every unescaped pipe but the last opens a cell, empty ones included); null for any other line.
 */
function pipeRowCells(line: string): number | null {
  if (!line.startsWith('|')) return null;
  let pipes = 0;
  let lastPipe = -1;
  let lastContent = -1;
  for (let i = 0; i < line.length; i++) {
    const char = line.charAt(i);
    if (char === '\\') {
      // An escaped character (an escaped pipe included) is cell content.
      lastContent = Math.min(i + 1, line.length - 1);
      i++;
    } else if (char === '|') {
      pipes++;
      lastPipe = i;
    } else if (char !== ' ' && char !== '\t') {
      lastContent = i;
    }
  }
  return lastContent === -1 || lastPipe < lastContent ? null : pipes - 1;
}

// ── inline ───────────────────────────────────────────────────────────────────────────────────────

interface LineScan {
  /** Code spans the guard can prove ([start, end) in the line, in order): not syntax, never counted. */
  readonly code: readonly (readonly [number, number])[];
  /** From here on a code span may be open (an unpaired backtick run): openers are not certain. */
  readonly codeFrom: number;
  /** `[` index → its `]` index and back, for brackets that pair on this line within MAX_LABEL_SPAN. */
  readonly partner: ReadonlyMap<number, number>;
}

/**
 * One pass over the line, as CommonMark reads it before inline constructs resolve: escapes, code spans
 * (a backtick run pairs with the next run of the same length; backslashes are literal inside), and bracket
 * pairing (each `]` closes the nearest open `[`). With a code span possibly open from an earlier line no
 * span is trusted.
 */
function scanLine(line: string, state: GuardState): LineScan {
  const code: [number, number][] = [];
  const partner = new Map<number, number>();
  const stack: number[] = [];
  let codeFrom = state.codeMayBeOpen ? 0 : line.length;
  let i = 0;
  while (i < line.length) {
    const char = line.charAt(i);
    if (char === '\\') {
      i += 2;
      continue;
    }
    if (char === '`') {
      const open = runEnd(line, i);
      const close = i < codeFrom ? closingRun(line, open, open - i) : -1;
      if (close !== -1) {
        code.push([i, close]);
        i = close;
        continue;
      }
      // May pair with a backtick on a later line: the rest may be code.
      codeFrom = Math.min(codeFrom, i);
      i = open;
      continue;
    }
    if (char === '[') {
      stack.push(i);
    } else if (char === ']') {
      const opener = stack.pop();
      if (opener !== undefined && i - opener <= MAX_LABEL_SPAN) {
        partner.set(opener, i);
        partner.set(i, opener);
      }
    }
    i++;
  }
  return { code, codeFrom, partner };
}

function runEnd(line: string, start: number): number {
  let end = start + 1;
  while (end < line.length && line.charAt(end) === line.charAt(start)) end++;
  return end;
}

/** End of the first backtick run of `length` at or after `from`, or -1. */
function closingRun(line: string, from: number, length: number): number {
  let j = line.indexOf('`', from);
  while (j !== -1) {
    const end = runEnd(line, j);
    if (end - j === length) return end;
    j = line.indexOf('`', end);
  }
  return -1;
}

const WHITESPACE = /\s/;
const PUNCTUATION = /\p{P}|\p{S}/u;

/** micromark's classifyCharacter: 1 whitespace (and line edges), 2 punctuation, 0 anything else. */
function classify(char: string | undefined): 0 | 1 | 2 {
  if (char === undefined || WHITESPACE.test(char)) return 1;
  return PUNCTUATION.test(char) ? 2 : 0;
}

interface Flanking {
  readonly canOpen: boolean;
  readonly canClose: boolean;
}

/** Whether a run can open / close, exactly as micromark's attention and strikethrough tokenizers decide. */
function flanking(marker: Marker, previous: string | undefined, next: string | undefined): Flanking {
  const before = classify(previous);
  const after = classify(next);
  // GFM strikethrough's tilde loosens `*` / `_` runs that touch it.
  const open = after === 0 || (after === 2 && before !== 0) || (marker !== '~' && next === '~');
  const close = before === 0 || (before === 2 && after !== 0) || (marker !== '~' && previous === '~');
  if (marker !== '_') return { canOpen: open, canClose: close };
  return { canOpen: open && (before !== 0 || !close), canClose: close && (after !== 0 || !open) };
}

/** Number of characters of a run to neutralize (all of them once a cap is exceeded). */
function guardRun(marker: Marker, length: number, side: Flanking, certain: boolean, state: GuardState): number {
  // Strikethrough: only `~~` is a delimiter (singleTilde: false); other tilde runs are plain text.
  if (marker === '~' && length !== 2) return 0;
  const overLong = Math.max(0, length - MAX_DELIMITER_RUN);
  if (!side.canOpen && !side.canClose) return overLong;
  state.runs++;
  if (state.runs > MAX_RUNS_PER_CONTEXT) return length;
  const counted = length - overLong;
  if (side.canClose) {
    // A purely closing run pairs with earlier certain openers; a run that can also open may be refused by
    // the "multiple of 3" rule, so it counts as unpaired (over-counting is the safe side).
    if (!side.canOpen && state.open[marker] >= counted) {
      state.open[marker] -= counted;
      return overLong;
    }
    state.open[marker] = 0;
    state.strayRuns++;
    return state.strayRuns > MAX_STRAY_RUNS ? length : overLong;
  }
  if (certain) state.open[marker] += counted;
  return overLong;
}

function guardInline(line: string, state: GuardState): string {
  state.inline = state.context;
  const scan = scanLine(line, state);
  let out = '';
  let pipes = 0;
  const pipe = (): string => {
    pipes++;
    return pipes > MAX_PIPES_PER_LINE ? SENTINELS['|'] : '|';
  };
  /** `[` kept on this line (always closed on it too), and the openers' totals when each was opened. */
  const kept = new Set<number>();
  const frames: OpenLengths[] = [];
  let span = 0;
  let i = 0;
  while (i < line.length) {
    const code = scan.code[span];
    if (code?.[0] === i) {
      // A proven code span: copied as is (pipes still split table cells, so they still count).
      for (let j = code[0]; j < code[1]; j++) out += line.charAt(j) === '|' ? pipe() : line.charAt(j);
      i = code[1];
      span++;
      continue;
    }
    const char = line.charAt(i);
    if (char === '\\' && i + 1 < line.length) {
      // An escaped character is literal already; keep the pair and do not count it.
      out += char + line.charAt(i + 1);
      i += 2;
      continue;
    }
    if (char === '*' || char === '_' || char === '~') {
      const end = runEnd(line, i);
      const length = end - i;
      const previous = i === 0 ? undefined : line.charAt(i - 1);
      const side = flanking(char, previous, end < line.length ? line.charAt(end) : undefined);
      // Only after whitespace: inside a URL, an autolink or an HTML attribute an opener is no opener.
      const certain = i < scan.codeFrom && classify(previous) === 1;
      const neutral = guardRun(char, length, side, certain, state);
      out += char.repeat(length - neutral) + SENTINELS[char].repeat(neutral);
      i = end;
      continue;
    }
    if (char === '[') {
      state.brackets++;
      const pairs = scan.partner.has(i);
      const depth = frames.length;
      const keep =
        pairs &&
        state.brackets <= MAX_BRACKETS_PER_CONTEXT &&
        depth < MAX_BRACKET_DEPTH &&
        (depth === 0 || ++state.nested <= MAX_NESTED_OPENERS);
      if (keep) {
        kept.add(i);
        frames.push({ ...state.open });
      }
      out += keep ? char : SENTINELS[char];
    } else if (char === ']') {
      state.brackets++;
      const opener = scan.partner.get(i);
      const frame = opener !== undefined && kept.has(opener) ? frames.pop() : undefined;
      if (frame) {
        // The partner of a kept `[` is always kept (a label start must never stay open). Openers inside
        // the label cannot pair outside it; openers consumed inside it stay consumed.
        for (const marker of ['*', '_', '~'] as const) state.open[marker] = Math.min(state.open[marker], frame[marker]);
        out += char;
      } else {
        state.strayClosers++;
        const stray = state.strayClosers > MAX_STRAY_CLOSERS || state.brackets > MAX_BRACKETS_PER_CONTEXT;
        out += stray ? SENTINELS[char] : char;
      }
    } else if (char === '|') {
      out += pipe();
    } else {
      out += char;
    }
    i++;
  }
  if (scan.codeFrom < line.length) state.codeMayBeOpen = true;
  return out;
}

/** Guards a whole text (complete document) in one pass. */
export function guardText(text: string): string {
  const state = createGuardState();
  return text
    .split('\n')
    .map((line) => guardLine(line, state))
    .join('\n');
}

/** CRLF / lone CR → LF (CommonMark treats all three as line endings; offsets assume LF only). */
export function normalizeNewlines(text: string): string {
  return text.replace(/\r\n?/g, '\n');
}

/**
 * Streaming newline normalizer: a CRLF split across two deltas must still become one LF, so a trailing
 * CR is held back until the next chunk (or `end`).
 */
export class NewlineNormalizer {
  #pendingCr = false;

  push(chunk: string): string {
    if (chunk === '') return '';
    let text = chunk;
    let prefix = '';
    if (this.#pendingCr) {
      this.#pendingCr = false;
      prefix = '\n';
      if (text.startsWith('\n')) text = text.slice(1);
    }
    if (text.endsWith('\r')) {
      this.#pendingCr = true;
      text = text.slice(0, -1);
    }
    return prefix + normalizeNewlines(text);
  }

  end(): string {
    if (!this.#pendingCr) return '';
    this.#pendingCr = false;
    return '\n';
  }
}
