/**
 * The account switcher (accounts phase 2e; src/app/shell/account/AccountControl.tsx, ./account-choice.ts): the profile
 * menu starts with "Personal" and each shared organisation, the one the engine acts in (`currentId`) ticked, then a
 * separator; choosing another stores its id on the device and asks for a reload (the personal one forgets the choice);
 * choosing the ticked one changes nothing. While the device acts in a shared organisation the picture's name says
 * which. Nothing shows while the person has only their personal organisation, or the list cannot be had. The stored
 * choice is read back only when it is a well-formed organisation id.
 */
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { STORAGE_KEYS } from '../../../config/storage-keys.ts';
import type { ApiClient } from '../../../src/api/index.ts';
import type { MyOrganizationList, Session } from '../../../src/api/contract/index.ts';
import { readAccountChoice } from '../../../src/app/shell/account/account-choice.ts';
import { AccountControl } from '../../../src/app/shell/account/AccountControl.tsx';
import { t } from '../../../src/copy/index.ts';
import { createTestServices, renderRoutes } from './harness.tsx';

vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, {
    code: { enabled: true, localMode: true },
  }),
);

const load = vi.hoisted(() => vi.fn(() => Promise.resolve(() => null)));
vi.mock('../../../src/features/settings/feature.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../src/features/settings/feature.ts')>()),
  loadSettingsDialog: load,
}));

afterEach(() => {
  cleanup();
  localStorage.clear();
});

const SESSION: Session = {
  user: { id: 'u-1', displayName: 'Robin Ashby', email: 'robin@example.com', emailVerified: true },
  expiresAt: '2026-12-31T00:00:00.000Z',
};
const PERSONAL = { id: 'org-personal', name: 'Robin Ashby', personal: true, roleId: 'owner' } as const;
const NORTHWIND = { id: 'org-northwind', name: 'Northwind', personal: false, roleId: 'admin' } as const;
const STUDIO = { id: 'org-studio', name: 'Studio', personal: false, roleId: 'member' } as const;

function fakeApi(listMyOrganizations: () => Promise<MyOrganizationList>) {
  const list = vi.fn(listMyOrganizations);
  const api = new Proxy({} as ApiClient, {
    get: (_target, property) => {
      if (property === 'getSession') return () => Promise.resolve(SESSION);
      if (property === 'listMyOrganizations') return list;
      if (property === 'subscribe') return () => () => undefined;
      return () => Promise.reject(new Error(`unexpected call: ${String(property)}`));
    },
  });
  return { api, list };
}

function renderMenu(list: () => Promise<MyOrganizationList>, placement: 'rail' | 'header' = 'rail') {
  const reload = vi.fn();
  const { api, list: calls } = fakeApi(list);
  renderRoutes([{ path: '*', Component: () => <AccountControl placement={placement} reload={reload} /> }], {
    services: createTestServices({ api }),
    initialEntries: ['/chat'],
  });
  return { reload, calls };
}

const answer =
  (currentId: string, ...organizations: MyOrganizationList['organizations']) =>
  () =>
    Promise.resolve<MyOrganizationList>({ organizations, currentId });

async function openMenu(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.click(await screen.findByRole('button', { name }));
  return screen.findByRole('menu');
}

const named = (account?: string) =>
  account === undefined
    ? t('shell.account.openNamed', { name: SESSION.user.displayName })
    : t('shell.account.openNamedIn', { name: SESSION.user.displayName, account });

describe('the account switcher in the profile menu', () => {
  it.each(['rail', 'header'] as const)(
    'lists Personal, then each organization, the current one ticked, before the rest (%s)',
    async (placement) => {
      const user = userEvent.setup();
      // The engine lists them in the order the person joined: Personal is not first there.
      renderMenu(answer(PERSONAL.id, NORTHWIND, PERSONAL, STUDIO), placement);
      const menu = await openMenu(user, named());
      const accounts = within(menu).getAllByRole('menuitemcheckbox');
      expect(accounts.map((item) => item.textContent)).toEqual([
        t('shell.account.personal'),
        NORTHWIND.name,
        STUDIO.name,
      ]);
      expect(accounts.map((item) => item.getAttribute('aria-checked'))).toEqual(['true', 'false', 'false']);
      // First in the menu, then a separator, then the menu as it was: Settings last.
      const items = Array.from(menu.querySelectorAll('[role="menuitem"], [role="menuitemcheckbox"]'));
      expect(items.slice(0, 3)).toEqual(accounts);
      expect(within(menu).getAllByRole('separator').length).toBeGreaterThan(0);
      expect(items.at(-1)).toHaveTextContent(t('shell.account.settings'));
    },
  );

  it('choosing another organization stores it on this device and asks for a reload', async () => {
    const user = userEvent.setup();
    const { reload } = renderMenu(answer(PERSONAL.id, PERSONAL, NORTHWIND));
    await openMenu(user, named());
    await user.click(screen.getByRole('menuitemcheckbox', { name: NORTHWIND.name }));
    expect(localStorage.getItem(STORAGE_KEYS.account)).toBe(NORTHWIND.id);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(readAccountChoice()).toBe(NORTHWIND.id);
  });

  it('acting in a shared organization: the picture says which; Personal forgets the choice and reloads', async () => {
    const user = userEvent.setup();
    localStorage.setItem(STORAGE_KEYS.account, NORTHWIND.id);
    const { reload } = renderMenu(answer(NORTHWIND.id, PERSONAL, NORTHWIND));
    await openMenu(user, named(NORTHWIND.name));
    expect(screen.getByRole('menuitemcheckbox', { name: NORTHWIND.name })).toHaveAttribute('aria-checked', 'true');
    await user.click(screen.getByRole('menuitemcheckbox', { name: t('shell.account.personal') }));
    expect(localStorage.getItem(STORAGE_KEYS.account)).toBeNull();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('choosing the ticked one changes nothing', async () => {
    const user = userEvent.setup();
    localStorage.setItem(STORAGE_KEYS.account, NORTHWIND.id);
    const { reload } = renderMenu(answer(NORTHWIND.id, PERSONAL, NORTHWIND));
    await openMenu(user, named(NORTHWIND.name));
    await user.click(screen.getByRole('menuitemcheckbox', { name: NORTHWIND.name }));
    expect(localStorage.getItem(STORAGE_KEYS.account)).toBe(NORTHWIND.id);
    expect(reload).not.toHaveBeenCalled();
  });

  it('shows no accounts with only the personal organization, or when the list cannot be had', async () => {
    const user = userEvent.setup();
    const only = renderMenu(answer(PERSONAL.id, PERSONAL));
    await waitFor(() => {
      expect(only.calls).toHaveBeenCalled();
    });
    let menu = await openMenu(user, named());
    expect(within(menu).getByRole('menuitem', { name: t('shell.account.settings') })).toBeInTheDocument();
    expect(within(menu).queryByRole('menuitemcheckbox', { name: t('shell.account.personal') })).toBeNull();
    cleanup();

    const failing = renderMenu(() => Promise.reject(new Error('an older engine')));
    await waitFor(() => {
      expect(failing.calls).toHaveBeenCalled();
    });
    menu = await openMenu(user, named());
    expect(within(menu).queryByRole('menuitemcheckbox', { name: t('shell.account.personal') })).toBeNull();
    expect(within(menu).getByRole('menuitem', { name: t('shell.account.settings') })).toBeInTheDocument();
  });

  it('reads back only a well-formed organization id', () => {
    expect(readAccountChoice()).toBeNull();
    localStorage.setItem(STORAGE_KEYS.account, 'org-northwind');
    expect(readAccountChoice()).toBe('org-northwind');
    localStorage.setItem(STORAGE_KEYS.account, 'org\r\nx-evil: 1');
    expect(readAccountChoice()).toBeNull();
  });
});
