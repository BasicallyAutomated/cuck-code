import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useMemo, useRef, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import type { PromptCandidate } from '@cuckcode/ui/internal/types.ts';
import { TextArea } from '@cuckcode/ui/internal/TextArea/TextArea.tsx';
import { applyPrompt, findSlashQuery, usePromptSuggest, type SlashQuery } from './prompt.ts';
import { PromptSuggest } from './PromptSuggest.tsx';

afterEach(cleanup);

const PROMPTS: readonly PromptCandidate[] = [
  {
    id: 'sum',
    title: t('gallery.chatKit.promptSuggest.prompts.summarize.title'),
    preview: t('gallery.chatKit.promptSuggest.prompts.summarize.body'),
  },
  {
    id: 'tone',
    title: t('gallery.chatKit.promptSuggest.prompts.tone.title'),
    preview: t('gallery.chatKit.promptSuggest.prompts.tone.body'),
  },
];

describe('findSlashQuery / applyPrompt', () => {
  it('finds a /query at the start or after whitespace, never inside a word or with spaces', () => {
    expect(findSlashQuery('/', 1)).toEqual({ query: '', start: 0, end: 1 });
    expect(findSlashQuery('hi /su', 6)).toEqual({ query: 'su', start: 3, end: 6 });
    expect(findSlashQuery('line\n/su', 8)).toEqual({ query: 'su', start: 5, end: 8 });
    expect(findSlashQuery('and/or', 6)).toBeNull();
    expect(findSlashQuery('/su m', 5)).toBeNull();
    expect(findSlashQuery(`/${'x'.repeat(41)}`, 42)).toBeNull();
  });

  it('replaces the query with the prompt and puts the caret after it', () => {
    const slash = findSlashQuery('hi /su!', 6);
    if (slash === null) throw new Error('no query');
    expect(applyPrompt('hi /su!', slash, 'BODY')).toEqual({ text: 'hi BODY!', caret: 7 });
  });
});

function Harness({ onPick }: { readonly onPick: (candidate: PromptCandidate) => void }) {
  const [text, setText] = useState('');
  const [slash, setSlash] = useState<SlashQuery | null>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const candidates = useMemo(
    () => (slash === null ? [] : PROMPTS.filter((prompt) => prompt.title.toLowerCase().includes(slash.query))),
    [slash],
  );
  const close = () => {
    setSlash(null);
  };
  const pick = (candidate: PromptCandidate) => {
    onPick(candidate);
    if (slash !== null) setText(applyPrompt(text, slash, candidate.preview).text);
    setSlash(null);
  };
  const suggest = usePromptSuggest({ open: slash !== null, candidates, onSelect: pick, onClose: close });
  return (
    <>
      <TextArea
        ref={field}
        label={t('gallery.chatKit.promptSuggest.field')}
        value={text}
        onChange={(value) => {
          setText(value);
          setSlash(findSlashQuery(value, field.current?.selectionEnd ?? value.length));
        }}
        onKeyDown={suggest.onKeyDown}
        {...suggest.fieldProps}
      />
      <PromptSuggest
        open={slash !== null}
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

describe('PromptSuggest', () => {
  it('opens on "/", keeps focus in the field, moves with the arrows and inserts the pick with Enter', async () => {
    const pick = vi.fn();
    render(<Harness onPick={pick} />);
    const user = userEvent.setup();
    const field = screen.getByRole('textbox', { name: t('gallery.chatKit.promptSuggest.field') });
    await user.type(field, '/');
    const list = await screen.findByRole('listbox', { name: t('ui.chat.promptSuggest.label') });
    expect(list).toBeInTheDocument();
    expect(field).toHaveFocus();
    expect(field).toHaveAttribute('aria-controls', list.id);
    await user.keyboard('{ArrowDown}{Enter}');
    expect(pick).toHaveBeenCalledWith(PROMPTS[1]);
    expect(field).toHaveValue(PROMPTS[1]?.preview);
  });

  it('says when nothing matches, and Escape closes it', async () => {
    render(<Harness onPick={vi.fn()} />);
    const user = userEvent.setup();
    await user.type(screen.getByRole('textbox'), '/zzz');
    expect(await screen.findByText(t('ui.chat.promptSuggest.empty'))).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByText(t('ui.chat.promptSuggest.empty'))).toBeNull();
  });
});
