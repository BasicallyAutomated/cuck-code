/**
 * The prompt editor's logic, apart from Ink (tests drive it directly): a multiline value with a cursor, history
 * (↑ on the first line, ↓ on the last), and the keys a terminal user expects.
 *
 *  - Enter sends; Shift+Enter or Alt+Enter (where the terminal reports them), or a `\` before the cursor, add a line;
 *  - ←→, Home/End and Ctrl+A/E, Backspace, Ctrl+U/K (to the line's start/end), Ctrl+W (the word before);
 *  - pasted text goes in whole, newlines included (Ink's bracketed paste: never sent by a newline in it).
 */
export interface EditorState {
  readonly value: string;
  /** Index into `value` (UTF-16). */
  readonly cursor: number;
  /** Browsing history: the entry shown (0 = newest), and what was typed before browsing. */
  readonly browsing: { readonly index: number; readonly draft: string } | null;
}

export interface EditorKey {
  readonly return?: boolean;
  readonly shift?: boolean;
  readonly meta?: boolean;
  readonly ctrl?: boolean;
  readonly backspace?: boolean;
  readonly delete?: boolean;
  readonly leftArrow?: boolean;
  readonly rightArrow?: boolean;
  readonly upArrow?: boolean;
  readonly downArrow?: boolean;
  readonly home?: boolean;
  readonly end?: boolean;
  readonly escape?: boolean;
  readonly tab?: boolean;
}

export const EMPTY_EDITOR: EditorState = { value: '', cursor: 0, browsing: null };

export type EditorResult =
  { readonly kind: 'edit'; readonly state: EditorState } | { readonly kind: 'submit'; readonly value: string };

const at = (value: string, cursor: number, browsing: EditorState['browsing'] = null): EditorState => ({
  value,
  cursor: Math.max(0, Math.min(value.length, cursor)),
  browsing,
});

const lineStart = (value: string, cursor: number): number => value.lastIndexOf('\n', cursor - 1) + 1;
const lineEnd = (value: string, cursor: number): number => {
  const end = value.indexOf('\n', cursor);
  return end === -1 ? value.length : end;
};

export function insert(state: EditorState, text: string): EditorState {
  const clean = text.replaceAll('\r\n', '\n').replaceAll('\r', '\n');
  return at(state.value.slice(0, state.cursor) + clean + state.value.slice(state.cursor), state.cursor + clean.length);
}

/** One key. `history`: newest first. */
export function editorKey(state: EditorState, input: string, key: EditorKey, history: readonly string[]): EditorResult {
  const { value, cursor } = state;
  const edit = (next: EditorState): EditorResult => ({ kind: 'edit', state: next });
  // Text and Enter in one chunk (fast typing, a terminal without bracketed paste): the text, then send.
  if (key.return !== true && key.ctrl !== true && key.meta !== true && input.length > 1 && /[\r\n]$/.test(input)) {
    return { kind: 'submit', value: insert(state, input.replace(/[\r\n]+$/, '')).value };
  }
  if (key.return === true) {
    if (key.shift === true || key.meta === true) return edit(insert(state, '\n'));
    if (cursor > 0 && value[cursor - 1] === '\\')
      return edit(at(`${value.slice(0, cursor - 1)}\n${value.slice(cursor)}`, cursor));
    return { kind: 'submit', value };
  }
  if (key.backspace === true || key.delete === true) {
    if (cursor === 0) return edit(state);
    return edit(at(value.slice(0, cursor - 1) + value.slice(cursor), cursor - 1));
  }
  if (key.leftArrow === true) return edit(at(value, cursor - 1, state.browsing));
  if (key.rightArrow === true) return edit(at(value, cursor + 1, state.browsing));
  if (key.home === true || (key.ctrl === true && input === 'a'))
    return edit(at(value, lineStart(value, cursor), state.browsing));
  if (key.end === true || (key.ctrl === true && input === 'e'))
    return edit(at(value, lineEnd(value, cursor), state.browsing));
  if (key.ctrl === true && input === 'u') {
    const start = lineStart(value, cursor);
    return edit(at(value.slice(0, start) + value.slice(cursor), start));
  }
  if (key.ctrl === true && input === 'k')
    return edit(at(value.slice(0, cursor) + value.slice(lineEnd(value, cursor)), cursor));
  if (key.ctrl === true && input === 'w') {
    const before = value.slice(0, cursor).replace(/\S+\s*$/, '');
    return edit(at(before + value.slice(cursor), before.length));
  }
  if (key.upArrow === true) {
    const start = lineStart(value, cursor);
    if (start > 0) {
      // Up a line, same column (or the line's end).
      const previousStart = lineStart(value, start - 1);
      return edit(at(value, Math.min(previousStart + (cursor - start), start - 1), state.browsing));
    }
    const index = state.browsing === null ? 0 : state.browsing.index + 1;
    const entry = history[index];
    if (entry === undefined) return edit(state);
    return edit(at(entry, entry.length, { index, draft: state.browsing?.draft ?? value }));
  }
  if (key.downArrow === true) {
    const end = lineEnd(value, cursor);
    if (end < value.length) {
      const column = cursor - lineStart(value, cursor);
      return edit(at(value, Math.min(end + 1 + column, lineEnd(value, end + 1)), state.browsing));
    }
    if (state.browsing === null) return edit(state);
    const index = state.browsing.index - 1;
    if (index < 0) return edit(at(state.browsing.draft, state.browsing.draft.length));
    const entry = history[index] ?? '';
    return edit(at(entry, entry.length, { index, draft: state.browsing.draft }));
  }
  if (key.ctrl === true || key.meta === true || key.escape === true || key.tab === true || input === '')
    return edit(state);
  return edit(insert(state, input));
}

/** Completes a slash command's name (Tab): `/ch` → `/checkpoint `. */
export function completeSlash(state: EditorState, names: readonly string[]): EditorState {
  const match = /^\/(\w*)$/.exec(state.value);
  if (!match) return state;
  const candidates = names.filter((name) => name.startsWith(match[1] ?? ''));
  if (candidates.length !== 1) return state;
  const value = `/${candidates[0] ?? ''} `;
  return at(value, value.length);
}
