import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { AnnouncerRegion } from '../Announcer/Announcer.tsx';
import { resetAnnouncerForTests } from '../Announcer/store.ts';
import { TagInput } from './TagInput.tsx';

beforeEach(resetAnnouncerForTests);
afterEach(cleanup);

const label = t('gallery.inputs.tags.label');

function Controlled({ initial = [], max }: { readonly initial?: readonly string[]; readonly max?: number }) {
  const [value, setValue] = useState<readonly string[]>(initial);
  return (
    <>
      <AnnouncerRegion />
      <TagInput label={label} value={value} onChange={setValue} {...(max === undefined ? {} : { max })} />
    </>
  );
}

const chips = (): string[] =>
  within(screen.getByRole('list', { name: t('ui.tagInput.list') }))
    .getAllByRole('listitem')
    .map((item) => item.textContent);

describe('TagInput', () => {
  it('adds on Enter and on a comma (a pasted list adds every part), and announces each', async () => {
    const user = userEvent.setup();
    render(<Controlled />);
    const input = screen.getByRole('textbox', { name: label });
    await user.type(input, 'urgent{Enter}');
    expect(chips()).toEqual(['urgent']);
    expect(input).toHaveValue('');
    expect(screen.getByRole('status')).toHaveTextContent(t('ui.tagInput.added', { label: 'urgent' }));
    await user.type(input, 'billing,');
    expect(chips()).toEqual(['urgent', 'billing']);
    await user.click(input);
    await user.paste('a, b, c');
    expect(chips()).toEqual(['urgent', 'billing', 'a', 'b']);
    expect(input).toHaveValue('c');
  });

  it('ignores a duplicate and keeps it in the input', async () => {
    const user = userEvent.setup();
    render(<Controlled initial={['urgent']} />);
    const input = screen.getByRole('textbox', { name: label });
    await user.type(input, 'urgent{Enter}');
    expect(chips()).toEqual(['urgent']);
    expect(input).toHaveValue('urgent');
    expect(screen.getByRole('status')).toHaveTextContent(t('ui.tagInput.duplicate', { label: 'urgent' }));
  });

  it('stops at max', async () => {
    const user = userEvent.setup();
    render(<Controlled initial={['a']} max={1} />);
    await user.type(screen.getByRole('textbox', { name: label }), 'b{Enter}');
    expect(chips()).toEqual(['a']);
  });

  it('Backspace in the empty input removes the last chip; a chip button removes its own and refocuses the input', async () => {
    const user = userEvent.setup();
    render(<Controlled initial={['a', 'b', 'c']} />);
    const input = screen.getByRole('textbox', { name: label });
    await user.click(input);
    await user.keyboard('{Backspace}');
    expect(chips()).toEqual(['a', 'b']);
    await user.click(screen.getByRole('button', { name: t('ui.chip.remove', { label: 'a' }) }));
    expect(chips()).toEqual(['b']);
    expect(input).toHaveFocus();
    act(() => undefined);
    expect(screen.getByRole('status')).toHaveTextContent(t('ui.tagInput.removed', { label: 'a' }));
  });
});
