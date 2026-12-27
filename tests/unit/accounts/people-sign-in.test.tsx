/**
 * Settings › People, how each person signs in (accounts phase 4a; src/app/accounts/PeopleSection.tsx): the engine
 * tells this app's admins each person's `signIn`, and each row says it quietly under the name: Password when they
 * have one, AutoHUB when they are linked on one; nothing when the engine does not say (an older one).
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

describe('Settings › People: how each person signs in', () => {
  const AT = '2026-10-01T09:00:00.000Z';
  const person = (id: string, displayName: string, more: Partial<DirectoryPerson>): DirectoryPerson => ({
    id,
    displayName,
    email: `${id}@example.com`,
    admin: false,
    disabled: false,
    owner: false,
    createdAt: AT,
    ...more,
  });
  const PEOPLE = [
    person(ME.id, ME.displayName, { owner: true, admin: true, signIn: { password: true, autohubLinks: 1 } }),
    person('alan', 'Alan Turing', { signIn: { password: false, autohubLinks: 1 } }),
    person('grace', 'Grace Hopper', { signIn: { password: true, autohubLinks: 0 } }),
    person('linus', 'Linus Pauling', { signIn: { password: true, autohubLinks: 2 } }),
    // An engine that does not say (an older one): nothing is said.
    person('ada', 'Ada Lovelace', {}),
  ];
  const rowOf = (name: string) => screen.getByText(name).closest('li') as HTMLElement;
  /** What the row reads out: [signs in with a password, says anything of AutoHUB]. */
  const methodsOf = (name: string) => [
    within(rowOf(name)).queryByText(t('accounts.people.methods.passwordLabel')) !== null,
    within(rowOf(name)).queryAllByText(/AutoHUB/).length > 0,
  ];

  it('Password and AutoHUB, quietly, only where they apply', async () => {
    const { api } = fakeApi({
      getSession: () => Promise.resolve(sessionOf(true)),
      listPeople: () => Promise.resolve({ people: PEOPLE }),
    });
    renderWith(<PeopleSection />, api);
    await screen.findByText('Alan Turing');
    expect(methodsOf(ME.displayName)).toEqual([true, true]);
    expect(methodsOf('Alan Turing')).toEqual([false, true]);
    expect(methodsOf('Grace Hopper')).toEqual([true, false]);
    expect(methodsOf('Ada Lovelace')).toEqual([false, false]);
    // One AutoHUB, and more than one, in words read out and shown.
    expect(within(rowOf('Alan Turing')).getByText(t('accounts.people.methods.autohubLabel.one'))).toBeInTheDocument();
    expect(within(rowOf('Alan Turing')).getByText(t('accounts.people.methods.autohub.one'))).toBeVisible();
    expect(
      within(rowOf('Linus Pauling')).getByText(t('accounts.people.methods.autohubLabel.other', { count: 2 })),
    ).toBeInTheDocument();
    expect(
      within(rowOf('Linus Pauling')).getByText(t('accounts.people.methods.autohub.other', { count: 2 })),
    ).toBeVisible();
  });
});
