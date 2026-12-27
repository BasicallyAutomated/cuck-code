/**
 * Settings › People (accounts phase 2f; src/app/accounts/PeopleSection.tsx): its four states (loading, the error with
 * Retry, "just you", the people), each person with what they are (Owner, Admin, Disabled, You) and a menu only where
 * the engine allows a change (never the owner's row nor your own); Add person checks its form, then sends the right
 * body and shows the person; a taken email is said by its field; disabling and making an admin are confirmed first and
 * send exactly that change; a new password goes to that person; a refusal shows the catalog's sentence for its code.
 */
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DirectoryPerson, DirectoryPersonList } from '../../../src/api/contract/index.ts';
import { PeopleSection } from '../../../src/app/accounts/PeopleSection.tsx';
import { t } from '../../../src/copy/index.ts';
import { fakeApi, field, ME, never, refusal, regionState, renderWith, sessionOf } from './harness.tsx';

vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, {
    code: { enabled: true, localMode: true },
  }),
);

const kit = vi.hoisted(() => ({
  toast: { show: vi.fn() },
  confirm: vi.fn((_question: unknown) => Promise.resolve(true)),
}));
vi.mock('@cuckcode/ui', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@cuckcode/ui')>()),
  useToast: () => kit.toast,
  useConfirm: () => kit.confirm,
}));

afterEach(() => {
  cleanup();
  kit.toast.show.mockClear();
  kit.confirm.mockClear();
});

const AT = '2026-10-01T09:00:00.000Z';
const person = (id: string, displayName: string, more: Partial<DirectoryPerson> = {}): DirectoryPerson => ({
  id,
  displayName,
  email: `${id}@example.com`,
  admin: false,
  disabled: false,
  owner: false,
  createdAt: AT,
  ...more,
});
const OWNER = person(ME.id, ME.displayName, { email: ME.email, admin: true, owner: true });
const GRACE = person('grace', 'Grace Hopper', { admin: true });
const ALAN = person('alan', 'Alan Turing');
const ADA = person('ada', 'Ada Lovelace', { disabled: true });
const PEOPLE: DirectoryPersonList = { people: [OWNER, GRACE, ALAN, ADA] };

const REGION = t('accounts.people.regionLabel');
const actionsFor = (name: string) => t('accounts.people.actions.label', { name });

function renderPeople<M extends Record<string, (...args: never[]) => Promise<unknown>>>(methods: M) {
  const fake = fakeApi({ getSession: () => Promise.resolve(sessionOf(true)), ...methods });
  renderWith(<PeopleSection />, fake.api);
  return fake.spies;
}

async function choose(user: ReturnType<typeof userEvent.setup>, name: string, item: string) {
  await user.click(await screen.findByRole('button', { name: actionsFor(name) }));
  await user.click(await screen.findByRole('menuitem', { name: item }));
}

describe('Settings › People', () => {
  it('is busy while the people load', () => {
    renderPeople({ listPeople: () => never() });
    expect(regionState(REGION)).toBe('loading');
  });

  it('says why they failed, and Retry asks again', async () => {
    const user = userEvent.setup();
    let failing = true;
    const spies = renderPeople({
      listPeople: () => (failing ? Promise.reject(refusal('unavailable')) : Promise.resolve(PEOPLE)),
    });
    expect(await screen.findByText(t('accounts.people.errorTitle'))).toBeInTheDocument();
    expect(regionState(REGION)).toBe('error');
    const before = spies.listPeople.mock.calls.length;
    failing = false;
    await user.click(screen.getByRole('button', { name: t('errors.retry') }));
    await waitFor(() => {
      expect(regionState(REGION)).toBe('success');
    });
    expect(spies.listPeople.mock.calls.length).toBeGreaterThan(before);
  });

  it('says it is just you, with the way to add someone', async () => {
    renderPeople({ listPeople: () => Promise.resolve({ people: [OWNER] }) });
    expect(await screen.findByText(t('accounts.people.empty.title'))).toBeInTheDocument();
    expect(regionState(REGION)).toBe('empty');
    expect(screen.getByRole('button', { name: t('accounts.people.add') })).toBeInTheDocument();
  });

  it('lists everyone with what they are, and a menu only where something may change', async () => {
    renderPeople({ listPeople: () => Promise.resolve(PEOPLE) });
    const list = await screen.findByRole('list', { name: t('accounts.people.listLabel') });
    const rows = within(list).getAllByRole('listitem');
    expect(rows).toHaveLength(PEOPLE.people.length);
    PEOPLE.people.forEach((each, index) => {
      expect(within(rows[index] as HTMLElement).getByText(each.displayName)).toBeInTheDocument();
    });
    const [owner, grace, alan, ada] = rows;
    expect(within(owner as HTMLElement).getByText(t('accounts.people.badges.owner'))).toBeInTheDocument();
    expect(within(owner as HTMLElement).getByText(t('accounts.people.badges.you'))).toBeInTheDocument();
    expect(within(owner as HTMLElement).getByText(ME.email)).toBeInTheDocument();
    expect(within(grace as HTMLElement).getByText(t('accounts.people.badges.admin'))).toBeInTheDocument();
    expect(within(alan as HTMLElement).queryByText(t('accounts.people.badges.admin'))).toBeNull();
    expect(within(ada as HTMLElement).getByText(t('accounts.people.badges.disabled'))).toBeInTheDocument();
    // The owner (yourself here) is always an enabled admin: no menu. Everyone else has one.
    expect(screen.queryByRole('button', { name: actionsFor(ME.displayName) })).toBeNull();
    for (const each of [GRACE, ALAN, ADA]) {
      expect(screen.getByRole('button', { name: actionsFor(each.displayName) })).toBeInTheDocument();
    }
  });

  it('adds a person: checks the form first, then sends name, email, password and Admin, and shows them', async () => {
    const user = userEvent.setup();
    const MARY = person('mary', 'Mary Jackson', { email: 'mary@example.com', admin: true });
    const spies = renderPeople({
      listPeople: () => Promise.resolve(PEOPLE),
      createPerson: () => Promise.resolve(MARY),
    });
    await user.click(await screen.findByRole('button', { name: t('accounts.people.add') }));
    const dialog = await screen.findByRole('dialog', { name: t('accounts.people.addDialog.title') });
    await user.type(field(t('accounts.people.addDialog.name')), '  Mary Jackson ');
    await user.type(field(t('accounts.people.addDialog.email')), 'mary@example.com');
    await user.type(field(t('accounts.people.addDialog.password')), 'a long password');
    await user.type(field(t('accounts.people.addDialog.confirm')), 'another password');
    await user.click(within(dialog).getByRole('button', { name: t('accounts.people.addDialog.submit') }));
    expect((await within(dialog).findAllByText(t('accounts.errors.mismatch'))).length).toBeGreaterThan(0);
    expect(spies.createPerson).not.toHaveBeenCalled();

    await user.clear(field(t('accounts.people.addDialog.confirm')));
    await user.type(field(t('accounts.people.addDialog.confirm')), 'a long password');
    await user.click(within(dialog).getByRole('switch', { name: t('accounts.people.addDialog.admin') }));
    await user.click(within(dialog).getByRole('button', { name: t('accounts.people.addDialog.submit') }));
    await waitFor(() => {
      expect(spies.createPerson).toHaveBeenCalledTimes(1);
    });
    expect(spies.createPerson).toHaveBeenCalledWith({
      displayName: 'Mary Jackson',
      email: 'mary@example.com',
      password: 'a long password',
      admin: true,
    });
    expect(await screen.findByText('Mary Jackson')).toBeInTheDocument();
    expect(kit.toast.show).toHaveBeenCalledWith(
      expect.objectContaining({ tone: 'success', title: t('accounts.people.done.added', { name: 'Mary Jackson' }) }),
    );
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: t('accounts.people.addDialog.title') })).toBeNull();
    });
  });

  it('says by the email field when someone already signs in with it', async () => {
    const user = userEvent.setup();
    renderPeople({
      listPeople: () => Promise.resolve(PEOPLE),
      createPerson: () => Promise.reject(refusal('conflict')),
    });
    await user.click(await screen.findByRole('button', { name: t('accounts.people.add') }));
    const dialog = await screen.findByRole('dialog', { name: t('accounts.people.addDialog.title') });
    await user.type(field(t('accounts.people.addDialog.name')), 'Grace');
    await user.type(field(t('accounts.people.addDialog.email')), 'grace@example.com');
    await user.type(field(t('accounts.people.addDialog.password')), 'a long password');
    await user.type(field(t('accounts.people.addDialog.confirm')), 'a long password');
    await user.click(within(dialog).getByRole('button', { name: t('accounts.people.addDialog.submit') }));
    expect((await within(dialog).findAllByText(t('accounts.people.addDialog.taken'))).length).toBeGreaterThan(0);
  });

  it('disables someone only once confirmed, and sends exactly that', async () => {
    const user = userEvent.setup();
    const spies = renderPeople({
      listPeople: () => Promise.resolve(PEOPLE),
      updatePerson: () => Promise.resolve({ ...ALAN, disabled: true }),
    });
    await choose(user, ALAN.displayName, t('accounts.people.actions.disable'));
    expect(kit.confirm).toHaveBeenCalledWith(
      expect.objectContaining({
        title: t('accounts.people.confirmDisable.title', { name: ALAN.displayName }),
        tone: 'danger',
      }),
    );
    await waitFor(() => {
      expect(spies.updatePerson).toHaveBeenCalledWith(ALAN.id, { disabled: true });
    });
    expect(kit.toast.show).toHaveBeenCalledWith(
      expect.objectContaining({ title: t('accounts.people.done.disabled', { name: ALAN.displayName }) }),
    );
    expect(await screen.findAllByText(t('accounts.people.badges.disabled'))).toHaveLength(2);
  });

  it('a cancelled confirmation changes nothing', async () => {
    const user = userEvent.setup();
    kit.confirm.mockImplementationOnce(() => Promise.resolve(false));
    const spies = renderPeople({
      listPeople: () => Promise.resolve(PEOPLE),
      updatePerson: () => Promise.resolve(ALAN),
    });
    await choose(user, ALAN.displayName, t('accounts.people.actions.makeAdmin'));
    expect(kit.confirm).toHaveBeenCalledWith(
      expect.objectContaining({ title: t('accounts.people.confirmAdmin.title', { name: ALAN.displayName }) }),
    );
    expect(spies.updatePerson).not.toHaveBeenCalled();
  });

  it('makes an admin, removes one and enables someone, each with its own body', async () => {
    const user = userEvent.setup();
    const spies = renderPeople({
      listPeople: () => Promise.resolve(PEOPLE),
      updatePerson: (userId: string, body: Partial<DirectoryPerson>) =>
        Promise.resolve({ ...(PEOPLE.people.find((each) => each.id === userId) ?? ALAN), ...body }),
    });
    await choose(user, ALAN.displayName, t('accounts.people.actions.makeAdmin'));
    await waitFor(() => {
      expect(spies.updatePerson).toHaveBeenLastCalledWith(ALAN.id, { admin: true });
    });
    await choose(user, GRACE.displayName, t('accounts.people.actions.removeAdmin'));
    await waitFor(() => {
      expect(spies.updatePerson).toHaveBeenLastCalledWith(GRACE.id, { admin: false });
    });
    await choose(user, ADA.displayName, t('accounts.people.actions.enable'));
    await waitFor(() => {
      expect(spies.updatePerson).toHaveBeenLastCalledWith(ADA.id, { disabled: false });
    });
    // Removing an admin and enabling are undone as easily: only making an admin asked first.
    expect(kit.confirm).toHaveBeenCalledTimes(1);
  });

  it('a refusal shows the catalog’s sentence for its code', async () => {
    const user = userEvent.setup();
    renderPeople({
      listPeople: () => Promise.resolve(PEOPLE),
      updatePerson: () => Promise.reject(refusal('forbidden')),
    });
    await choose(user, GRACE.displayName, t('accounts.people.actions.removeAdmin'));
    await waitFor(() => {
      expect(kit.toast.show).toHaveBeenCalledWith({
        tone: 'danger',
        title: t('accounts.people.failed.change', { name: GRACE.displayName }),
        description: t('errors.code.forbidden'),
      });
    });
  });

  it('sets a new password for that person, typed twice', async () => {
    const user = userEvent.setup();
    const spies = renderPeople({
      listPeople: () => Promise.resolve(PEOPLE),
      resetPersonPassword: () => Promise.resolve({ done: true }),
    });
    await choose(user, GRACE.displayName, t('accounts.people.actions.resetPassword'));
    const title = t('accounts.people.resetDialog.title', { name: GRACE.displayName });
    const dialog = await screen.findByRole('dialog', { name: title });
    await user.type(field(t('accounts.people.resetDialog.password')), 'short');
    await user.click(within(dialog).getByRole('button', { name: t('accounts.people.resetDialog.submit') }));
    expect((await within(dialog).findAllByText(t('accounts.errors.passwordLength'))).length).toBeGreaterThan(0);
    await user.clear(field(t('accounts.people.resetDialog.password')));
    await user.type(field(t('accounts.people.resetDialog.password')), 'a brand new phrase');
    await user.type(field(t('accounts.people.resetDialog.confirm')), 'a brand new phrase');
    await user.click(within(dialog).getByRole('button', { name: t('accounts.people.resetDialog.submit') }));
    await waitFor(() => {
      expect(spies.resetPersonPassword).toHaveBeenCalledWith(GRACE.id, { password: 'a brand new phrase' });
    });
    expect(kit.toast.show).toHaveBeenCalledWith(
      expect.objectContaining({ title: t('accounts.people.done.passwordSet', { name: GRACE.displayName }) }),
    );
  });
});
