/** The prompt editor: multiline input, history, editing keys, slash completion. */
import { describe, expect, it } from 'vitest';
import { completeSlash, editorKey, EMPTY_EDITOR, insert, type EditorKey, type EditorState } from '../src/tui/editor.ts';

const type = (state: EditorState, text: string): EditorState => insert(state, text);
const key = (state: EditorState, k: EditorKey, input = '', history: readonly string[] = []) =>
  editorKey(state, input, k, history);
const edited = (result: ReturnType<typeof editorKey>): EditorState => {
  if (result.kind !== 'edit') throw new Error('expected an edit');
  return result.state;
};

describe('editor', () => {
  it('sends on Enter, adds a line with a trailing backslash, Shift+Enter or Alt+Enter', () => {
    const state = type(EMPTY_EDITOR, 'one\\');
    const next = edited(key(state, { return: true }));
    expect(next.value).toBe('one\n');
    expect(edited(key(type(EMPTY_EDITOR, 'a'), { return: true, shift: true })).value).toBe('a\n');
    expect(edited(key(type(EMPTY_EDITOR, 'a'), { return: true, meta: true })).value).toBe('a\n');
    expect(key(type(next, 'two'), { return: true })).toEqual({ kind: 'submit', value: 'one\ntwo' });
  });

  it('sends text and Enter that arrive in one chunk', () => {
    expect(key(EMPTY_EDITOR, {}, '/help\r')).toEqual({ kind: 'submit', value: '/help' });
  });

  it('edits: backspace, arrows, line start/end, kill to start, word delete', () => {
    let state = type(EMPTY_EDITOR, 'hello world');
    state = edited(key(state, { backspace: true }));
    expect(state.value).toBe('hello worl');
    state = edited(key(state, { ctrl: true }, 'w'));
    expect(state.value).toBe('hello ');
    state = edited(key(state, { ctrl: true }, 'a'));
    expect(state.cursor).toBe(0);
    state = edited(key(state, {}, 'X'));
    expect(state.value).toBe('Xhello ');
    state = edited(key(state, { ctrl: true }, 'e'));
    state = edited(key(state, { ctrl: true }, 'u'));
    expect(state.value).toBe('');
  });

  it('pastes text whole, newlines included (normalized)', () => {
    expect(insert(EMPTY_EDITOR, 'a\r\nb\rc').value).toBe('a\nb\nc');
  });

  it('browses history with ↑ on the first line and ↓ on the last, keeping the draft', () => {
    const history = ['newest', 'older'];
    let state = type(EMPTY_EDITOR, 'draft');
    state = edited(key(state, { upArrow: true }, '', history));
    expect(state.value).toBe('newest');
    state = edited(key(state, { upArrow: true }, '', history));
    expect(state.value).toBe('older');
    state = edited(key(state, { downArrow: true }, '', history));
    expect(state.value).toBe('newest');
    state = edited(key(state, { downArrow: true }, '', history));
    expect(state.value).toBe('draft');
  });

  it('moves between lines of a multiline value before browsing history', () => {
    let state = type(EMPTY_EDITOR, 'ab\ncd');
    state = edited(key(state, { upArrow: true }, '', ['old']));
    expect(state).toMatchObject({ value: 'ab\ncd', cursor: 2 });
    state = edited(key(state, { downArrow: true }, '', ['old']));
    expect(state.cursor).toBe(5);
  });

  it('completes a slash command name', () => {
    expect(completeSlash(type(EMPTY_EDITOR, '/ch'), ['checkpoint', 'clear']).value).toBe('/checkpoint ');
    expect(completeSlash(type(EMPTY_EDITOR, '/c'), ['checkpoint', 'clear']).value).toBe('/c');
  });
});
