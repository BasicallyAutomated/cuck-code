/**
 * Who is offered which accounts section (accounts phase 2f; src/app/shell/account/account-access.ts and the sections'
 * `shown` in src/app/shell/settings-sections.ts): People to this app's admins; Organization to whoever runs the shared
 * organization the device acts in (its owners and admins) and to this app's admins; Your password to anyone signed
 * in. They sit in General between Notifications and About, and the settings dialog lists only the ones offered.
 */
import { cleanup, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BuiltInRoleId, MyOrganization, MyOrganizationList } from '../../../src/api/contract/index.ts';
import { accountAccessOf, NO_ACCOUNT_ACCESS } from '../../../src/app/shell/account/account-access.ts';
import { SHELL_SETTINGS_SECTIONS } from '../../../src/app/shell/settings-sections.ts';
import { t } from '../../../src/copy/index.ts';
import { SettingsDialog } from '../../../src/features/settings/SettingsDialog.tsx';
import { SETTINGS_SECTIONS } from '../../../src/features/settings/settings-registry.ts';
import { fakeApi, ME, renderWith, sessionOf } from './harness.tsx';

vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, {
    code: { enabled: true, localMode: true },
    billing: { enabled: false },
  }),
);

// A revealed section scrolls into view (jsdom has no layout).
Element.prototype.scrollIntoView = vi.fn();

afterEach(cleanup);

const PERSONAL: MyOrganization = { id: 'org-personal', name: ME.displayName, personal: true, roleId: 'owner' };
const shared = (roleId: BuiltInRoleId): MyOrganization => ({ id: 'org-1', name: 'Northwind', personal: false, roleId });
const inOrganization = (current: MyOrganization): MyOrganizationList => ({
  organizations: current.personal ? [PERSONAL] : [PERSONAL, current],
  currentId: current.id,
});
const person = (admin: boolean) => ({ ...sessionOf(admin).user });

const IDS = ['shell-people', 'shell-organization', 'shell-password'] as const;
const sectionsShown = (access: ReturnType<typeof accountAccessOf>): string[] =>
  SHELL_SETTINGS_SECTIONS.filter(
    (section) => (IDS as readonly string[]).includes(section.id) && (section.shown?.(access) ?? true),
  ).map((section) => section.id);

describe('who is offered the accounts sections', () => {
  it('nobody signed in: none of them', () => {
    expect(accountAccessOf(null, inOrganization(PERSONAL))).toBe(NO_ACCOUNT_ACCESS);
    expect(sectionsShown(NO_ACCOUNT_ACCESS)).toEqual([]);
  });

  it('a person in their personal organization: only their password', () => {
    expect(sectionsShown(accountAccessOf(person(false), inOrganization(PERSONAL)))).toEqual(['shell-password']);
  });

  it('an owner or admin of the shared organization: it, and their password', () => {
    for (const role of ['owner', 'admin'] as const) {
      const access = accountAccessOf(person(false), inOrganization(shared(role)));
      expect(access.manages?.id).toBe('org-1');
      expect(sectionsShown(access)).toEqual(['shell-organization', 'shell-password']);
    }
  });

  it('a member or guest of it: only their password', () => {
    for (const role of ['member', 'guest'] as const) {
      const access = accountAccessOf(person(false), inOrganization(shared(role)));
      expect(access.manages).toBeNull();
      expect(sectionsShown(access)).toEqual(['shell-password']);
    }
  });

  it('this app’s admin: all three, managing a shared organization whatever their role in it', () => {
    expect(sectionsShown(accountAccessOf(person(true), inOrganization(PERSONAL)))).toEqual([...IDS]);
    const guest = accountAccessOf(person(true), inOrganization(shared('guest')));
    expect(guest.manages?.id).toBe('org-1');
    expect(sectionsShown(guest)).toEqual([...IDS]);
  });

  it('the organizations not in yet: nothing about one', () => {
    expect(accountAccessOf(person(false), undefined)).toEqual({ signedIn: true, appAdmin: false, manages: null });
  });

  it('they sit in General, between Notifications and About', () => {
    const general = SETTINGS_SECTIONS.filter((section) => section.group === 'general').map((section) => section.id);
    const at = (id: string) => general.indexOf(id);
    for (const id of IDS) {
      expect(at(id)).toBeGreaterThan(at('notifications'));
      expect(at(id)).toBeLessThan(at('about'));
    }
  });
});

describe('the settings dialog lists only the sections offered', () => {
  function renderGeneral(admin: boolean, current: MyOrganization) {
    const { api } = fakeApi({
      getSession: () => Promise.resolve(sessionOf(admin)),
      listMyOrganizations: () => Promise.resolve(inOrganization(current)),
      getSettings: () => new Promise<never>(() => undefined),
      listPeople: () => new Promise<never>(() => undefined),
      listOrganizationMembers: () => new Promise<never>(() => undefined),
    });
    renderWith(<SettingsDialog open onOpenChange={() => undefined} address="general" />, api);
  }
  const heading = (key: 'people' | 'organization' | 'password') =>
    screen.queryByRole('heading', { level: 3, name: t(`shell.accounts.${key}`) });

  it('a person who runs nothing sees Your password only', async () => {
    renderGeneral(false, PERSONAL);
    expect(await screen.findByRole('heading', { level: 3, name: t('shell.accounts.password') })).toBeInTheDocument();
    expect(heading('people')).toBeNull();
    expect(heading('organization')).toBeNull();
  });

  it('this app’s admin sees People, Organization and Your password', async () => {
    renderGeneral(true, shared('owner'));
    expect(await screen.findByRole('heading', { level: 3, name: t('shell.accounts.people') })).toBeInTheDocument();
    expect(heading('organization')).toBeInTheDocument();
    expect(heading('password')).toBeInTheDocument();
  });
});
