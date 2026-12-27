import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import type { ToolbarGroupSpec } from '../types.ts';
import { Toolbar } from './Toolbar.tsx';

afterEach(cleanup);

const label = t('gallery.toolbarSpecimen.label');

function groups(onClick: (id: string) => void): ToolbarGroupSpec[] {
  const item = (id: string, key: 'zoomIn' | 'zoomOut' | 'copy' | 'link' | 'regenerate') => ({
    id,
    label: t(`gallery.toolbarSpecimen.${key}`),
    icon: 'copy' as const,
    onClick: () => {
      onClick(id);
    },
  });
  return [
    {
      id: 'zoom',
      label: t('gallery.toolbarSpecimen.zoom'),
      items: [{ ...item('in', 'zoomIn'), pressed: true, shortcut: 'Mod+=' }, item('out', 'zoomOut')],
    },
    {
      id: 'edit',
      label: t('gallery.toolbarSpecimen.edit'),
      items: [item('copy', 'copy'), { ...item('regenerate', 'regenerate'), disabled: true }],
    },
  ];
}

describe('Toolbar', () => {
  it('is a named toolbar of labelled groups with one tab stop; arrows rove across groups', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(<Toolbar label={label} groups={groups(onClick)} />);
    expect(screen.getByRole('toolbar', { name: label })).toHaveAttribute('data-ui', 'toolbar');
    expect(screen.getByRole('group', { name: t('gallery.toolbarSpecimen.edit') })).toBeInTheDocument();
    const zoomIn = screen.getByRole('button', { name: t('gallery.toolbarSpecimen.zoomIn') });
    expect(zoomIn).toHaveAttribute('aria-pressed', 'true');
    expect(zoomIn).toHaveAttribute('aria-keyshortcuts', 'Mod+=');

    await user.tab();
    expect(zoomIn).toHaveFocus();
    await user.keyboard('{ArrowRight}{ArrowRight}');
    const copy = screen.getByRole('button', { name: t('gallery.toolbarSpecimen.copy') });
    expect(copy).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(onClick).toHaveBeenCalledWith('copy');

    // Disabled stays focusable (aria-disabled) and inert.
    await user.keyboard('{ArrowRight}');
    const regenerate = screen.getByRole('button', { name: t('gallery.toolbarSpecimen.regenerate') });
    expect(regenerate).toHaveFocus();
    expect(regenerate).toHaveAttribute('aria-disabled', 'true');
    await user.keyboard('{Enter}');
    expect(onClick).not.toHaveBeenCalledWith('regenerate');

    // One tab stop: Tab leaves the toolbar.
    await user.tab();
    expect(document.body).toHaveFocus();
  });

  it('Home and End jump to the ends', async () => {
    const user = userEvent.setup();
    render(<Toolbar label={label} groups={groups(vi.fn())} />);
    await user.tab();
    await user.keyboard('{End}');
    expect(screen.getByRole('button', { name: t('gallery.toolbarSpecimen.regenerate') })).toHaveFocus();
    await user.keyboard('{Home}');
    expect(screen.getByRole('button', { name: t('gallery.toolbarSpecimen.zoomIn') })).toHaveFocus();
  });
});
