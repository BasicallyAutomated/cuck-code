/**
 * Settings › Organization on a phone (accounts phase 5, the phase 5 walk: the members table squeezed "From AutoHUB" into
 * a letter or three per line and scrolled sideways). On compact the members are a list: each row the person's name and
 * email, a quiet line of icon-led facts (a fixed role, "From AutoHUB"), and the role's choice and the menu only where
 * they may change; wider, the table as before, without an Actions column when nobody has an action. Every chip there
 * is the quiet one.
 */
import { QueryClient } from '@tanstack/react-query';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  BuiltInRoleId,
  MyOrganization,
  OrganizationMember,
  OrganizationMemberList,
} from '../../../src/api/contract/index.ts';
import { OrganizationSection } from '../../../src/app/accounts/OrganizationSection.tsx';
import type { LayoutClass } from '../../../src/app/shell/index.ts';
import { t } from '../../../src/copy/index.ts';
import { createFakeLayoutController, createTestServices, TestProviders } from '../shell/harness.tsx';
import { fakeApi, ME, sessionOf } from './harness.tsx';

vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, {
    code: { enabled: true, localMode: true },
  }),
);

afterEach(cleanup);

const HUB = { linkId: 'link-casa', hubName: 'Home Lab' } as const;
const PERSONAL: MyOrganization = { id: 'org-personal', name: ME.displayName, personal: true, roleId: 'owner' };
const OPS: MyOrganization = { id: 'org-ops', name: 'Casa Ops', personal: false, roleId: 'admin', hub: HUB };

const member = (userId: string, displayName: string, roleId: BuiltInRoleId, fromHub: boolean): OrganizationMember => ({
  userId,
  displayName,
  email: `${userId}@example.com`,
  roleId,
  disabled: false,
  fromHub,
});
const ALAN = member('alan', 'Alan Turing', 'member', true);
const GRACE = member('grace', 'Grace Hopper', 'member', false);

function renderOrganization(layout: LayoutClass, members: readonly OrganizationMember[]) {
  const list: OrganizationMemberList = { members: [member(ME.id, ME.displayName, 'admin', true), ...members] };
  const { api } = fakeApi({
    getSession: () => Promise.resolve(sessionOf(true)),
    listMyOrganizations: () => Promise.resolve({ organizations: [PERSONAL, OPS], currentId: OPS.id }),
    listOrganizationMembers: () => Promise.resolve(list),
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <TestProviders services={createTestServices({ api, queryClient })} layout={createFakeLayoutController(layout)}>
      <OrganizationSection reload={vi.fn()} />
    </TestProviders>,
  );
}

const membersList = () =>
  screen.findByRole('list', { name: t('accounts.organization.tableLabel', { name: OPS.name }) });

/** A member's row in the phone's list (its own facts list is inside it). */
async function rowOf(name: string): Promise<HTMLElement> {
  const row = within(await membersList())
    .getByText(name)
    .closest('li');
  if (row === null) throw new Error(`no row for ${name}`);
  return row;
}

describe('the members on a phone', () => {
  it('are a list, not a table', async () => {
    renderOrganization('compact', [ALAN, GRACE]);
    await membersList();
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.queryByRole('columnheader')).toBeNull();
  });

  it('a member from AutoHUB: name, email, then a quiet line of the role and "From AutoHUB"; nothing to change', async () => {
    renderOrganization('compact', [ALAN, GRACE]);
    const alan = await rowOf(ALAN.displayName);
    expect(within(alan).getByText(ALAN.email)).toBeInTheDocument();
    const facts = within(alan).getByRole('list');
    expect(
      within(facts)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual([t('accounts.roles.member'), t('accounts.organization.hub.badge')]);
    // Icon-led facts: no separator to dangle at a line's end.
    expect(within(facts).queryByText(t('ui.metaLine.separator'))).toBeNull();
    expect(within(alan).queryByRole('combobox')).toBeNull();
    expect(within(alan).queryByRole('button')).toBeNull();
  });

  it('a member added by hand: the role a choice and the menu with Remove; no facts line', async () => {
    const user = userEvent.setup();
    renderOrganization('compact', [ALAN, GRACE]);
    const grace = await rowOf(GRACE.displayName);
    expect(
      within(grace).getByRole('combobox', { name: t('accounts.organization.roleFor', { name: GRACE.displayName }) }),
    ).toBeInTheDocument();
    expect(within(grace).queryByRole('list')).toBeNull();
    await user.click(
      within(grace).getByRole('button', { name: t('accounts.organization.actionsFor', { name: GRACE.displayName }) }),
    );
    expect(
      await screen.findByRole('menuitem', { name: t('accounts.organization.remove', { organization: OPS.name }) }),
    ).toBeInTheDocument();
  });
});

describe('the members table, wider', () => {
  it('has no Actions column when nobody has an action, and marks "From AutoHUB" with the quiet chip', async () => {
    renderOrganization('expanded', [ALAN]);
    const table = await screen.findByRole('table');
    const headers = within(table)
      .getAllByRole('columnheader')
      .map((header) => header.textContent);
    expect(headers).not.toContain(t('ui.work.actionBar.label'));
    const chip = within(table).getAllByText(t('accounts.organization.hub.badge'))[0];
    expect(chip?.className).toMatch(/neutral/u);
    expect(chip?.className).not.toMatch(/accent/u);
  });

  it('keeps the Actions column while a member has one', async () => {
    renderOrganization('expanded', [ALAN, GRACE]);
    const table = await screen.findByRole('table');
    expect(within(table).getByRole('columnheader', { name: t('ui.work.actionBar.label') })).toBeInTheDocument();
  });
});
