import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { richTextToolbar } from '../RichTextEditor/commands.ts';
import { RichTextToolbar } from './RichTextToolbar.tsx';

afterEach(cleanup);

const label = t('ui.richText.toolbar');

describe('RichTextToolbar', () => {
  it('draws registry items as a named toolbar, grouped in order, with state and shortcuts', () => {
    const items = richTextToolbar().filter((item) => item.group === 'text' || item.group === 'blocks');
    render(
      <RichTextToolbar
        label={label}
        items={items}
        state={{ bold: { pressed: true }, italic: { pressed: false }, link: { disabled: true } }}
        onRun={vi.fn()}
      />,
    );
    const toolbar = screen.getByRole('toolbar', { name: label });
    const groups = within(toolbar).getAllByRole('group');
    expect(groups.map((group) => group.getAttribute('aria-label'))).toEqual([
      t('ui.richText.group.text'),
      t('ui.richText.group.blocks'),
    ]);
    const bold = within(toolbar).getByRole('button', { name: t('ui.richText.item.bold') });
    expect(bold).toHaveAttribute('aria-pressed', 'true');
    expect(bold).toHaveAttribute('aria-keyshortcuts', expect.stringMatching(/^(Control|Meta)\+B$/));
    expect(within(toolbar).getByRole('button', { name: t('ui.richText.item.italic') })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    expect(within(toolbar).getByRole('button', { name: t('ui.richText.item.link') })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
  });

  it('runs an item when pressed, and hands Escape back', async () => {
    const onRun = vi.fn();
    const onEscape = vi.fn();
    const items = richTextToolbar().filter((item) => item.id === 'bold' || item.id === 'italic');
    render(<RichTextToolbar label={label} items={items} onRun={onRun} onEscape={onEscape} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: t('ui.richText.item.italic') }));
    expect(onRun).toHaveBeenCalledWith(expect.objectContaining({ id: 'italic' }));
    await user.keyboard('{Escape}');
    expect(onEscape).toHaveBeenCalledOnce();
  });

  it('names a custom group by its groupLabel', () => {
    const custom = {
      id: 'stamp',
      group: 'stamps',
      groupLabel: t('ui.richText.group.insert'),
      label: t('ui.richText.item.horizontalRule'),
      icon: 'divider' as const,
      run: vi.fn(),
    };
    render(<RichTextToolbar label={label} items={[custom]} onRun={vi.fn()} />);
    expect(screen.getByRole('group', { name: t('ui.richText.group.insert') })).toBeInTheDocument();
  });
});
