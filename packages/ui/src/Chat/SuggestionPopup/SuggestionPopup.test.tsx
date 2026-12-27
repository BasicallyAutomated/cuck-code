import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useRef, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { TextArea } from '../../TextArea/TextArea.tsx';
import { suggestionOptionId, useSuggestionList } from './suggestion.ts';
import { SuggestionPopup } from './SuggestionPopup.tsx';

afterEach(cleanup);

const OPTIONS = ['launch', 'research', 'design'] as const;

function Harness({ onPick }: { readonly onPick: (index: number) => void }) {
  const [open, setOpen] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const list = useSuggestionList({
    open,
    count: OPTIONS.length,
    onSelect: (index) => {
      onPick(index);
      setOpen(false);
    },
    onClose: () => {
      setOpen(false);
    },
  });
  return (
    <>
      <TextArea
        ref={field}
        label={t('gallery.chatKit.suggestionPopup.field')}
        value=""
        onChange={() => {
          setOpen(true);
        }}
        onKeyDown={list.onKeyDown}
        {...list.fieldProps}
      />
      <SuggestionPopup
        open={open}
        listId={list.listId}
        activeIndex={list.activeIndex}
        label={t('gallery.chatKit.suggestionPopup.label')}
        options={OPTIONS.map((name) => ({ id: name, content: name }))}
        onSelect={(index) => {
          onPick(index);
          setOpen(false);
        }}
        onClose={() => {
          setOpen(false);
        }}
        anchor={field}
        emptyText={t('gallery.chatKit.suggestionPopup.empty')}
      />
    </>
  );
}

describe('SuggestionPopup + useSuggestionList', () => {
  it('points the field at the highlighted option, wraps with the arrows and picks with Tab', async () => {
    const pick = vi.fn();
    render(<Harness onPick={pick} />);
    const user = userEvent.setup();
    const field = screen.getByRole('textbox');
    await user.type(field, '#');
    const list = await screen.findByRole('listbox', { name: t('gallery.chatKit.suggestionPopup.label') });
    expect(field).toHaveAttribute('aria-activedescendant', suggestionOptionId(list.id, 0));
    await user.keyboard('{ArrowUp}');
    expect(field).toHaveAttribute('aria-activedescendant', suggestionOptionId(list.id, 2));
    await user.keyboard('{Tab}');
    expect(pick).toHaveBeenCalledWith(2);
    expect(field).toHaveFocus();
  });

  it('picks with a pointer without taking focus from the field', async () => {
    const pick = vi.fn();
    render(<Harness onPick={pick} />);
    const user = userEvent.setup();
    await user.type(screen.getByRole('textbox'), '#');
    await user.click(await screen.findByRole('option', { name: 'research' }));
    expect(pick).toHaveBeenCalledWith(1);
    expect(screen.getByRole('textbox')).toHaveFocus();
  });
});
