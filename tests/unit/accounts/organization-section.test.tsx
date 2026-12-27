/**
 * Settings › Organization (accounts phase 2f; src/app/accounts/OrganizationSection.tsx). For an organization the person
 * runs: the members' four states (loading, the error with Retry, "just you", the table), each member's role a Select
 * of the fixed roles where a change is allowed (the owner role only for its owners and this app's admins; never your
 * own row, an owner's for an admin, nor the last owner), a Disabled chip; a role change, a confirmed removal and an
 * add (people of this app neither disabled nor members yet) each call the right endpoint with the right body; making
 * someone an owner is confirmed first; a refusal shows the catalog's sentence. For this app's admins in their personal
 * organization: "New organization", then the offer to switch to it, which stores it and asks for a reload.
 */
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { STORAGE_KEYS } from '../../../config/storage-keys.ts';
import type {
  BuiltInRoleId,
  DirectoryPersonList,
  MyOrganization,
  MyOrganizationList,
  OrganizationMember,
  OrganizationMemberList,
} from '../../../src/api/contract/index.ts';
import { OrganizationSection } from '../../../src/app/accounts/OrganizationSection.tsx';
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
  localStorage.clear();
  kit.toast.show.mockClear();
  kit.confirm.mockClear();
});

const PERSONAL: MyOrganization = { id: 'org-personal', name: ME.displayName, personal: true, roleId: 'owner' };
const northwind = (roleId: BuiltInRoleId): MyOrganization => ({
  id: 'org-northwind',
  name: 'Northwind',
  personal: false,
  roleId,
});
const mine = (current: MyOrganization): MyOrganizationList => ({
  organizations: [PERSONAL, ...(current.personal ? [] : [current])],
  currentId: current.id,
});
const member = (userId: string, displayName: string, roleId: BuiltInRoleId, disabled = false): OrganizationMember => ({
  userId,
  displayName,
  email: `${userId}@example.com`,
  roleId,
  disabled,
});
const memberList = (myRole: BuiltInRoleId): OrganizationMemberList => ({
  members: [
    member(ME.id, ME.displayName, myRole),
    member('grace', 'Grace Hopper', myRole === 'owner' ? 'admin' : 'owner'),
    member('alan', 'Alan Turing', 'member'),
    member('ada', 'Ada Lovelace', 'member', true),
  ],
});

const REGION = t('accounts.organization.regionLabel', { name: 'Northwind' });
const roleFor = (name: string) => t('ui.work.members.roleFor', { name });
const actionsFor = (name: string) => t('ui.work.members.actionsFor', { name });

function renderOrganization<M extends Record<string, (...args: never[]) => Promise<unknown>>>(
  options: { readonly admin?: boolean; readonly current: MyOrganization },
  methods: M,
) {
  const reload = vi.fn();
  const fake = fakeApi({
    getSession: () => Promise.resolve(sessionOf(options.admin ?? false)),
    listMyOrganizations: () => Promise.resolve(mine(options.current)),
    ...methods,
  });
  renderWith(<OrganizationSection reload={reload} />, fake.api);
  return { spies: fake.spies, reload };
}

describe('Settings › Organization › its members', () => {
  it('is busy while the members load', async () => {
    renderOrganization({ current: northwind('admin') }, { listOrganizationMembers: () => never() });
    await screen.findByRole('region', { name: REGION });
    expect(regionState(REGION)).toBe('loading');
  });

  it('says why they failed, and Retry asks again', async () => {
    const user = userEvent.setup();
    let failing = true;
    const { spies } = renderOrganization(
      { current: northwind('admin') },
      {
        listOrganizationMembers: () =>
          failing ? Promise.reject(refusal('unavailable')) : Promise.resolve(memberList('admin')),
      },
    );
    expect(await screen.findByText(t('accounts.organization.errorTitle'))).toBeInTheDocument();
    expect(regionState(REGION)).toBe('error');
    const before = spies.listOrganizationMembers.mock.calls.length;
    failing = false;
    await user.click(screen.getByRole('button', { name: t('errors.retry') }));
    await waitFor(() => {
      expect(regionState(REGION)).toBe('success');
    });
    expect(spies.listOrganizationMembers.mock.calls.length).toBeGreaterThan(before);
  });

  it('says it is just you, with the way to add people', async () => {
    renderOrganization(
      { current: northwind('owner') },
      { listOrganizationMembers: () => Promise.resolve({ members: [member(ME.id, ME.displayName, 'owner')] }) },
    );
    expect(await screen.findByText(t('accounts.organization.empty.title'))).toBeInTheDocument();
    expect(regionState(REGION)).toBe('empty');
    expect(screen.getByRole('button', { name: t('accounts.organization.add') })).toBeInTheDocument();
  });

  it('an admin of it: roles without the owner one, owners and yourself fixed, a Disabled chip', async () => {
    renderOrganization(
      { current: northwind('admin') },
      { listOrganizationMembers: () => Promise.resolve(memberList('admin')) },
    );
    const table = await screen.findByRole('table', {
      name: t('accounts.organization.tableLabel', { name: 'Northwind' }),
    });
    expect(
      screen.getByText(t('accounts.organization.yourRole', { role: t('accounts.roles.admin') })),
    ).toBeInTheDocument();
    const alan = within(table).getByRole('combobox', { name: roleFor('Alan Turing') });
    expect(
      within(alan)
        .getAllByRole('option')
        .map((option) => option.getAttribute('value')),
    ).toEqual(['admin', 'member', 'guest']);
    for (const fixed of [ME.displayName, 'Grace Hopper']) {
      expect(within(table).queryByRole('combobox', { name: roleFor(fixed) })).toBeNull();
      expect(within(table).queryByRole('button', { name: actionsFor(fixed) })).toBeNull();
    }
    expect(
      within(table).getByText(t('accounts.organization.you', { email: `${ME.id}@example.com` })),
    ).toBeInTheDocument();
    expect(within(table).getAllByText(t('accounts.organization.disabled'))).toHaveLength(1);
  });

  it('changes a role with exactly that body, and says so', async () => {
    const user = userEvent.setup();
    const { spies } = renderOrganization(
      { current: northwind('admin') },
      {
        listOrganizationMembers: () => Promise.resolve(memberList('admin')),
        updateOrganizationMember: () => Promise.resolve(memberList('admin')),
      },
    );
    await user.selectOptions(await screen.findByRole('combobox', { name: roleFor('Alan Turing') }), 'guest');
    await waitFor(() => {
      expect(spies.updateOrganizationMember).toHaveBeenCalledWith('org-northwind', 'alan', { roleId: 'guest' });
    });
    expect(kit.confirm).not.toHaveBeenCalled();
    expect(kit.toast.show).toHaveBeenCalledWith({
      tone: 'success',
      title: t('accounts.organization.done.role', { name: 'Alan Turing', role: t('accounts.roles.guest') }),
    });
  });

  it('a refused change shows the catalog’s sentence for its code', async () => {
    const user = userEvent.setup();
    renderOrganization(
      { current: northwind('admin') },
      {
        listOrganizationMembers: () => Promise.resolve(memberList('admin')),
        updateOrganizationMember: () => Promise.reject(refusal('forbidden')),
      },
    );
    await user.selectOptions(await screen.findByRole('combobox', { name: roleFor('Alan Turing') }), 'admin');
    await waitFor(() => {
      expect(kit.toast.show).toHaveBeenCalledWith({
        tone: 'danger',
        title: t('accounts.organization.failed.role', { name: 'Alan Turing' }),
        description: t('errors.code.forbidden'),
      });
    });
  });

  it('removes someone once confirmed', async () => {
    const user = userEvent.setup();
    const { spies } = renderOrganization(
      { current: northwind('admin') },
      {
        listOrganizationMembers: () => Promise.resolve(memberList('admin')),
        removeOrganizationMember: () =>
          Promise.resolve({ members: memberList('admin').members.filter((each) => each.userId !== 'alan') }),
      },
    );
    await user.click(await screen.findByRole('button', { name: actionsFor('Alan Turing') }));
    await user.click(
      await screen.findByRole('menuitem', { name: t('accounts.organization.remove', { organization: 'Northwind' }) }),
    );
    expect(kit.confirm).toHaveBeenCalledWith(
      expect.objectContaining({
        title: t('accounts.organization.confirmRemove.title', { name: 'Alan Turing', organization: 'Northwind' }),
        tone: 'danger',
      }),
    );
    await waitFor(() => {
      expect(spies.removeOrganizationMember).toHaveBeenCalledWith('org-northwind', 'alan');
    });
    await waitFor(() => {
      expect(screen.queryByText('Alan Turing')).toBeNull();
    });
  });

  it('adds people of this app who are neither disabled nor members, with the chosen role', async () => {
    const user = userEvent.setup();
    const people: DirectoryPersonList = {
      people: [
        {
          id: ME.id,
          displayName: ME.displayName,
          email: ME.email,
          admin: false,
          disabled: false,
          owner: true,
          createdAt: '',
        },
        {
          id: 'alan',
          displayName: 'Alan Turing',
          email: 'alan@example.com',
          admin: false,
          disabled: false,
          owner: false,
          createdAt: '',
        },
        {
          id: 'mary',
          displayName: 'Mary Jackson',
          email: 'mary@example.com',
          admin: false,
          disabled: false,
          owner: false,
          createdAt: '',
        },
        {
          id: 'kat',
          displayName: 'Katherine Johnson',
          email: 'kat@example.com',
          admin: false,
          disabled: true,
          owner: false,
          createdAt: '',
        },
      ],
    };
    const { spies } = renderOrganization(
      { current: northwind('admin') },
      {
        listOrganizationMembers: () => Promise.resolve(memberList('admin')),
        listPeople: () => Promise.resolve(people),
        addOrganizationMember: () =>
          Promise.resolve({ members: [...memberList('admin').members, member('mary', 'Mary Jackson', 'member')] }),
      },
    );
    await user.click(await screen.findByRole('button', { name: t('accounts.organization.add') }));
    const dialog = await screen.findByRole('dialog', {
      name: t('accounts.organization.addDialog.title', { name: 'Northwind' }),
    });
    const search = within(dialog).getByRole('combobox', { name: t('accounts.organization.addDialog.peopleLabel') });
    await user.click(search);
    await waitFor(() => {
      expect(spies.listPeople).toHaveBeenCalled();
    });
    await user.type(search, 'a');
    const options = await within(document.body).findAllByRole('option');
    const names = options.map((option) => option.textContent);
    expect(names.some((name) => name.includes('Mary Jackson'))).toBe(true);
    for (const absent of ['Alan Turing', 'Katherine Johnson', ME.displayName]) {
      expect(names.some((name) => name.includes(absent))).toBe(false);
    }
    await user.click(options.find((option) => option.textContent.includes('Mary Jackson')) as HTMLElement);
    await user.click(within(dialog).getByRole('button', { name: t('accounts.organization.addDialog.submit') }));
    await waitFor(() => {
      expect(spies.addOrganizationMember).toHaveBeenCalledWith('org-northwind', { userId: 'mary', roleId: 'member' });
    });
    expect(kit.toast.show).toHaveBeenCalledWith({
      tone: 'success',
      title: t('accounts.organization.done.added.one', { name: 'Mary Jackson', organization: 'Northwind' }),
    });
  });
});

describe('Settings › Organization › owners and this app’s admins', () => {
  it('an owner may give the owner role, once confirmed', async () => {
    const user = userEvent.setup();
    const { spies } = renderOrganization(
      { current: northwind('owner') },
      {
        listOrganizationMembers: () => Promise.resolve(memberList('owner')),
        updateOrganizationMember: () => Promise.resolve(memberList('owner')),
      },
    );
    const alan = await screen.findByRole('combobox', { name: roleFor('Alan Turing') });
    expect(
      within(alan)
        .getAllByRole('option')
        .map((option) => option.getAttribute('value')),
    ).toEqual(['owner', 'admin', 'member', 'guest']);
    // Grace is an admin here: the owner may change her too. The only owner (yourself) stays.
    expect(screen.getByRole('combobox', { name: roleFor('Grace Hopper') })).toBeInTheDocument();
    await user.selectOptions(alan, 'owner');
    expect(kit.confirm).toHaveBeenCalledWith(
      expect.objectContaining({
        title: t('accounts.organization.confirmOwner.title', { name: 'Alan Turing', organization: 'Northwind' }),
      }),
    );
    await waitFor(() => {
      expect(spies.updateOrganizationMember).toHaveBeenCalledWith('org-northwind', 'alan', { roleId: 'owner' });
    });
  });

  it('this app’s admin in their personal organization makes one, then may switch to it', async () => {
    const user = userEvent.setup();
    const STUDIO: MyOrganization = { id: 'org-studio', name: 'Studio', personal: false, roleId: 'owner' };
    const { spies, reload } = renderOrganization(
      { admin: true, current: PERSONAL },
      { createOrganization: () => Promise.resolve(STUDIO) },
    );
    expect(await screen.findByText(t('accounts.organization.personal.title'))).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: t('accounts.organization.create.action') }));
    const dialog = await screen.findByRole('dialog', { name: t('accounts.organization.create.title') });
    await user.type(field(t('accounts.organization.create.name')), '  Studio ');
    await user.click(within(dialog).getByRole('button', { name: t('accounts.organization.create.submit') }));
    await waitFor(() => {
      expect(spies.createOrganization).toHaveBeenCalledWith({ name: 'Studio' });
    });
    await waitFor(() => {
      expect(kit.confirm).toHaveBeenCalledWith(
        expect.objectContaining({
          title: t('accounts.organization.created.title', { name: 'Studio' }),
          confirmLabel: t('accounts.organization.created.confirm', { name: 'Studio' }),
        }),
      );
    });
    await waitFor(() => {
      expect(reload).toHaveBeenCalledTimes(1);
    });
    expect(localStorage.getItem(STORAGE_KEYS.account)).toBe(STUDIO.id);
  });

  it('a refused organization shows the catalog’s sentence', async () => {
    const user = userEvent.setup();
    renderOrganization(
      { admin: true, current: PERSONAL },
      { createOrganization: () => Promise.reject(refusal('forbidden')) },
    );
    await user.click(await screen.findByRole('button', { name: t('accounts.organization.create.action') }));
    await user.type(field(t('accounts.organization.create.name')), 'Studio');
    await user.click(screen.getByRole('button', { name: t('accounts.organization.create.submit') }));
    await waitFor(() => {
      expect(kit.toast.show).toHaveBeenCalledWith({
        tone: 'danger',
        title: t('accounts.organization.create.failed'),
        description: t('errors.code.forbidden'),
      });
    });
  });
});
