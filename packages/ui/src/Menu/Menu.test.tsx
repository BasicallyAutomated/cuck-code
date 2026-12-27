import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import type { MenuItemSpec } from '../types.ts';
import { Menu } from './Menu.tsx';

afterEach(cleanup);

const label = t('gallery.overlays.menuLabel');

function items(onSelect: (id: string) => void): MenuItemSpec[] {
  return [
    {
      id: 'chat',
      label: t('gallery.overlays.menuRename'),
      icon: 'newChat',
      onSelect: () => {
        onSelect('chat');
      },
    },
    {
      id: 'library',
      label: t('gallery.overlays.menuArchive'),
      onSelect: () => {
        onSelect('library');
      },
      disabled: true,
    },
    { id: 'sep', separator: true },
    {
      id: 'settings',
      label: t('gallery.overlays.menuDelete'),
      onSelect: () => {
        onSelect('settings');
      },
      danger: true,
    },
  ];
}

describe('Menu', () => {
  it('opens from the keyboard, moves with arrows and selects with Enter (disabled items focus but do nothing)', async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    render(<Menu label={label} items={items(onSelect)} />);
    const trigger = screen.getByRole('button', { name: label });
    expect(trigger).toHaveAttribute('aria-haspopup', 'menu');

    await user.tab();
    expect(trigger).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    const menu = await screen.findByRole('menu');
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    const chat = screen.getByRole('menuitem', { name: t('gallery.overlays.menuRename') });
    await waitFor(() => {
      expect(chat).toHaveFocus();
    });
    expect(menu).toContainElement(chat);
    // Every item is a library Pressable.
    for (const item of screen.getAllByRole('menuitem')) expect(item).toHaveAttribute('data-ui', 'menu-item');

    // APG: disabled items stay focusable (so they are discoverable) but cannot be activated.
    await user.keyboard('{ArrowDown}');
    const library = screen.getByRole('menuitem', { name: t('gallery.overlays.menuArchive') });
    expect(library).toHaveFocus();
    expect(library).toHaveAttribute('aria-disabled', 'true');
    await user.keyboard('{Enter}');
    expect(onSelect).not.toHaveBeenCalled();

    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('menuitem', { name: t('gallery.overlays.menuDelete') })).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(onSelect).toHaveBeenCalledWith('settings');
    await waitFor(() => {
      expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    });
    expect(trigger).toHaveFocus();
  });

  it('Escape closes without selecting and returns focus to the trigger', async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    render(<Menu label={label} icon="more" items={items(onSelect)} />);
    const trigger = screen.getByRole('button', { name: label });
    await user.click(trigger);
    await screen.findByRole('menu');
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    });
    expect(onSelect).not.toHaveBeenCalled();
    expect(trigger).toHaveFocus();
  });

  it('a `checked` item is a setting: menuitemcheckbox, ticked while on, and selecting it closes the menu', async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    const pinned = t('gallery.overlays.menuPinned');
    const setting = (checked: boolean): MenuItemSpec[] => [
      ...items(onSelect),
      {
        id: 'pinned',
        label: pinned,
        icon: 'pin',
        checked,
        onSelect: () => {
          onSelect('pinned');
        },
      },
    ];
    const { rerender } = render(<Menu label={label} items={setting(false)} />);
    await user.click(screen.getByRole('button', { name: label }));
    const off = await screen.findByRole('menuitemcheckbox', { name: pinned });
    expect(off).toHaveAttribute('aria-checked', 'false');
    expect(off).toHaveAttribute('data-ui', 'menu-item');
    expect(off.querySelector('[class*="item-check"] svg')).toBeNull();
    // Negative control: an action is a plain menuitem, with no checked state.
    const action = screen.getByRole('menuitem', { name: t('gallery.overlays.menuRename') });
    expect(action).not.toHaveAttribute('aria-checked');
    await user.click(off);
    expect(onSelect).toHaveBeenCalledWith('pinned');
    await waitFor(() => {
      expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    });

    // On: ticked (the value is the caller's: the item never flips itself).
    rerender(<Menu label={label} items={setting(true)} />);
    await user.click(screen.getByRole('button', { name: label }));
    const on = await screen.findByRole('menuitemcheckbox', { name: pinned });
    expect(on).toHaveAttribute('aria-checked', 'true');
    expect(on.querySelector('[class*="item-check"] svg')).not.toBeNull();
  });
  it('an item that takes its own trigger away (the row it was on): focus goes to the nearest place still there, never <body>', async () => {
    const user = userEvent.setup();
    // A list (focusable, as a feed is) whose row holds the menu; the item removes that row, as a regenerate does.
    function Rows() {
      const [shown, setShown] = useState(true);
      const remove: MenuItemSpec[] = [
        {
          id: 'remove',
          label: t('gallery.overlays.menuDelete'),
          onSelect: () => {
            setShown(false);
          },
        },
      ];
      return (
        <div role="feed" aria-label="rows" tabIndex={-1}>
          {shown ? (
            <article tabIndex={-1}>
              <Menu label={label} icon="more" items={remove} />
            </article>
          ) : null}
        </div>
      );
    }
    render(<Rows />);
    await user.click(screen.getByRole('button', { name: label }));
    await user.click(await screen.findByRole('menuitem', { name: t('gallery.overlays.menuDelete') }));
    await waitFor(() => {
      expect(screen.queryByRole('menu')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: label })).not.toBeInTheDocument();
    });
    await waitFor(() => {
      expect(screen.getByRole('feed', { name: 'rows' })).toHaveFocus();
    });
  });
});
