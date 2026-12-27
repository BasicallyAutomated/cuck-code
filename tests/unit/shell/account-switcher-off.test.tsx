/**
 * The account switcher with `code.localMode` off (accounts phase 2e): no organisations are asked for, the profile menu
 * has no accounts, and a choice left in storage is never read (so nothing is sent with the engine's requests).
 */
import { cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { STORAGE_KEYS } from '../../../config/storage-keys.ts';
import type { ApiClient } from '../../../src/api/index.ts';
import { readAccountChoice } from '../../../src/app/shell/account/account-choice.ts';
import { AccountControl } from '../../../src/app/shell/account/AccountControl.tsx';
import { t } from '../../../src/copy/index.ts';
import { createTestServices, renderRoutes } from './harness.tsx';

vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, {
    code: { enabled: true, localMode: false },
  }),
);

vi.mock('../../../src/features/settings/feature.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../src/features/settings/feature.ts')>()),
  loadSettingsDialog: () => Promise.resolve(() => null),
}));

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe('the account switcher, switched off', () => {
  it('asks for no organizations, lists none, and never reads a stored choice', async () => {
    const user = userEvent.setup();
    localStorage.setItem(STORAGE_KEYS.account, 'org-northwind');
    const listMyOrganizations = vi.fn(() =>
      Promise.resolve({
        organizations: [
          { id: 'org-personal', name: 'Robin', personal: true, roleId: 'owner' },
          { id: 'org-northwind', name: 'Northwind', personal: false, roleId: 'owner' },
        ],
        currentId: 'org-northwind',
      }),
    );
    const api = new Proxy({} as ApiClient, {
      get: (_target, property) => {
        if (property === 'listMyOrganizations') return listMyOrganizations;
        if (property === 'subscribe') return () => () => undefined;
        return () => Promise.reject(new Error(`unexpected call: ${String(property)}`));
      },
    });
    renderRoutes([{ path: '*', Component: () => <AccountControl placement="rail" reload={vi.fn()} /> }], {
      services: createTestServices({ api }),
      initialEntries: ['/chat'],
    });
    await user.click(screen.getByRole('button', { name: t('shell.account.open') }));
    const menu = await screen.findByRole('menu');
    expect(within(menu).getByRole('menuitem', { name: t('shell.account.settings') })).toBeInTheDocument();
    expect(within(menu).queryAllByRole('menuitemcheckbox')).toEqual([]);
    expect(listMyOrganizations).not.toHaveBeenCalled();
    expect(readAccountChoice()).toBeNull();
  });
});
