import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useMemo, useRef, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import type { MentionCandidate } from '../../types.ts';
import { TextArea } from '../../TextArea/TextArea.tsx';
import { applyMention, findMentionQuery, useMentionSuggest, type MentionQuery } from './mention.ts';
import { MentionSuggest } from './MentionSuggest.tsx';

afterEach(cleanup);

const PEOPLE: readonly MentionCandidate[] = [
  { id: 'r', name: t('gallery.chatKit.people.robin'), handle: t('gallery.chatKit.handles.robin') },
  { id: 's', name: t('gallery.chatKit.people.sam'), handle: t('gallery.chatKit.handles.sam') },
];

describe('findMentionQuery / applyMention', () => {
  it('finds the @query before the caret, at the start or after a space, without spaces in it', () => {
    expect(findMentionQuery('@', 1)).toEqual({ query: '', start: 0, end: 1 });
    expect(findMentionQuery('hi @ro', 6)).toEqual({ query: 'ro', start: 3, end: 6 });
    expect(findMentionQuery('(@ro', 4)).toEqual({ query: 'ro', start: 1, end: 4 });
    expect(findMentionQuery('mail a@b.c', 10)).toBeNull();
    expect(findMentionQuery('@ro bin', 7)).toBeNull();
    expect(findMentionQuery('no mention', 10)).toBeNull();
  });

  it('replaces the query with the handle and a space, and puts the caret after it', () => {
    const text = 'hi @ro and more';
    const mention = findMentionQuery(text, 6);
    if (mention === null) throw new Error('no mention');
    expect(applyMention(text, mention, 'robin')).toEqual({ text: 'hi @robin  and more', caret: 10 });
  });
});

function Harness({ onPick }: { readonly onPick: (candidate: MentionCandidate) => void }) {
  const [text, setText] = useState('');
  const [mention, setMention] = useState<MentionQuery | null>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const candidates = useMemo(
    () => (mention === null ? [] : PEOPLE.filter((person) => person.handle.startsWith(mention.query))),
    [mention],
  );
  const pick = (candidate: MentionCandidate) => {
    onPick(candidate);
    if (mention !== null) setText(applyMention(text, mention, candidate.handle).text);
    setMention(null);
  };
  const close = () => {
    setMention(null);
  };
  const suggest = useMentionSuggest({ open: mention !== null, candidates, onSelect: pick, onClose: close });
  return (
    <>
      <TextArea
        ref={field}
        label={t('gallery.chatKit.mentionField')}
        value={text}
        onChange={(value) => {
          setText(value);
          setMention(findMentionQuery(value, value.length));
        }}
        onKeyDown={suggest.onKeyDown}
        {...suggest.fieldProps}
      />
      <MentionSuggest
        open={mention !== null}
        candidates={candidates}
        activeIndex={suggest.activeIndex}
        listId={suggest.listId}
        onSelect={pick}
        onClose={close}
        anchor={field}
      />
    </>
  );
}

describe('MentionSuggest', () => {
  it('opens on @ as the field’s listbox; focus stays in the field and the active option follows the arrows', async () => {
    render(<Harness onPick={vi.fn()} />);
    const field = screen.getByRole('textbox', { name: t('gallery.chatKit.mentionField') });
    await userEvent.type(field, '@');
    const list = await screen.findByRole('listbox', { name: t('ui.chat.mention.label') });
    const options = screen.getAllByRole('option');
    expect(options).toHaveLength(2);
    expect(field).toHaveFocus();
    expect(field).toHaveAttribute('aria-controls', list.id);
    expect(field).toHaveAttribute('aria-autocomplete', 'list');
    expect(field).toHaveAttribute('aria-activedescendant', options[0]?.id);
    expect(options[0]).toHaveAttribute('aria-selected', 'true');
    await userEvent.keyboard('{ArrowDown}');
    expect(field).toHaveAttribute('aria-activedescendant', options[1]?.id);
    await userEvent.keyboard('{ArrowDown}');
    expect(field).toHaveAttribute('aria-activedescendant', options[0]?.id);
    await userEvent.keyboard('{ArrowUp}');
    expect(field).toHaveAttribute('aria-activedescendant', options[1]?.id);
    expect(options[1]).toHaveTextContent(t('ui.chat.mention.handle', { handle: t('gallery.chatKit.handles.sam') }));
  });

  it('Enter picks the active person into the text; Escape closes without picking', async () => {
    const onPick = vi.fn();
    render(<Harness onPick={onPick} />);
    const field = screen.getByRole('textbox');
    await userEvent.type(field, 'hi @ro');
    await screen.findByRole('listbox');
    await userEvent.keyboard('{Enter}');
    expect(onPick).toHaveBeenCalledWith(PEOPLE[0]);
    expect(field).toHaveValue(`hi @${t('gallery.chatKit.handles.robin')} `);
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(field).not.toHaveAttribute('aria-activedescendant');
    await userEvent.type(field, '@');
    await screen.findByRole('listbox');
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(onPick).toHaveBeenCalledOnce();
  });

  it('a pointer picks without taking focus from the field', async () => {
    const onPick = vi.fn();
    render(<Harness onPick={onPick} />);
    const field = screen.getByRole('textbox');
    await userEvent.type(field, '@s');
    await userEvent.click(await screen.findByRole('option'));
    expect(onPick).toHaveBeenCalledWith(PEOPLE[1]);
    expect(field).toHaveFocus();
  });

  it('says when no one matches', async () => {
    render(<Harness onPick={vi.fn()} />);
    await userEvent.type(screen.getByRole('textbox'), '@zz');
    expect(await screen.findByText(t('ui.chat.mention.empty'))).toBeInTheDocument();
  });
});
