import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import type { CommandPaletteGroup, CommandPaletteItem, CommandPaletteProps } from '../types.ts';
import { CommandPalette } from './CommandPalette.tsx';
import { isSubsequence, matchCommand } from './match.ts';

afterEach(cleanup);

const label = t('gallery.commandPalette.label');

const GROUPS: readonly CommandPaletteGroup[] = [
  {
    id: 'go',
    label: t('gallery.commandPalette.goTo'),
    items: [
      { id: 'chat', title: t('gallery.commandPalette.chat'), icon: 'routeChat' },
      {
        id: 'settings',
        title: t('gallery.commandPalette.settings'),
        shortcut: 'Mod+,',
        keywords: [t('gallery.commandPalette.settingsKeywords')],
      },
    ],
  },
  {
    id: 'actions',
    label: t('gallery.commandPalette.actions'),
    items: [{ id: 'new', title: t('gallery.commandPalette.newChat'), hint: t('gallery.commandPalette.yesterday') }],
  },
];

function Harness(props: Partial<CommandPaletteProps> & { readonly onPick: (item: CommandPaletteItem) => void }) {
  const [open, setOpen] = useState(true);
  return (
    <CommandPalette
      open={open}
      onOpenChange={setOpen}
      label={label}
      groups={GROUPS}
      onSelect={props.onPick}
      {...props}
    />
  );
}

describe('matchCommand (the default filter)', () => {
  const item = (title: string, extra: Partial<CommandPaletteItem> = {}): CommandPaletteItem => ({
    id: title,
    title,
    ...extra,
  });

  it('matches the typed characters in order, ignoring case and accents', () => {
    expect(isSubsequence('nwch', 'new chat')).toBe(true);
    expect(isSubsequence('chn', 'new chat')).toBe(false);
    expect(matchCommand(item('New chat'), 'NWCH')).toBe(true);
    expect(matchCommand(item('Café menu'), 'cafe')).toBe(true);
  });

  it('matches the hint and the keywords, and every word of the query', () => {
    expect(matchCommand(item('Settings', { keywords: ['preferences'] }), 'pref')).toBe(true);
    expect(matchCommand(item('Launch checklist', { hint: 'Yesterday' }), 'launch yest')).toBe(true);
    expect(matchCommand(item('Launch checklist'), 'launch zebra')).toBe(false);
  });
});

describe('CommandPalette', () => {
  it('is a named dialog whose search field (a combobox) has focus, with grouped options', async () => {
    render(<Harness onPick={vi.fn()} />);
    expect(await screen.findByRole('dialog', { name: label })).toHaveAttribute('data-ui', 'command-palette');
    const field = screen.getByRole('combobox', { name: label });
    await waitFor(() => {
      expect(field).toHaveFocus();
    });
    expect(field).toHaveAccessibleDescription(t('ui.commandPalette.instructions'));
    expect(screen.getByRole('group', { name: t('gallery.commandPalette.goTo') })).toBeInTheDocument();
    expect(screen.getAllByRole('option')).toHaveLength(3);
  });

  it('filters as the user types, and Enter runs the first match and closes', async () => {
    const user = userEvent.setup();
    const onPick = vi.fn();
    render(<Harness onPick={onPick} />);
    const field = await screen.findByRole('combobox', { name: label });
    await waitFor(() => {
      expect(field).toHaveFocus();
    });
    await user.keyboard('pref');
    await waitFor(() => {
      expect(screen.getAllByRole('option')).toHaveLength(1);
    });
    expect(screen.queryByRole('group', { name: t('gallery.commandPalette.actions') })).not.toBeInTheDocument();
    await user.keyboard('{Enter}');
    expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ id: 'settings' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
  });

  it('moves the highlight with the arrow keys', async () => {
    const user = userEvent.setup();
    const onPick = vi.fn();
    render(<Harness onPick={onPick} />);
    const field = await screen.findByRole('combobox', { name: label });
    await waitFor(() => {
      expect(field).toHaveFocus();
    });
    await user.keyboard('{ArrowDown}{ArrowDown}{Enter}');
    expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ id: 'new' }));
  });

  it('reports each highlighted command (the app prefetches a destination), and none when nothing matches', async () => {
    const user = userEvent.setup();
    const onHighlight = vi.fn();
    render(<Harness onPick={vi.fn()} onHighlight={onHighlight} />);
    const field = await screen.findByRole('combobox', { name: label });
    await waitFor(() => {
      expect(field).toHaveFocus();
    });
    await user.keyboard('{ArrowDown}');
    await waitFor(() => {
      expect(onHighlight).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'settings' }));
    });
    await user.keyboard('zzzz');
    await waitFor(() => {
      expect(onHighlight).toHaveBeenLastCalledWith(null);
    });
  });

  it('shows the empty state when nothing matches', async () => {
    const user = userEvent.setup();
    render(<Harness onPick={vi.fn()} />);
    const field = await screen.findByRole('combobox', { name: label });
    await waitFor(() => {
      expect(field).toHaveFocus();
    });
    await user.keyboard('zzzz');
    expect(await screen.findByText(t('ui.commandPalette.empty'))).toBeInTheDocument();
    expect(screen.queryAllByRole('option')).toHaveLength(0);
  });

  it('shows the loading state (and no empty state) while an async source fetches', async () => {
    render(<Harness onPick={vi.fn()} groups={[]} loading filter={null} />);
    expect(await screen.findByText(t('ui.commandPalette.loading'))).toBeInTheDocument();
    expect(screen.queryByText(t('ui.commandPalette.empty'))).not.toBeInTheDocument();
  });

  it('with a controlled query and no filter, shows the groups as given and reports typing', async () => {
    const user = userEvent.setup();
    const onQueryChange = vi.fn();
    render(<Harness onPick={vi.fn()} query="" onQueryChange={onQueryChange} filter={null} />);
    const field = await screen.findByRole('combobox', { name: label });
    await waitFor(() => {
      expect(field).toHaveFocus();
    });
    await user.keyboard('z');
    expect(onQueryChange).toHaveBeenCalledWith('z');
    expect(screen.getAllByRole('option')).toHaveLength(3);
  });
});
