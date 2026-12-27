/**
 * Terminal layout helpers for styled text: how many columns a line takes (escape codes count none, a wide CJK
 * character or an emoji counts two), cutting a line to a width without breaking its escape codes, wrapping plain
 * text, and the design's filled panels — a tinted block, rounded off top and bottom with half-block rows in the
 * tint's colour, or, where the terminal has no tints (16 colours, NO_COLOR, a pipe, an unknown background), a left
 * bar — and the thread block (`threadPanel`): the brand's `▌` down a block's left edge.
 */
import type { Painter, TerminalTint } from './colors.ts';

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
// eslint-disable-next-line no-control-regex -- matching the ESC character is the point
const ESCAPE = /\u001B\[[0-9;]*m/y;

/** East Asian wide and fullwidth characters, and emoji: two columns. */
function wide(codePoint: number): boolean {
  return (
    (codePoint >= 0x1100 && codePoint <= 0x115f) ||
    (codePoint >= 0x2e80 && codePoint <= 0xa4cf) ||
    (codePoint >= 0xac00 && codePoint <= 0xd7a3) ||
    (codePoint >= 0xf900 && codePoint <= 0xfaff) ||
    (codePoint >= 0xfe30 && codePoint <= 0xfe4f) ||
    (codePoint >= 0xff00 && codePoint <= 0xff60) ||
    (codePoint >= 0xffe0 && codePoint <= 0xffe6) ||
    (codePoint >= 0x1f300 && codePoint <= 0x1faff) ||
    (codePoint >= 0x20000 && codePoint <= 0x3fffd)
  );
}

function graphemeWidth(grapheme: string): number {
  const codePoint = grapheme.codePointAt(0) ?? 0;
  if (codePoint < 0x20 || (codePoint >= 0x7f && codePoint < 0xa0)) return 0;
  return wide(codePoint) ? 2 : 1;
}

/** The line as escape codes and graphemes, in order. */
function tokens(text: string): { readonly text: string; readonly width: number }[] {
  const out: { text: string; width: number }[] = [];
  let at = 0;
  let plain = '';
  const flush = () => {
    for (const { segment } of graphemes.segment(plain)) out.push({ text: segment, width: graphemeWidth(segment) });
    plain = '';
  };
  while (at < text.length) {
    ESCAPE.lastIndex = at;
    const escape = ESCAPE.exec(text);
    if (escape !== null) {
      flush();
      out.push({ text: escape[0], width: 0 });
      at += escape[0].length;
    } else {
      plain += text[at] ?? '';
      at += 1;
    }
  }
  flush();
  return out;
}

/** Columns a line takes on screen. */
export function visibleWidth(text: string): number {
  let width = 0;
  for (const token of tokens(text)) width += token.width;
  return width;
}

/** The line cut to `width` columns (with `…` when cut); colours and weights opened before the cut are closed. */
export function truncate(text: string, width: number): string {
  if (visibleWidth(text) <= width) return text;
  let used = 0;
  let out = '';
  for (const token of tokens(text)) {
    if (token.width === 0) {
      out += token.text;
      continue;
    }
    if (used + token.width > width - 1) break;
    out += token.text;
    used += token.width;
  }
  return `${out}…\u001B[39m\u001B[22m\u001B[23m`;
}

/** A styled line broken into rows of at most `width` columns (escape codes kept in place). */
export function hardWrap(text: string, width: number): string[] {
  const rows: string[] = [];
  let row = '';
  let used = 0;
  for (const token of tokens(text)) {
    if (token.width > 0 && used + token.width > width) {
      rows.push(row);
      row = '';
      used = 0;
    }
    row += token.text;
    used += token.width;
  }
  rows.push(row);
  return rows;
}

/** Plain text (no escape codes) broken into lines of at most `width` columns, at spaces where it can. */
export function wrapPlain(text: string, width: number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split('\n')) {
    let line = '';
    for (const word of paragraph.split(' ')) {
      const candidate = line === '' ? word : `${line} ${word}`;
      if (visibleWidth(candidate) <= width) {
        line = candidate;
        continue;
      }
      if (line !== '') lines.push(line);
      line = word;
      while (visibleWidth(line) > width) {
        let cut = '';
        for (const { segment } of graphemes.segment(line)) {
          if (visibleWidth(cut + segment) > width) break;
          cut += segment;
        }
        lines.push(cut);
        line = line.slice(cut.length);
      }
    }
    lines.push(line);
  }
  return lines;
}

/** The line padded with spaces to `width` columns (cut when longer). */
export function fit(text: string, width: number): string {
  const cut = truncate(text, width);
  return cut + ' '.repeat(Math.max(0, width - visibleWidth(cut)));
}

export interface PanelOptions {
  /** Columns the panel spans, from the left edge of the screen. */
  readonly width: number;
  readonly tint: TerminalTint;
  /** Columns left blank before the panel. */
  readonly indent?: number;
  /** Columns inside the panel on each side of the text. */
  readonly padding?: number;
  /** Round the panel off with half-block rows (true) or keep it to its text rows. */
  readonly edges?: boolean;
}

/**
 * Lines as one filled panel. With tints: each line padded to the panel's width on the tint, with a lower-half-block
 * row above and an upper-half-block row below (half a row of fill each side, like the design's padding). Without:
 * each line behind a muted `│ `, so the block still reads as one.
 */
export function panel(lines: readonly string[], painter: Painter, options: PanelOptions): string {
  const indent = ' '.repeat(options.indent ?? 0);
  const padding = options.padding ?? 2;
  if (!painter.tinted)
    return lines.map((line) => `${indent}${painter.muted(painter.glyphs.gutter)} ${line}`).join('\n');
  const outer = Math.max(4, options.width - indent.length);
  const inner = Math.max(1, outer - padding * 2);
  const side = ' '.repeat(padding);
  const rows = lines.map((line) => indent + painter.tint(options.tint, side + fit(line, inner) + side));
  // The plain glyph set has no half blocks: the panel keeps to its text rows.
  if (options.edges === false || painter.glyphs.panelTop.trim() === '') return rows.join('\n');
  const top = indent + painter.tintEdge(options.tint, painter.glyphs.panelTop.repeat(outer));
  const bottom = indent + painter.tintEdge(options.tint, painter.glyphs.panelBottom.repeat(outer));
  return [top, ...rows, bottom].join('\n');
}

export interface ThreadOptions {
  /** Columns the block spans, from the left edge of the screen. */
  readonly width: number;
  readonly tint: TerminalTint;
  /** The thread's colour: the accent (the permission question) or muted (what you asked). */
  readonly thread: 'accent' | 'muted';
  /** Columns left blank before the block. */
  readonly indent?: number;
}

/**
 * Lines as one block with the brand's thread (`▌`) down its whole left edge, the way the app marks what needs you:
 * each row on the tint where the terminal has fills, the thread alone where it has none (it still reads as one).
 */
export function threadPanel(lines: readonly string[], painter: Painter, options: ThreadOptions): string {
  const indent = ' '.repeat(options.indent ?? 0);
  const glyph = painter.glyphs.thread;
  const thread = options.thread === 'accent' ? painter.paint('accent', glyph) : painter.muted(glyph);
  if (!painter.tinted) return lines.map((line) => `${indent}${thread} ${line}`).join('\n');
  const inner = Math.max(1, options.width - indent.length - visibleWidth(glyph) - 2);
  return lines.map((line) => indent + painter.tint(options.tint, `${thread} ${fit(line, inner)} `)).join('\n');
}
