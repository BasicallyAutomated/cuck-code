/**
 * The profile menu's Settings item with a real click: the kit's menu calls `onSelect` with the click event, and the
 * dialog's address must stay `?settings` (an event handed to `show` once became `?settings=%5Bobject+Object%5D`).
 * Opening the menu starts loading the dialog's code.
 */
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AccountControl } from '../../../src/app/shell/account/AccountControl.tsx';
import { t } from '../../../src/copy/index.ts';
import { createTestServices, renderRoutes } from './harness.tsx';

const load = vi.hoisted(() => vi.fn(() => Promise.resolve(() => null)));
vi.mock('../../../src/features/settings/feature.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../src/features/settings/feature.ts')>()),
  loadSettingsDialog: load,
}));

afterEach(() => {
  cleanup();
  load.mockClear();
});

describe('profile menu › Settings', () => {
  it.each(['rail', 'header'] as const)('opens `?settings` exactly from a real click (%s)', async (placement) => {
    const user = userEvent.setup();
    const { router } = renderRoutes([{ path: '*', Component: () => <AccountControl placement={placement} /> }], {
      services: createTestServices(),
      initialEntries: ['/chat?view=a'],
    });
    await user.click(screen.getByRole('button', { name: t('shell.account.open') }));
    await waitFor(() => {
      expect(load).toHaveBeenCalled();
    });
    await user.click(await screen.findByRole('menuitem', { name: t('shell.account.settings') }));
    await waitFor(() => {
      expect(router.state.location.search).toBe('?view=a&settings');
    });
  });
});
