/** The settings dialog's URL state (`?settings`) and the account helpers. */
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { initialsOf } from '../../../src/app/shell/account/local-person.ts';
import { useSettingsDialog, type SettingsDialogControl } from '../../../src/app/shell/settings-dialog.ts';

afterEach(cleanup);

function setup(initial: string) {
  const seen: { control?: SettingsDialogControl } = {};
  function Probe() {
    seen.control = useSettingsDialog();
    return <span>{seen.control.open ? 'open' : 'closed'}</span>;
  }
  const router = createMemoryRouter([{ path: '*', Component: Probe }], { initialEntries: [initial] });
  render(<RouterProvider router={router} />);
  const control = (): SettingsDialogControl => {
    if (!seen.control) throw new Error('not rendered');
    return seen.control;
  };
  return { router, control };
}

describe('useSettingsDialog', () => {
  it('opens with a pushed `?settings` entry that closing pops (Back closes it too)', async () => {
    const { router, control } = setup('/any-page?view=test');
    expect(screen.getByText('closed')).toBeInTheDocument();
    act(() => {
      control().show();
    });
    expect(await screen.findByText('open')).toBeInTheDocument();
    expect(router.state.location.search).toBe('?view=test&settings');
    act(() => {
      control().close();
    });
    expect(await screen.findByText('closed')).toBeInTheDocument();
    expect(router.state.location.search).toBe('?view=test');
    expect(router.state.historyAction).toBe('POP');
  });

  it('opens its start when handed something that is not an address (a click event)', async () => {
    const { router, control } = setup('/chat');
    act(() => {
      (control().show as (value: unknown) => void)(new MouseEvent('click'));
    });
    expect(await screen.findByText('open')).toBeInTheDocument();
    expect(router.state.location.search).toBe('?settings');
  });

  it('closes a dialog that arrived with the URL by replacing the entry', async () => {
    const { router, control } = setup('/chat?settings');
    expect(screen.getByText('open')).toBeInTheDocument();
    act(() => {
      control().close();
    });
    expect(await screen.findByText('closed')).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/chat');
    expect(router.state.location.search).toBe('');
    expect(router.state.historyAction).toBe('REPLACE');
  });
});

describe('useSettingsDialog pages', () => {
  it('a phone’s group pages are history entries: Back walks them, Close pops them all', async () => {
    const { router, control } = setup('/chat');
    act(() => {
      control().show();
    });
    expect(await screen.findByText('open')).toBeInTheDocument();
    act(() => {
      control().go('connections', 'push');
    });
    expect(router.state.location.search).toBe('?settings=connections');
    expect(control().address).toBe('connections');
    act(() => {
      control().back();
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(router.state.location.search).toBe('?settings');
    act(() => {
      control().go('ai/workbench-myAccounts', 'push');
    });
    // Readable: the address keeps its slash.
    expect(router.state.location.search).toBe('?settings=ai/workbench-myAccounts');
    act(() => {
      control().close();
    });
    expect(await screen.findByText('closed')).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/chat');
    expect(router.state.location.search).toBe('');
  });

  it('moves between groups in place beside the navigation, so Back still closes', async () => {
    const { router, control } = setup('/chat');
    act(() => {
      control().show('general');
    });
    expect(await screen.findByText('open')).toBeInTheDocument();
    act(() => {
      control().go('privacy', 'replace');
    });
    expect(router.state.location.search).toBe('?settings=privacy');
    act(() => {
      control().close();
    });
    expect(await screen.findByText('closed')).toBeInTheDocument();
    expect(router.state.location.search).toBe('');
  });

  it('Back on a page that arrived with the URL goes to the start, never out of the dialog', async () => {
    const { router, control } = setup('/chat?settings=machines');
    act(() => {
      control().back();
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(router.state.location.search).toBe('?settings');
    expect(screen.getByText('open')).toBeInTheDocument();
  });
});

describe('initialsOf', () => {
  it('takes the first and last word, by character', () => {
    expect(initialsOf('Robin Ashby')).toBe('RA');
    expect(initialsOf('  Ana  María  López ')).toBe('AL');
    expect(initialsOf('Zoë')).toBe('Z');
    expect(initialsOf('Émile Zola')).toBe('ÉZ');
    expect(initialsOf('')).toBe('');
  });
});
