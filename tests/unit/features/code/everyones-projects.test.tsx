/**
 * An admin's "Everyone's projects" (accounts phase 3c; 2026-12-04, decision 2), against the in-process
 * MockBackend (its sample person is an admin): the switch on the Code tab's home, the list read with `scope=all`
 * (never mixed into the admin's own), each card naming its owner, a card opening its project by link, and the
 * section's four states. Someone who is not an admin is offered no switch, and a link to it shows their own projects
 * without ever asking for everyone's.
 */
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { EndpointId } from '../../../../src/api/contract/index.ts';
import { createInProcessApiClient, type ApiClientHandle } from '../../../../src/api/index.ts';
import { t } from '../../../../src/copy/index.ts';
import { CODE_PROJECT_PARAM, CODE_PROJECTS_VIEW_PARAM } from '../../../../src/features/code/params.ts';
import { everyonesProjectsPath } from '../../../../src/features/code/views/project-groups/paths.ts';
import { ProjectList } from '../../../../src/features/code/views/ProjectList.tsx';
import { MOCK_SESSION } from '../../../../src/mocks/auth.mock.ts';
import { OTHER_PEOPLES_PROJECTS, SAMPLE_PROJECT } from '../../../../src/mocks/code.mock.ts';
import type { EndpointVariant } from '../../../../src/mocks/scenario.ts';
import { createTestServices, renderRoutes } from '../../shell/harness.tsx';

// Admins, and so everyone's projects, exist where the build has people (`code.localMode`): pinned on.
vi.mock('../../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../../setup/capabilities.ts')).withSwitches(importOriginal, {
    code: { enabled: true, localMode: true },
  }),
);

const handles: ApiClientHandle[] = [];
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  for (const handle of handles.splice(0)) handle.dispose();
});

function open({
  at = '/code',
  admin = true,
  endpoints = {},
}: {
  readonly at?: string;
  readonly admin?: boolean;
  readonly endpoints?: Partial<Record<EndpointId, EndpointVariant>>;
} = {}) {
  const handle = createInProcessApiClient({
    scenario: {
      global: 'populated',
      endpoints: Object.fromEntries(Object.entries(endpoints).map(([id, variant]) => [id, { variant }])),
    },
    seed: 1,
    deltaSink: () => undefined,
    latencyScale: 0,
  });
  handles.push(handle);
  const api = handle.client;
  if (!admin)
    vi.spyOn(api, 'getSession').mockResolvedValue({ ...MOCK_SESSION, user: { ...MOCK_SESSION.user, admin: false } });
  const list = vi.spyOn(api, 'listCodeProjects');
  const { router } = renderRoutes([{ path: '/code', element: <ProjectList /> }], {
    services: createTestServices({ api, apiHandle: handle }),
    initialEntries: [at],
  });
  return { list, router, user: userEvent.setup() };
}

const everyoneSwitch = () => screen.findByRole('button', { name: t('code.projects.view.everyone') });
const askedForEveryone = (list: ReturnType<typeof open>['list']) =>
  list.mock.calls.some(([query]) => query.scope === 'all');

async function everyoneRegion(): Promise<HTMLElement> {
  const regions = await screen.findAllByRole('region', { name: t('code.projects.everyone.regionLabel') });
  const view = regions.find((element) => element.hasAttribute('aria-busy'));
  if (view === undefined) throw new Error('no state region');
  return view;
}

describe('Everyone’s projects (admins)', () => {
  it('an admin switches to it: every project, each card naming its owner, apart from their own list', async () => {
    const { list, router, user } = open();
    // Their own view first: their projects, no one else's.
    const own = await screen.findByRole('list', { name: t('code.projects.gridLabel') });
    await within(own).findByRole('heading', { level: 3, name: SAMPLE_PROJECT.name });
    expect(within(own).queryByRole('heading', { level: 3, name: 'Compiler notes' })).toBeNull();
    expect(askedForEveryone(list)).toBe(false);
    expect(await screen.findByRole('button', { name: t('code.projects.view.mine') })).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    await user.click(await everyoneSwitch());
    await waitFor(() => {
      expect(new URLSearchParams(router.state.location.search).get(CODE_PROJECTS_VIEW_PARAM)).toBe('everyone');
    });
    const grid = await screen.findByRole('list', { name: t('code.projects.everyone.gridLabel') });
    const owners: Record<string, string> = {
      'Compiler notes': 'Grace Hopper',
      'Northwind storefront': 'Northwind',
      Runbooks: t('code.projects.owner.server'),
    };
    for (const [name, owner] of Object.entries(owners)) {
      const heading = await within(grid).findByRole('heading', { level: 3, name });
      expect(within(heading.closest('li') as HTMLElement).getByText(owner)).toBeInTheDocument();
    }
    // The admin's own projects are among everyone's, named by their owner too.
    expect(within(grid).getByRole('heading', { level: 3, name: SAMPLE_PROJECT.name })).toBeInTheDocument();
    expect(within(grid).getAllByRole('heading', { level: 3 })).toHaveLength(1 + OTHER_PEOPLES_PROJECTS.length);
    expect(askedForEveryone(list)).toBe(true);
    // The person's own sections are not part of it.
    expect(screen.queryByRole('list', { name: t('code.projects.gridLabel') })).toBeNull();
    expect(screen.queryByRole('button', { name: t('code.folders.new') })).toBeNull();

    // A card opens its project by link (an admin may open any).
    await user.click(within(grid).getByRole('button', { name: t('code.projects.open', { name: 'Compiler notes' }) }));
    await waitFor(() => {
      expect(new URLSearchParams(router.state.location.search).get(CODE_PROJECT_PARAM)).toBe('proj-grace-compiler');
    });
  });

  it('switches back to the person’s own projects', async () => {
    const { router, user } = open({ at: everyonesProjectsPath() });
    await screen.findByRole('list', { name: t('code.projects.everyone.gridLabel') });
    await user.click(screen.getByRole('button', { name: t('code.projects.view.mine') }));
    await screen.findByRole('list', { name: t('code.projects.gridLabel') });
    expect(new URLSearchParams(router.state.location.search).get(CODE_PROJECTS_VIEW_PARAM)).toBeNull();
  });

  it('loading is a busy named region', async () => {
    open({ at: everyonesProjectsPath(), endpoints: { listCodeProjects: 'loading' } });
    expect(await everyoneRegion()).toHaveAttribute('aria-busy', 'true');
  });

  it('error shows its title and a retry', async () => {
    open({ at: everyonesProjectsPath(), endpoints: { listCodeProjects: 'error' } });
    const alert = await within(await everyoneRegion()).findByRole('alert');
    expect(alert).toHaveTextContent(t('code.projects.everyone.errorTitle'));
    expect(within(alert).getByRole('button', { name: t('errors.retry') })).toBeInTheDocument();
  });

  it('empty says no one has a project yet', async () => {
    open({ at: everyonesProjectsPath(), endpoints: { listCodeProjects: 'empty' } });
    expect(
      await within(await everyoneRegion()).findByText(t('code.projects.everyone.empty.title')),
    ).toBeInTheDocument();
  });
});

describe('Everyone’s projects is an admin’s alone', () => {
  it('someone who is not an admin gets no switch, and its link shows their own projects, never asking for everyone’s', async () => {
    const { list } = open({ admin: false, at: everyonesProjectsPath() });
    const own = await screen.findByRole('list', { name: t('code.projects.gridLabel') });
    await within(own).findByRole('heading', { level: 3, name: SAMPLE_PROJECT.name });
    expect(screen.queryByRole('button', { name: t('code.projects.view.everyone') })).toBeNull();
    expect(screen.queryByRole('group', { name: t('code.projects.view.label') })).toBeNull();
    expect(screen.queryByRole('list', { name: t('code.projects.everyone.gridLabel') })).toBeNull();
    expect(askedForEveryone(list)).toBe(false);
  });

  it('negative control: the same link, for an admin, does ask for everyone’s', async () => {
    const { list } = open({ at: everyonesProjectsPath() });
    await screen.findByRole('list', { name: t('code.projects.everyone.gridLabel') });
    expect(askedForEveryone(list)).toBe(true);
  });
});
