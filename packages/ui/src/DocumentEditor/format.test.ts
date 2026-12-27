import { describe, expect, it } from 'vitest';
import { applyEdit, countText, formatEdit, type FormatCommand } from './format.ts';

const strings = { linkText: 'link text', linkUrl: 'https://' };

/** Applies `command` to `text`, whose selection is marked with `[` and `]` (a caret: `|`). */
function run(command: FormatCommand, marked: string) {
  const caret = marked.indexOf('|');
  const start = caret >= 0 ? caret : marked.indexOf('[');
  const plain = marked.replace(/[[\]|]/g, '');
  const end = caret >= 0 ? caret : marked.indexOf(']') - 1;
  const edit = formatEdit(command, plain, start, end, strings);
  const value = applyEdit(plain, edit);
  return {
    value,
    selected: value.slice(edit.selectionStart, edit.selectionEnd),
    applied: edit.applied,
  };
}

describe('DocumentEditor formatting', () => {
  it('wraps the selection in inline markers and selects the text inside them', () => {
    expect(run('bold', 'a [word] here')).toEqual({ value: 'a **word** here', selected: 'word', applied: true });
    expect(run('italic', '[word]')).toMatchObject({ value: '_word_', selected: 'word' });
    expect(run('strikethrough', '[gone]')).toMatchObject({ value: '~~gone~~' });
    expect(run('code', 'call [fn()] now')).toMatchObject({ value: 'call `fn()` now' });
  });

  it('unwraps text that is already wrapped, inside or around the selection', () => {
    expect(run('bold', 'a **[word]** here')).toEqual({ value: 'a word here', selected: 'word', applied: false });
    expect(run('bold', 'a [**word**] here')).toEqual({ value: 'a word here', selected: 'word', applied: false });
  });

  it('inserts empty markers at a caret, with the caret between them', () => {
    const edit = formatEdit('bold', 'ab', 1, 1, strings);
    expect(applyEdit('ab', edit)).toBe('a****b');
    expect([edit.selectionStart, edit.selectionEnd]).toEqual([3, 3]);
  });

  it('fences code that spans lines', () => {
    expect(run('code', 'x\n[one\ntwo]\ny').value).toBe('x\n```\none\ntwo\n```\ny');
  });

  it('prefixes every selected line, numbering ordered lists, and removes a prefix every line has', () => {
    expect(run('list', '[one\ntwo]').value).toBe('- one\n- two');
    expect(run('orderedList', '[one\ntwo\nthree]').value).toBe('1. one\n2. two\n3. three');
    expect(run('quote', '[said]').value).toBe('> said');
    expect(run('heading', 'Ti|tle').value).toBe('## Title');
    expect(run('heading', '### Ti|tle')).toMatchObject({ value: 'Title', applied: false });
    expect(run('list', '[- one\n- two]')).toMatchObject({ value: 'one\ntwo', applied: false });
  });

  it('keeps a caret on its text when a line gains a prefix', () => {
    const edit = formatEdit('quote', 'hello', 2, 2, strings);
    expect(applyEdit('hello', edit)).toBe('> hello');
    expect(edit.selectionStart).toBe(4);
  });

  it('makes a link of the selection and selects the address; with nothing selected, selects the placeholder text', () => {
    expect(run('link', 'see [docs]')).toMatchObject({ value: 'see [docs](https://)', selected: 'https://' });
    expect(run('link', 'see |')).toMatchObject({ value: 'see [link text](https://)', selected: 'link text' });
  });

  it('counts words and characters', () => {
    expect(countText('')).toEqual({ words: 0, characters: 0 });
    expect(countText('Two words.')).toEqual({ words: 2, characters: 10 });
    expect(countText('## Heading\n\n- item')).toMatchObject({ words: 2 });
  });
});
