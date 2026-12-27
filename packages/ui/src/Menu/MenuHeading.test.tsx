/**
 * A menu's group headings (a `MenuItemSpec` separator with `heading`, accounts phase 5d: the account switcher's AutoHUB
 * headings): each heading names a `role="group"` holding the items after it, up to the next separator; items before
 * any heading are in no group; the heading is never an item (arrows pass it by, it cannot be chosen); a context menu of
 * headings only never shows.
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { Button } from '../Button/Button.tsx';
import { ContextMenu } from '../ContextMenu/ContextMenu.tsx';
import type { MenuItemSpec } from '../types.ts';
import { Menu } from './Menu.tsx';

afterEach(cleanup);

const label = t('gallery.overlays.menuTextLabel');
const DATE = t('gallery.overlays.menuGroupDate');
const NAME = t('gallery.overlays.menuGroupName');

function items(onSelect: (id: string) => void): MenuItemSpec[] {
  const item = (id: string, text: ReturnType<typeof t>): MenuItemSpec => ({
    id,
    label: text,
    onSelect: () => {
      onSelect(id);
    },
  });
  return [
    item('rename', t('gallery.overlays.menuRename')),
    { id: 'by-date', separator: true, heading: DATE },
    item('newest', t('gallery.overlays.menuNewest')),
    item('oldest', t('gallery.overlays.menuOldest')),
    { id: 'by-name', separator: true, heading: NAME },
    item('a-to-z', t('gallery.overlays.menuAtoZ')),
    { id: 'sep', separator: true },
    item('delete', t('gallery.overlays.menuDelete')),
  ];
}

const names = (scope: HTMLElement): string[] =>
  within(scope)
    .getAllByRole('menuitem')
    .map((element) => element.textContent);

describe('a menu’s group headings', () => {
  it('each names a group of the items after it, up to the next heading or separator', async () => {
    const user = userEvent.setup();
    render(<Menu label={label} items={items(vi.fn())} />);
    await user.click(screen.getByRole('button', { name: label }));
    const menu = await screen.findByRole('menu');
    const date = within(menu).getByRole('group', { name: DATE });
    const name = within(menu).getByRole('group', { name: NAME });
    expect(names(date)).toEqual([t('gallery.overlays.menuNewest'), t('gallery.overlays.menuOldest')]);
    // The separator ends the last group: Delete is in none, nor is Rename before the first heading.
    expect(names(name)).toEqual([t('gallery.overlays.menuAtoZ')]);
    expect(within(menu).getAllByRole('group')).toHaveLength(2);
    for (const outside of [t('gallery.overlays.menuRename'), t('gallery.overlays.menuDelete')]) {
      expect(within(menu).getByRole('menuitem', { name: outside }).closest('[role="group"]')).toBeNull();
    }
    // Every item is still in the menu's one list, in order.
    expect(names(menu)).toEqual([
      t('gallery.overlays.menuRename'),
      t('gallery.overlays.menuNewest'),
      t('gallery.overlays.menuOldest'),
      t('gallery.overlays.menuAtoZ'),
      t('gallery.overlays.menuDelete'),
    ]);
  });

  it('is words, never an item: arrows pass it by and it cannot be chosen', async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    render(<Menu label={label} items={items(onSelect)} />);
    const trigger = screen.getByRole('button', { name: label });
    await user.tab();
    expect(trigger).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    const menu = await screen.findByRole('menu');
    const rename = within(menu).getByRole('menuitem', { name: t('gallery.overlays.menuRename') });
    await waitFor(() => {
      expect(rename).toHaveFocus();
    });
    expect(within(menu).queryByRole('menuitem', { name: DATE })).toBeNull();
    // Down from Rename lands on Newest first, past the Date heading; on from Oldest first, past Name, to A to Z.
    await user.keyboard('{ArrowDown}');
    expect(within(menu).getByRole('menuitem', { name: t('gallery.overlays.menuNewest') })).toHaveFocus();
    await user.keyboard('{ArrowDown}{ArrowDown}');
    expect(within(menu).getByRole('menuitem', { name: t('gallery.overlays.menuAtoZ') })).toHaveFocus();
    // Clicking a heading chooses nothing and leaves the menu open.
    await user.click(within(menu).getByText(NAME));
    expect(onSelect).not.toHaveBeenCalled();
    expect(screen.getByRole('menu')).toBeInTheDocument();
  });

  it('a context menu of headings and separators only never shows', async () => {
    const file = t('gallery.contextMenu.file');
    render(
      <ContextMenu
        label={t('gallery.contextMenu.label')}
        items={[
          { id: 'by-date', separator: true, heading: DATE },
          { id: 'sep', separator: true },
        ]}
      >
        <Button>{file}</Button>
      </ContextMenu>,
    );
    fireEvent.contextMenu(screen.getByRole('button', { name: file }), { clientX: 5, clientY: 5 });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });
});
