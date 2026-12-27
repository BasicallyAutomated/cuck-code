/**
 * Settings › People's machines and AutoHUBs (accounts phase 5; src/app/accounts/PeopleSection.tsx): each person's
 * AutoHUBs as chips ("Home Lab · AutoHUB"), and under their name the machines assigned to them, each row its own
 * read in all four states ("Machines…", "Machines couldn't be loaded", "No machines", their names); an admin's row says
 * "Every machine" and asks nothing; an engine that does not say how people sign in is asked nothing either.
 */
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DirectoryPerson, PersonMachines } from '../../../src/api/contract/index.ts';
import { PeopleSection } from '../../../src/app/accounts/PeopleSection.tsx';
import { LOCALE, t } from '../../../src/copy/index.ts';
import { fakeApi, ME, never, renderWith, sessionOf } from './harness.tsx';

vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, {
    code: { enabled: true, localMode: true },
  }),
);

afterEach(cleanup);

const AT = '2026-10-01T09:00:00.000Z';
const CASA = { linkId: 'link-casa', hubName: 'Home Lab' } as const;
const HARBOR = { linkId: 'link-harbor', hubName: 'Harbor Works Hub' } as const;
const SIGN_IN = { password: false, autohubLinks: 1 } as const;
const person = (id: string, displayName: string, more: Partial<DirectoryPerson> = {}): DirectoryPerson => ({
  id,
  displayName,
  email: `${id}@example.com`,
  admin: false,
  disabled: false,
  owner: false,
  createdAt: AT,
  signIn: SIGN_IN,
  ...more,
});
const OWNER = person(ME.id, ME.displayName, { email: ME.email, admin: true, owner: true, hubs: [CASA] });
const ALAN = person('alan', 'Alan Turing', { hubs: [CASA, HARBOR] });
const BEA = person('bea', 'Bea Arthur');
const CY = person('cy', 'Cy Young');
const DEE = person('dee', 'Dee Dee');
/** From an engine that does not say how people sign in. */
const { signIn: _signIn, ...older } = person('old', 'Old Timer');
const OLD: DirectoryPerson = older;

const machinesOf = (userId: string, ...names: string[]): PersonMachines => ({
  userId,
  machines: names.map((name) => ({ machineId: `m-${name}`, name, origin: 'manual', assignedAt: AT })),
});

function renderPeople() {
  const fake = fakeApi({
    getSession: () => Promise.resolve(sessionOf(true)),
    listPeople: () => Promise.resolve({ people: [OWNER, ALAN, BEA, CY, DEE, OLD] }),
    listPersonMachines: (userId: string) => {
      if (userId === ALAN.id) return Promise.resolve(machinesOf(userId, 'small-pi', 'vega'));
      if (userId === BEA.id) return Promise.resolve(machinesOf(userId));
      if (userId === CY.id) return Promise.reject(new Error('unavailable'));
      return never<PersonMachines>();
    },
  });
  renderWith(<PeopleSection />, fake.api);
  return fake.spies;
}

async function rowOf(name: string): Promise<HTMLElement> {
  const list = await screen.findByRole('list', { name: t('accounts.people.listLabel') });
  const row = within(list).getByText(name).closest('li');
  if (row === null) throw new Error(`no row for ${name}`);
  return row;
}

describe('a person’s machines and AutoHUBs in People', () => {
  it('shows each AutoHUB they come from as a chip', async () => {
    renderPeople();
    const alan = await rowOf(ALAN.displayName);
    expect(within(alan).getByText(t('accounts.people.hub', { name: CASA.hubName }))).toBeInTheDocument();
    expect(within(alan).getByText(t('accounts.people.hub', { name: HARBOR.hubName }))).toBeInTheDocument();
    expect(within(await rowOf(BEA.displayName)).queryByText(/ · AutoHUB$/u)).toBeNull();
  });

  it('lists the machines assigned to each, in every state, and an admin’s as every machine', async () => {
    const spies = renderPeople();
    const names = new Intl.ListFormat(LOCALE, { style: 'short', type: 'unit' }).format(['small-pi', 'vega']);
    expect(await within(await rowOf(ALAN.displayName)).findByText(names)).toBeInTheDocument();
    expect(
      within(await rowOf(ALAN.displayName)).getByText(
        t('accounts.people.machines.listLabel.other', { count: 2, names }),
      ),
    ).toBeInTheDocument();
    expect(
      await within(await rowOf(BEA.displayName)).findByText(t('accounts.people.machines.none')),
    ).toBeInTheDocument();
    expect(
      await within(await rowOf(CY.displayName)).findByText(t('accounts.people.machines.failed')),
    ).toBeInTheDocument();
    expect(within(await rowOf(DEE.displayName)).getByText(t('accounts.people.machines.loading'))).toBeInTheDocument();
    expect(within(await rowOf(OWNER.displayName)).getByText(t('accounts.people.machines.admin'))).toBeInTheDocument();
    // An admin and a person the engine says nothing of how they sign in are never asked about.
    const asked = () => new Set(spies.listPersonMachines.mock.calls.map(([userId]) => userId));
    await waitFor(() => {
      expect(asked()).toEqual(new Set([ALAN.id, BEA.id, CY.id, DEE.id]));
    });
    const old = await rowOf(OLD.displayName);
    for (const key of ['none', 'loading', 'failed', 'admin'] as const) {
      expect(within(old).queryByText(t(`accounts.people.machines.${key}`))).toBeNull();
    }
  });
});
