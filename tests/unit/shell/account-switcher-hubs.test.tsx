/**
 * The account switcher's AutoHUB headings (accounts phase 5; 2026-12-06: several AutoHUBs; src/app/shell/account/AccountControl.tsx › accountItems): Personal first and in no
 * group, then one group per AutoHUB deployment (one per link, even when two hubs share a name), headed by its name, with
 * the person's organisations of its businesses, then "This {appName}" with this app's own; the current one ticked
 * wherever it is. With no AutoHUB business there are no headings (the menu as it was). Choosing a business's
 * organisation acts in it like any other.
 */
import { cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { STORAGE_KEYS } from '../../../config/storage-keys.ts';
import type { ApiClient } from '../../../src/api/index.ts';
import type { MyOrganization, MyOrganizationList, Session } from '../../../src/api/contract/index.ts';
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

const CASA = { linkId: 'link-casa', hubName: 'Home Lab' } as const;
const HARBOR = { linkId: 'link-harbor', hubName: 'Harbor Works Hub' } as const;
/** Another deployment that calls itself what the first one does: still its own heading. */
const CASA_TWO = { linkId: 'link-casa-2', hubName: 'Home Lab' } as const;

const org = (id: string, name: string, hub: MyOrganization['hub'], personal = false): MyOrganization => ({
  id,
  name,
  personal,
  roleId: personal ? 'owner' : 'member',
  ...(hub === undefined ? {} : { hub }),
});
const PERSONAL = org('org-personal', 'Robin Ashby', null, true);
const NORTHWIND = org('org-northwind', 'Northwind', null);
/** An older server: no `hub` at all, read as one of this app's own. */
const STUDIO = org('org-studio', 'Studio', undefined);
const OPS = org('org-ops', 'Casa Ops', CASA);
const YARD = org('org-yard', 'Harbor Yard', HARBOR);
const FRONT = org('org-front', 'Casa Front Desk', CASA);
const ANNEX = org('org-annex', 'Annex', CASA_TWO);

function renderMenu(list: MyOrganizationList) {
  const reload = vi.fn();
  const api = new Proxy({} as ApiClient, {
    get: (_target, property) => {
      if (property === 'getSession') return () => Promise.resolve(SESSION);
      if (property === 'listMyOrganizations') return () => Promise.resolve(list);
      if (property === 'subscribe') return () => () => undefined;
      return () => Promise.reject(new Error(`unexpected call: ${String(property)}`));
    },
  });
  renderRoutes([{ path: '*', Component: () => <AccountControl placement="rail" reload={reload} /> }], {
    services: createTestServices({ api }),
    initialEntries: ['/chat'],
  });
  return reload;
}

async function openMenu(user: ReturnType<typeof userEvent.setup>) {
  // Named for the person, and for the organisation it acts in when that is a shared one.
  await user.click(await screen.findByRole('button', { name: /^Robin Ashby/u }));
  return screen.findByRole('menu');
}

const accountsIn = (scope: HTMLElement): string[] =>
  within(scope)
    .getAllByRole('menuitemcheckbox')
    .map((item) => item.textContent);

describe('the account switcher with AutoHUB businesses', () => {
  it('lists Personal, then each deployment’s businesses under its heading, then this app’s own', async () => {
    const user = userEvent.setup();
    // In the order the person joined: the engine's, not the menu's.
    renderMenu({ organizations: [OPS, NORTHWIND, PERSONAL, YARD, STUDIO, FRONT, ANNEX], currentId: YARD.id });
    const menu = await openMenu(user);

    const groups = within(menu).getAllByRole('group');
    /** A group's name: the heading that labels it. */
    const heading = (group: HTMLElement) =>
      document.getElementById(group.getAttribute('aria-labelledby') ?? '')?.textContent ?? null;
    const casa = t('shell.account.hub', { name: CASA.hubName });
    const harbor = t('shell.account.hub', { name: HARBOR.hubName });
    // One group per deployment (two called Home Lab are two), in the order their first business was joined.
    expect(groups.map(heading)).toEqual([casa, harbor, casa, t('shell.account.thisApp')]);
    expect(accountsIn(groups[0] as HTMLElement)).toEqual([OPS.name, FRONT.name]);
    expect(accountsIn(groups[1] as HTMLElement)).toEqual([YARD.name]);
    expect(accountsIn(groups[2] as HTMLElement)).toEqual([ANNEX.name]);
    expect(accountsIn(groups[3] as HTMLElement)).toEqual([NORTHWIND.name, STUDIO.name]);
    expect(within(menu).getByRole('group', { name: harbor })).toBe(groups[1]);

    // Personal first, in no group; the current one ticked, wherever it is; headings are never items.
    const personal = within(menu).getByRole('menuitemcheckbox', { name: t('shell.account.personal') });
    expect(personal.closest('[role="group"]')).toBeNull();
    expect(accountsIn(menu)).toEqual([
      t('shell.account.personal'),
      OPS.name,
      FRONT.name,
      YARD.name,
      ANNEX.name,
      NORTHWIND.name,
      STUDIO.name,
    ]);
    expect(
      within(menu)
        .getAllByRole('menuitemcheckbox')
        .filter((item) => item.getAttribute('aria-checked') === 'true')
        .map((item) => item.textContent),
    ).toEqual([YARD.name]);
    expect(within(menu).queryByRole('menuitemcheckbox', { name: casa })).toBeNull();
    expect(within(menu).getAllByRole('separator').length).toBeGreaterThan(0);
  });

  it('has no "This" heading when every shared organisation is a business’s', async () => {
    const user = userEvent.setup();
    renderMenu({ organizations: [PERSONAL, OPS], currentId: PERSONAL.id });
    const menu = await openMenu(user);
    expect(within(menu).getAllByRole('group')).toHaveLength(1);
    expect(within(menu).getByRole('group', { name: t('shell.account.hub', { name: CASA.hubName }) })).toBeVisible();
    expect(within(menu).queryByText(t('shell.account.thisApp'))).toBeNull();
  });

  it('has no headings at all without an AutoHUB business (the menu as it was)', async () => {
    const user = userEvent.setup();
    renderMenu({ organizations: [PERSONAL, NORTHWIND, STUDIO], currentId: PERSONAL.id });
    const menu = await openMenu(user);
    expect(within(menu).queryAllByRole('group')).toEqual([]);
    expect(accountsIn(menu)).toEqual([t('shell.account.personal'), NORTHWIND.name, STUDIO.name]);
  });

  it('choosing a business’s organisation acts in it on this device', async () => {
    const user = userEvent.setup();
    const reload = renderMenu({ organizations: [PERSONAL, OPS, YARD], currentId: PERSONAL.id });
    await openMenu(user);
    await user.click(screen.getByRole('menuitemcheckbox', { name: YARD.name }));
    expect(localStorage.getItem(STORAGE_KEYS.account)).toBe(YARD.id);
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
