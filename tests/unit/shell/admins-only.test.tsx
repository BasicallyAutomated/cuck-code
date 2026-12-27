/**
 * What only this app's admins are offered (accounts phase 3d; 2026-12-04, decision 4): the Machines tab and the
 * Settings sections that run this machine. For someone who is not an admin the rail has no Machines, its address
 * answers the not-found page, the palette has no Machines command and those sections are not listed; for an admin
 * all are there; while who is asking is unknown, nothing admin-only shows (and an admin never sees "not found" flash
 * by). Chat, Code, Agents, Approvals, Attention, the Lab and Spending stay everyone's.
 */
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import type { RouteObject } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MyOrganizationList, Session } from '../../../src/api/contract/index.ts';
import { shownTo } from '../../../src/app/features/derive.ts';
import { APP_FEATURES } from '../../../src/app/features/registry.ts';
import { sectionShown } from '../../../src/app/features/settings-sections.ts';
import { paths, ROUTE_SEGMENTS } from '../../../src/app/routes.ts';
import { accountAccessOf, NO_ACCOUNT_ACCESS } from '../../../src/app/shell/account/account-access.ts';
import { adminsOnly } from '../../../src/app/shell/account/admins-only.ts';
import { AppShell } from '../../../src/app/shell/AppShell.tsx';
import { ShellHeader } from '../../../src/app/shell/index.ts';
import type { PageRouteHandle } from '../../../src/app/shell/route-handle.ts';
import { t, type CopyText } from '../../../src/copy/index.ts';
import { SETTINGS_SECTIONS } from '../../../src/features/settings/settings-registry.ts';
import { fakeApi, ME, never, sessionOf } from '../accounts/harness.tsx';
import { createFakeLayoutController, createTestServices, renderRoutes } from './harness.tsx';

// What only admins are offered is gated where the build has people (`code.localMode`): pinned on.
vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, {
    code: { enabled: true, localMode: true },
  }),
);

afterEach(cleanup);

const MINE: MyOrganizationList = {
  organizations: [{ id: 'org-personal', name: ME.displayName, personal: true, roleId: 'owner' }],
  currentId: 'org-personal',
};
const member = accountAccessOf(sessionOf(false).user, MINE);
const admin = accountAccessOf(sessionOf(true).user, MINE);

/** The Settings sections decision 4 names (each, where this build registers it). */
const ADMIN_SECTIONS = [
  'shell-local-network',
  'shell-app-link',
  'shell-local-workers',
  'shell-local-swarm',
  'shell-local-folders',
  'shell-updates',
  'code-mcp-servers',
  'governance',
] as const;

/** The tabs that stay everyone's (each, where this build ships it). */
const EVERYONES_TABS = ['chat', 'code', 'agents', 'approvals', 'attention', 'lab', 'spend'];

describe('the rule', () => {
  it('an admin is offered what only admins are; someone signed in who is not, or nobody known, is not', () => {
    expect(adminsOnly(admin)).toBe(true);
    expect(adminsOnly(member)).toBe(false);
    expect(adminsOnly(NO_ACCOUNT_ACCESS)).toBe(false);
  });
});

describe('the Machines tab', () => {
  const ids = (access: typeof admin) => shownTo(APP_FEATURES.nav, access).map((entry) => entry.id);

  it('is in an admin’s nav and not in anyone else’s; every other tab is everyone’s', () => {
    expect(ids(admin)).toContain('fleet');
    expect(ids(member)).not.toContain('fleet');
    expect(ids(NO_ACCOUNT_ACCESS)).not.toContain('fleet');
    // Nothing else changes: the member's nav is the admin's without Machines.
    expect(ids(member)).toEqual(ids(admin).filter((id) => id !== 'fleet'));
    for (const id of EVERYONES_TABS.filter((tab) => APP_FEATURES.nav.some((entry) => entry.id === tab))) {
      expect(ids(member), id).toContain(id);
    }
  });

  it('has no "Go to" nor any other palette command for anyone but an admin', () => {
    const fleet = (access: typeof admin) =>
      shownTo(APP_FEATURES.commands, access).filter((command) => command.featureId === 'fleet');
    expect(fleet(admin).map((command) => command.id)).toContain('fleet.goTo');
    expect(fleet(member)).toEqual([]);
    // Every other feature's commands are the member's too.
    expect(shownTo(APP_FEATURES.commands, member).length).toBe(APP_FEATURES.commands.length - fleet(admin).length);
  });

  it('gates every page of the feature, and no other page', () => {
    expect([...APP_FEATURES.pageGates.keys()]).toEqual(['fleet']);
  });
});

describe('the Settings sections that run this machine', () => {
  const registered = SETTINGS_SECTIONS.filter((section) => (ADMIN_SECTIONS as readonly string[]).includes(section.id));

  it('are listed for an admin and not for anyone else', () => {
    // Always registered in this build: governance and the MCP servers (the rest follow their capabilities).
    expect(registered.map((section) => section.id)).toEqual(expect.arrayContaining(['governance', 'code-mcp-servers']));
    for (const section of registered) {
      expect(sectionShown(section, admin), section.id).toBe(true);
      expect(sectionShown(section, member), section.id).toBe(false);
      expect(sectionShown(section, NO_ACCOUNT_ACCESS), section.id).toBe(false);
    }
  });

  it('are the only ones a member loses besides the admins’ own People and Organization', () => {
    const lost = SETTINGS_SECTIONS.filter((section) => sectionShown(section, admin) && !sectionShown(section, member))
      .map((section) => section.id)
      .sort();
    expect(lost).toEqual([...registered.map((section) => section.id), 'shell-people', 'shell-organization'].sort());
  });
});

// ── the shell ───────────────────────────────────────────────────────────────────────────────────────────────────────

const MACHINES_PAGE = 'The Machines page' as CopyText;
const CHAT_PAGE = 'The chat page' as CopyText;

const routes: RouteObject[] = [
  {
    id: 'root',
    path: '/',
    // The app's own nav: every enabled feature's entry, as the person is offered it.
    Component: () => <AppShell />,
    children: [
      {
        id: 'page',
        children: [
          {
            id: 'chat',
            path: ROUTE_SEGMENTS.chat,
            handle: { pageId: 'chat', titleKey: 'shell.routes.chat' } satisfies PageRouteHandle,
            Component: () => <ShellHeader title={CHAT_PAGE} />,
          },
          {
            id: 'fleet',
            path: ROUTE_SEGMENTS.fleet,
            handle: { pageId: 'fleet', titleKey: 'shell.routes.fleet' } satisfies PageRouteHandle,
            Component: () => <ShellHeader title={MACHINES_PAGE} />,
          },
        ],
      },
    ],
  },
];

function open(path: string, session: () => Promise<Session | null>) {
  const { api, spies } = fakeApi({ getSession: session, listMyOrganizations: () => Promise.resolve(MINE) });
  renderRoutes(routes, {
    services: createTestServices({ api }),
    layout: createFakeLayoutController('expanded'),
    initialEntries: [path],
  });
  return spies;
}

const rail = () => screen.getByRole('navigation', { name: t('shell.primaryNav') });
const machinesLink = () => within(rail()).queryByRole('link', { name: t('shell.routes.fleet') });

describe('the shell for someone who is not an admin', () => {
  it('lists no Machines tab, and its address answers the not-found page, never the page', async () => {
    open(paths.route('fleet'), () => Promise.resolve(sessionOf(false)));
    expect(await screen.findByRole('heading', { level: 1, name: t('shell.notFound.title') })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: MACHINES_PAGE })).toBeNull();
    expect(machinesLink()).toBeNull();
    // The other tabs are there.
    expect(within(rail()).getByRole('link', { name: t('shell.routes.chat') })).toBeInTheDocument();
  });

  it('nobody signed in (the engine answered no person) is offered no Machines either', async () => {
    open(paths.route('fleet'), () => Promise.resolve(null));
    expect(await screen.findByRole('heading', { level: 1, name: t('shell.notFound.title') })).toBeInTheDocument();
    expect(machinesLink()).toBeNull();
  });
});

describe('the shell for an admin', () => {
  it('lists Machines and renders its page', async () => {
    open(paths.route('fleet'), () => Promise.resolve(sessionOf(true)));
    expect(await screen.findByRole('heading', { level: 1, name: MACHINES_PAGE })).toBeInTheDocument();
    await waitFor(() => {
      expect(machinesLink()).toBeInTheDocument();
    });
    expect(screen.queryByRole('heading', { name: t('shell.notFound.title') })).toBeNull();
  });
});

describe('while who is asking is unknown', () => {
  it('shows nothing admin-only: no Machines tab, and its address waits (neither the page nor not-found)', async () => {
    const spies = open(paths.route('fleet'), () => never());
    await waitFor(() => {
      expect(spies.getSession).toHaveBeenCalled();
    });
    expect(await screen.findByText(t('shell.loadingPage'))).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: MACHINES_PAGE })).toBeNull();
    expect(screen.queryByRole('heading', { name: t('shell.notFound.title') })).toBeNull();
    expect(machinesLink()).toBeNull();
  });

  it('every other page renders at once', async () => {
    open(paths.route('chat'), () => never());
    expect(await screen.findByRole('heading', { level: 1, name: CHAT_PAGE })).toBeInTheDocument();
  });
});
