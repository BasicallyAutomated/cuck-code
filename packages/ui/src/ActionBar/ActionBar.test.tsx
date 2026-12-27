import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { ActionBar } from './ActionBar.tsx';

afterEach(cleanup);

describe('ActionBar', () => {
  it('is a named group of buttons; an icon-only action is named by its label; More opens the rest', async () => {
    const edit = vi.fn();
    const remove = vi.fn();
    const rename = vi.fn();
    render(
      <ActionBar
        label={t('gallery.agents.sample.actionsFor', { name: 'Linear' })}
        actions={[
          { id: 'edit', label: t('gallery.agents.sample.edit'), icon: 'edit', onSelect: edit },
          { id: 'remove', label: t('gallery.agents.sample.remove'), icon: 'trash', iconOnly: true, onSelect: remove },
        ]}
        overflow={[{ id: 'rename', label: t('gallery.agents.sample.rename'), onSelect: rename }]}
      />,
    );
    const user = userEvent.setup();
    expect(
      screen.getByRole('group', { name: t('gallery.agents.sample.actionsFor', { name: 'Linear' }) }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: t('gallery.agents.sample.edit') }));
    await user.click(screen.getByRole('button', { name: t('gallery.agents.sample.remove') }));
    expect(edit).toHaveBeenCalledOnce();
    expect(remove).toHaveBeenCalledOnce();
    // The real trigger (the Menu loads on demand; its stand-in has no aria-expanded: MoreMenu.test.tsx covers it).
    await user.click(await screen.findByRole('button', { name: t('ui.actionBar.more'), expanded: false }));
    await user.click(await screen.findByRole('menuitem', { name: t('gallery.agents.sample.rename') }));
    expect(rename).toHaveBeenCalledOnce();
  });

  it('renders one button per action, in order; without a label it is not a group', async () => {
    const user = userEvent.setup();
    const save = vi.fn();
    render(
      <ActionBar
        fill
        actions={[
          { id: 'cancel', label: t('gallery.cards.actionBar.cancel'), onSelect: vi.fn() },
          { id: 'save', label: t('gallery.cards.actionBar.save'), onSelect: save, variant: 'primary' },
          { id: 'share', label: t('gallery.cards.actionBar.share'), onSelect: vi.fn(), disabled: true },
        ]}
      />,
    );
    expect(screen.queryByRole('group')).not.toBeInTheDocument();
    const names = screen.getAllByRole('button').map((button) => button.textContent);
    expect(names).toEqual([
      t('gallery.cards.actionBar.cancel'),
      t('gallery.cards.actionBar.save'),
      t('gallery.cards.actionBar.share'),
    ]);
    await user.click(screen.getByRole('button', { name: t('gallery.cards.actionBar.save') }));
    expect(save).toHaveBeenCalledOnce();
    expect(screen.getByRole('button', { name: t('gallery.cards.actionBar.share') })).toBeDisabled();
  });

  it('renders nothing with no actions', () => {
    const { container } = render(<ActionBar label={t('gallery.agents.sample.rows')} actions={[]} />);
    expect(container).toBeEmptyDOMElement();
  });
});
