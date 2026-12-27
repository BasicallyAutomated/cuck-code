/**
 * The DocumentEditor's formatting commands as pure text edits: each takes the source and the selection and says
 * which range to replace with what, and where the selection goes after. Inline styles wrap the selection in
 * markers (and unwrap it when it is already wrapped); block styles prefix every selected line (and remove the
 * prefix when every line has it). Shortcuts are platform-neutral chords for src/lib/keyboard.ts.
 */
import { LOCALE } from '../strings/locale.ts';

export type FormatCommand =
  'bold' | 'italic' | 'strikethrough' | 'heading' | 'list' | 'orderedList' | 'quote' | 'code' | 'link';

/** In toolbar order. */
export const FORMAT_COMMANDS = [
  'bold',
  'italic',
  'strikethrough',
  'heading',
  'list',
  'orderedList',
  'quote',
  'code',
  'link',
] as const satisfies readonly FormatCommand[];

/**
 * Keyboard shortcuts. Chosen to avoid what browsers and input methods reserve (Ctrl+Shift+U is Unicode entry in
 * IBus, Ctrl+Shift+Q quits Firefox on Linux), and Shift with a digit or punctuation, which the registry refuses
 * (layouts disagree on what it produces), so Quote has none.
 */
export const FORMAT_SHORTCUTS: Readonly<Partial<Record<FormatCommand, string>>> = {
  bold: 'Mod+B',
  italic: 'Mod+I',
  strikethrough: 'Mod+Shift+X',
  heading: 'Mod+Shift+H',
  list: 'Mod+Shift+L',
  orderedList: 'Mod+Shift+O',
  code: 'Mod+E',
  link: 'Mod+K',
};

/** Replace `[from, to)` with `insert`, then select `[selectionStart, selectionEnd)` in the new text. */
export interface TextEdit {
  readonly from: number;
  readonly to: number;
  readonly insert: string;
  readonly selectionStart: number;
  readonly selectionEnd: number;
  /** False when the command removed the format instead of adding it. */
  readonly applied: boolean;
}

/** Text the link command inserts (from the copy catalog). */
export interface FormatStrings {
  readonly linkText: string;
  readonly linkUrl: string;
}

export function applyEdit(value: string, edit: TextEdit): string {
  return value.slice(0, edit.from) + edit.insert + value.slice(edit.to);
}

const INLINE_MARKERS = { bold: '**', italic: '_', strikethrough: '~~', code: '`' } as const;

function wrap(value: string, start: number, end: number, marker: string): TextEdit {
  const length = marker.length;
  const selected = value.slice(start, end);
  // Already wrapped around the selection: unwrap.
  if (value.slice(start - length, start) === marker && value.slice(end, end + length) === marker) {
    return {
      from: start - length,
      to: end + length,
      insert: selected,
      selectionStart: start - length,
      selectionEnd: end - length,
      applied: false,
    };
  }
  // The selection includes the markers: unwrap inside it.
  if (selected.length >= length * 2 && selected.startsWith(marker) && selected.endsWith(marker)) {
    const inner = selected.slice(length, selected.length - length);
    return {
      from: start,
      to: end,
      insert: inner,
      selectionStart: start,
      selectionEnd: start + inner.length,
      applied: false,
    };
  }
  return {
    from: start,
    to: end,
    insert: `${marker}${selected}${marker}`,
    selectionStart: start + length,
    selectionEnd: end + length,
    applied: true,
  };
}

/** A selection over several lines becomes a fenced code block on lines of its own. */
function fence(value: string, start: number, end: number): TextEdit {
  const before = start === 0 || value[start - 1] === '\n' ? '' : '\n';
  const after = end === value.length || value[end] === '\n' ? '' : '\n';
  const selected = value.slice(start, end).replace(/\n$/, '');
  const open = `${before}\`\`\`\n`;
  return {
    from: start,
    to: end,
    insert: `${open}${selected}\n\`\`\`${after}`,
    selectionStart: start + open.length,
    selectionEnd: start + open.length + selected.length,
    applied: true,
  };
}

type BlockCommand = 'heading' | 'list' | 'orderedList' | 'quote';

/** Each block style's own prefix pattern (a heading of any level counts as a heading). */
const BLOCK_PATTERN: Readonly<Record<BlockCommand, RegExp>> = {
  heading: /^#{1,6} /,
  list: /^[-*+] /,
  orderedList: /^\d+\. /,
  quote: /^> ?/,
};

function prefixFor(command: BlockCommand, index: number): string {
  if (command === 'heading') return '## ';
  if (command === 'list') return '- ';
  if (command === 'orderedList') return `${String(index + 1)}. `;
  return '> ';
}

function prefixLines(value: string, start: number, end: number, command: BlockCommand): TextEdit {
  const from = value.lastIndexOf('\n', start - 1) + 1;
  // A selection ending at the start of a line does not take that line.
  const last = end > start && value[end - 1] === '\n' ? end - 1 : end;
  const lineEnd = value.indexOf('\n', last);
  const to = lineEnd === -1 ? value.length : lineEnd;
  const lines = value.slice(from, to).split('\n');
  const pattern = BLOCK_PATTERN[command];
  const written = lines.filter((line) => line.trim() !== '');
  const remove = written.length > 0 && written.every((line) => pattern.test(line));
  let numbered = 0;
  const next = lines.map((line) => {
    if (remove) return line.replace(pattern, '');
    if (line.trim() === '' && lines.length > 1) return line;
    const bare = line.replace(pattern, '');
    return prefixFor(command, numbered++) + bare;
  });
  const insert = next.join('\n');
  if (start === end) {
    // A caret stays on its text: it moves by what the prefix added or removed on its line.
    const shift = (next[0]?.length ?? 0) - (lines[0]?.length ?? 0);
    const caret = Math.max(from, start + shift);
    return { from, to, insert, selectionStart: caret, selectionEnd: caret, applied: !remove };
  }
  return { from, to, insert, selectionStart: from, selectionEnd: from + insert.length, applied: !remove };
}

function link(value: string, start: number, end: number, strings: FormatStrings): TextEdit {
  const selected = value.slice(start, end);
  const text = selected === '' ? strings.linkText : selected;
  const insert = `[${text}](${strings.linkUrl})`;
  // Nothing selected: select the placeholder text to type over. Otherwise: the address.
  if (selected === '') {
    return {
      from: start,
      to: end,
      insert,
      selectionStart: start + 1,
      selectionEnd: start + 1 + text.length,
      applied: true,
    };
  }
  const urlStart = start + text.length + 3;
  return {
    from: start,
    to: end,
    insert,
    selectionStart: urlStart,
    selectionEnd: urlStart + strings.linkUrl.length,
    applied: true,
  };
}

/** The edit `command` makes to `value` with `[start, end)` selected. */
export function formatEdit(
  command: FormatCommand,
  value: string,
  start: number,
  end: number,
  strings: FormatStrings,
): TextEdit {
  const from = Math.min(start, end);
  const to = Math.max(start, end);
  switch (command) {
    case 'bold':
    case 'italic':
    case 'strikethrough':
      return wrap(value, from, to, INLINE_MARKERS[command]);
    case 'code':
      return value.slice(from, to).includes('\n') ? fence(value, from, to) : wrap(value, from, to, INLINE_MARKERS.code);
    case 'link':
      return link(value, from, to, strings);
    case 'heading':
    case 'list':
    case 'orderedList':
    case 'quote':
      return prefixLines(value, from, to, command);
  }
}

const wordSegmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(LOCALE, { granularity: 'word' }) : null;
const graphemeSegmenter =
  typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(LOCALE, { granularity: 'grapheme' }) : null;

/** Words (as the locale's word breaker sees them) and user-perceived characters in `text`. */
export function countText(text: string): { readonly words: number; readonly characters: number } {
  if (wordSegmenter === null || graphemeSegmenter === null) {
    return { words: text.split(/\s+/).filter(Boolean).length, characters: text.length };
  }
  let words = 0;
  for (const segment of wordSegmenter.segment(text)) if (segment.isWordLike === true) words++;
  return { words, characters: Array.from(graphemeSegmenter.segment(text)).length };
}
