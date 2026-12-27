import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import type { RichTextLinkEditorProps } from '../../types.ts';
import { normalizeLinkHref } from './link.ts';
import { RichTextLinkEditor } from './RichTextLinkEditor.tsx';

afterEach(cleanup);

function Host(props: Omit<RichTextLinkEditorProps, 'anchor' | 'open'>) {
  const anchor = useRef<HTMLSpanElement>(null);
  return (
    <>
      <span ref={anchor}>text</span>
      <RichTextLinkEditor open anchor={anchor} {...props} />
    </>
  );
}

describe('RichTextLinkEditor', () => {
  it('focuses the address, applies with Enter and completes a bare domain', async () => {
    const onApply = vi.fn();
    render(<Host href="" onApply={onApply} onClose={vi.fn()} />);
    const field = await screen.findByRole('textbox', { name: t('ui.richText.link.address') });
    expect(field).toHaveFocus();
    expect(screen.queryByRole('button', { name: t('ui.richText.link.remove') })).toBeNull();
    await userEvent.type(field, 'example.com/a{Enter}');
    expect(onApply).toHaveBeenCalledWith('https://example.com/a');
  });

  it('refuses an unsafe address with an inline error', async () => {
    const onApply = vi.fn();
    render(<Host href="" onApply={onApply} onClose={vi.fn()} />);
    const field = await screen.findByRole('textbox', { name: t('ui.richText.link.address') });
    await userEvent.type(field, 'javascript:alert(1){Enter}');
    expect(onApply).not.toHaveBeenCalled();
    expect(field).toHaveAccessibleDescription(t('ui.richText.link.invalid'));
  });

  it('offers Open and Remove for an existing link', async () => {
    const onOpen = vi.fn();
    const onRemove = vi.fn();
    render(<Host href="https://example.com" onApply={vi.fn()} onOpen={onOpen} onRemove={onRemove} onClose={vi.fn()} />);
    await userEvent.click(await screen.findByRole('button', { name: t('ui.richText.link.open') }));
    expect(onOpen).toHaveBeenCalledWith('https://example.com');
    await userEvent.click(screen.getByRole('button', { name: t('ui.richText.link.remove') }));
    expect(onRemove).toHaveBeenCalledOnce();
  });
});

describe('normalizeLinkHref', () => {
  it.each([
    ['example.com', 'https://example.com'],
    ['someone@example.com', 'mailto:someone@example.com'],
    ['https://example.com/a?b', 'https://example.com/a?b'],
    ['#section', '#section'],
    ['../notes.md', '../notes.md'],
    ['javascript:alert(1)', null],
    ['data:text/html,x', null],
    ['   ', null],
  ])('%s → %s', (input, output) => {
    expect(normalizeLinkHref(input)).toBe(output);
  });
});
