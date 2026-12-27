/**
 * Settings › Organization for a business's organisation (accounts phase 5; src/app/accounts/OrganizationSection.tsx):
 * one an AutoHUB's directory made (MyOrganization.hub) says "From <hub>" and that its members come from AutoHUB; the
 * members the hub gave (`fromHub`) are marked "From AutoHUB" and offer neither Remove nor another role (the hub's next
 * directory would undo either), while a member added here by hand is as before. An organisation of this app's own shows
 * none of it.
 */
import { cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  BuiltInRoleId,
  MyOrganization,
  OrganizationMember,
  OrganizationMemberList,
} from '../../../src/api/contract/index.ts';
import { OrganizationSection } from '../../../src/app/accounts/OrganizationSection.tsx';
import { t } from '../../../src/copy/index.ts';
import { fakeApi, ME, renderWith, sessionOf } from './harness.tsx';

vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, {
    code: { enabled: true, localMode: true },
  }),
);

afterEach(cleanup);

const HUB = { linkId: 'link-casa', hubName: 'Home Lab' } as const;
const PERSONAL: MyOrganization = { id: 'org-personal', name: ME.displayName, personal: true, roleId: 'owner' };
const OPS: MyOrganization = { id: 'org-ops', name: 'Casa Ops', personal: false, roleId: 'admin', hub: HUB };
const NORTHWIND: MyOrganization = {
  id: 'org-northwind',
  name: 'Northwind',
  personal: false,
  roleId: 'admin',
  hub: null,
};

const member = (userId: string, displayName: string, roleId: BuiltInRoleId, fromHub: boolean): OrganizationMember => ({
  userId,
  displayName,
  email: `${userId}@example.com`,
  roleId,
  disabled: false,
  fromHub,
});
/** Me and Alan the hub gave; Grace was added here by hand. */
const MEMBERS: OrganizationMemberList = {
  members: [
    member(ME.id, ME.displayName, 'admin', true),
    member('alan', 'Alan Turing', 'member', true),
    member('grace', 'Grace Hopper', 'member', false),
  ],
};

function renderOrganization(current: MyOrganization) {
  const fake = fakeApi({
    getSession: () => Promise.resolve(sessionOf(true)),
    listMyOrganizations: () => Promise.resolve({ organizations: [PERSONAL, current], currentId: current.id }),
    listOrganizationMembers: () => Promise.resolve(MEMBERS),
  });
  renderWith(<OrganizationSection reload={vi.fn()} />, fake.api);
}

async function rowOf(name: string): Promise<HTMLElement> {
  const table = await screen.findByRole('table');
  const row = within(table).getByText(name).closest('tr');
  if (row === null) throw new Error(`no row for ${name}`);
  return row;
}

describe('a business’s organisation in Settings › Organization', () => {
  it('says it is from its AutoHUB, whose members come from there', async () => {
    renderOrganization(OPS);
    expect(await screen.findByText(t('accounts.organization.hub.title', { hub: HUB.hubName }))).toBeInTheDocument();
    expect(screen.getByText(t('accounts.organization.hub.description', { hub: HUB.hubName }))).toBeInTheDocument();
  });

  it('marks the members the hub gave, and offers them neither Remove nor another role', async () => {
    const user = userEvent.setup();
    renderOrganization(OPS);
    const alan = await rowOf('Alan Turing');
    expect(within(alan).getByText(t('accounts.organization.hub.badge'))).toBeInTheDocument();
    expect(within(alan).queryByRole('combobox')).toBeNull();
    expect(
      within(alan).queryByRole('button', { name: t('ui.work.members.actionsFor', { name: 'Alan Turing' }) }),
    ).toBeNull();

    // Grace was added here: no mark, her role a choice, and Remove in her menu.
    const grace = await rowOf('Grace Hopper');
    expect(within(grace).queryByText(t('accounts.organization.hub.badge'))).toBeNull();
    expect(
      within(grace).getByRole('combobox', { name: t('ui.work.members.roleFor', { name: 'Grace Hopper' }) }),
    ).toBeInTheDocument();
    await user.click(
      within(grace).getByRole('button', { name: t('ui.work.members.actionsFor', { name: 'Grace Hopper' }) }),
    );
    expect(
      await screen.findByRole('menuitem', { name: t('accounts.organization.remove', { organization: OPS.name }) }),
    ).toBeInTheDocument();
  });

  it('an organisation of this app’s own shows none of it', async () => {
    renderOrganization(NORTHWIND);
    await rowOf('Grace Hopper');
    expect(screen.queryByText(t('accounts.organization.hub.title', { hub: HUB.hubName }))).toBeNull();
  });
});
