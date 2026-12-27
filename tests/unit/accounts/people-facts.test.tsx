/**
 * Settings › People's facts under each name (how they sign in, their machines: accounts phases 4a and 5) are icon-led
 * and spaced apart, so on a phone or at 200% text a wrapped line never ends in a dot (the phase 5 walk's "Password ·").
 */
import { cleanup, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DirectoryPerson } from '../../../src/api/contract/index.ts';
import { PeopleSection } from '../../../src/app/accounts/PeopleSection.tsx';
import { t } from '../../../src/copy/index.ts';
import { fakeApi, ME, renderWith, sessionOf } from './harness.tsx';

vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, {
    code: { enabled: true, localMode: true },
  }),
);

afterEach(cleanup);

const BOB: DirectoryPerson = {
  id: 'bob',
  displayName: 'Bob Walker',
  email: 'bob@example.com',
  admin: false,
  disabled: false,
  owner: false,
  createdAt: '2026-10-01T09:00:00.000Z',
  signIn: { password: true, autohubLinks: 2 },
};
const OWNER: DirectoryPerson = {
  ...BOB,
  id: ME.id,
  displayName: ME.displayName,
  email: ME.email,
  admin: true,
  owner: true,
};

describe('a person’s facts in People', () => {
  it('each led by its icon, with no dot between them', async () => {
    const { api } = fakeApi({
      getSession: () => Promise.resolve(sessionOf(true)),
      listPeople: () => Promise.resolve({ people: [OWNER, BOB] }),
      listPersonMachines: (userId: string) => Promise.resolve({ userId, machines: [] }),
    });
    renderWith(<PeopleSection />, api);
    const list = await screen.findByRole('list', { name: t('accounts.people.listLabel') });
    const bob = within(list).getByText(BOB.displayName).closest('li');
    if (bob === null) throw new Error('no row for Bob');
    await within(bob).findByText(t('accounts.people.machines.none'));
    const facts = within(bob).getByRole('list');
    const items = within(facts).getAllByRole('listitem');
    // Password, 2 AutoHUBs, No machines.
    expect(items).toHaveLength(3);
    expect(within(facts).queryByText(t('ui.metaLine.separator'))).toBeNull();
    expect(facts.querySelectorAll('svg')).toHaveLength(items.length);
  });
});
