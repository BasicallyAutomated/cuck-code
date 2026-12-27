import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { Button } from '../Button/Button.tsx';
import type { MenuItemSpec } from '../types.ts';
import { ContextMenu } from './ContextMenu.tsx';

afterEach(cleanup);

const label = t('gallery.contextMenu.label');
const file = t('gallery.contextMenu.file');

function items(onSelect: (id: string) => void): MenuItemSpec[] {
  return [
    {
      id: 'open',
      label: t('gallery.contextMenu.open'),
      onSelect: () => {
        onSelect('open');
      },
    },
    { id: 'sep', separator: true },
    {
      id: 'delete',
      label: t('gallery.contextMenu.delete'),
      danger: true,
      onSelect: () => {
        onSelect('delete');
      },
    },
  ];
}

describe('ContextMenu', () => {
  it('opens on a right click with Menu’s items, named by its label', async () => {
    const onSelect = vi.fn();
    render(
      <ContextMenu label={label} items={items(onSelect)}>
        <Button>{file}</Button>
      </ContextMenu>,
    );
    fireEvent.contextMenu(screen.getByRole('button', { name: file }), { clientX: 10, clientY: 10 });
    const menu = await screen.findByRole('menu', { name: label });
    expect(menu).toHaveAttribute('data-ui', 'context-menu');
    for (const item of screen.getAllByRole('menuitem')) expect(item).toHaveAttribute('data-ui', 'menu-item');
    await userEvent.click(screen.getByRole('menuitem', { name: t('gallery.contextMenu.delete') }));
    expect(onSelect).toHaveBeenCalledWith('delete');
  });

  it.each([
    ['Shift+F10', '{Shift>}{F10}{/Shift}'],
    ['the Menu key', '{ContextMenu}'],
  ])('opens from %s on focused content, and Escape returns focus there', async (_name, keys) => {
    const user = userEvent.setup();
    render(
      <ContextMenu label={label} items={items(vi.fn())}>
        <Button>{file}</Button>
      </ContextMenu>,
    );
    const target = screen.getByRole('button', { name: file });
    target.focus();
    await user.keyboard(keys);
    await screen.findByRole('menu', { name: label });
    await waitFor(() => {
      expect(screen.getByRole('menuitem', { name: t('gallery.contextMenu.open') })).toHaveFocus();
    });
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    });
    expect(target).toHaveFocus();
  });

  it('does nothing when disabled', async () => {
    const user = userEvent.setup();
    render(
      <ContextMenu label={label} items={items(vi.fn())} disabled>
        <Button>{file}</Button>
      </ContextMenu>,
    );
    screen.getByRole('button', { name: file }).focus();
    await user.keyboard('{Shift>}{F10}{/Shift}');
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  it.each([
    ['no items', [] as MenuItemSpec[]],
    ['separators only', [{ id: 'sep', separator: true }] as MenuItemSpec[]],
  ])('never shows an empty popup (%s), and still takes the right click', async (_name, empty) => {
    render(
      <ContextMenu label={label} items={empty}>
        <Button>{file}</Button>
      </ContextMenu>,
    );
    const notCancelled = fireEvent.contextMenu(screen.getByRole('button', { name: file }), { clientX: 5, clientY: 5 });
    expect(notCancelled).toBe(false);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  it('opens with the items the right-clicked target chose in the same event', async () => {
    function PerTarget() {
      const [target, setTarget] = useState<string | null>(null);
      const perTarget: MenuItemSpec[] =
        target === 'with' ? [{ id: 'act', label: t('gallery.contextMenu.open'), onSelect: () => undefined }] : [];
      return (
        <ContextMenu label={label} items={perTarget}>
          <div>
            {/* eslint-disable-next-line jsx-a11y-x/no-static-element-interactions -- a test target for a right-click only */}
            <span
              data-testid="row"
              onContextMenu={() => {
                setTarget('with');
              }}
            >
              {file}
            </span>
            {/* eslint-disable-next-line jsx-a11y-x/no-static-element-interactions -- a test target for a right-click only */}
            <span
              data-testid="blank"
              onContextMenu={() => {
                setTarget(null);
              }}
            >
              {label}
            </span>
          </div>
        </ContextMenu>
      );
    }
    render(<PerTarget />);
    fireEvent.contextMenu(screen.getByTestId('blank'), { clientX: 5, clientY: 5 });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    fireEvent.contextMenu(screen.getByTestId('row'), { clientX: 5, clientY: 5 });
    expect(await screen.findByRole('menuitem', { name: t('gallery.contextMenu.open') })).toBeInTheDocument();
  });

  it('a nested ContextMenu takes Shift+F10 alone: the outer one does not open too', async () => {
    const user = userEvent.setup();
    const outer = vi.fn();
    render(
      <ContextMenu label={t('gallery.contextMenu.delete')} items={items(outer)}>
        <ContextMenu label={label} items={items(vi.fn())}>
          <Button>{file}</Button>
        </ContextMenu>
      </ContextMenu>,
    );
    screen.getByRole('button', { name: file }).focus();
    await user.keyboard('{Shift>}{F10}{/Shift}');
    expect(await screen.findByRole('menu', { name: label })).toBeInTheDocument();
    expect(screen.queryByRole('menu', { name: t('gallery.contextMenu.delete') })).not.toBeInTheDocument();
  });
});
