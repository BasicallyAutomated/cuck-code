/**
 * Whose a project is, on its card (accounts phase 3c; 2026-12-04): the chip's rule (./owner-chip.ts, pure) for
 * every scope and viewer, and the cards of the projects home against the in-process MockBackend: Personal in the
 * Personal view, the organisation's name in an organisation's view, Shared with you for someone else's project.
 */
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CodeProject, CursorPage, MyOrganizationList } from '../../../../src/api/contract/index.ts';
import { createInProcessApiClient, type ApiClientHandle } from '../../../../src/api/index.ts';
import { t } from '../../../../src/copy/index.ts';
import { ProjectList } from '../../../../src/features/code/views/ProjectList.tsx';
import { projectChipOf, type ChipViewer } from '../../../../src/features/code/views/project-groups/owner-chip.ts';
import { SAMPLE_PROJECT } from '../../../../src/mocks/code.mock.ts';
import { MY_ORGANIZATIONS, SHARED_ORGANIZATION } from '../../../../src/mocks/organizations.mock.ts';
import { MOCK_PERSON } from '../../../../src/mocks/person.mock.ts';
import { DEFAULT_SCENARIO } from '../../../../src/mocks/scenario.ts';
import { createTestServices, renderRoutes } from '../../shell/harness.tsx';

// Whose a project is (a person's, an organisation's) shows where the build has people (`code.localMode`): pinned on.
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

const ME = 'user-me';
const MY_PERSONAL_ORG = 'org-me';
const ACME = 'org-acme';
const personal: ChipViewer = { personId: ME, personalOrgId: MY_PERSONAL_ORG, currentOrgId: null, appAdmin: false };
const inAcme: ChipViewer = { ...personal, currentOrgId: ACME };

const project = (scope: CodeProject['scope'], owner: CodeProject['owner']): Pick<CodeProject, 'scope' | 'owner'> =>
  owner === undefined ? { scope } : { scope, owner };

describe('the owner chip’s rule', () => {
  it('in the person’s own view: Personal, the organisation’s name, Shared with you, Server', () => {
    expect(projectChipOf(project('personal', { id: ME, name: 'Me' }), personal)).toEqual({ kind: 'personal' });
    // A project of their personal organisation (every project from before accounts) is theirs too.
    expect(projectChipOf(project('org', { id: MY_PERSONAL_ORG, name: 'Me' }), personal)).toEqual({ kind: 'personal' });
    expect(projectChipOf(project('org', { id: ACME, name: 'Acme' }), inAcme)).toEqual({
      kind: 'organization',
      name: 'Acme',
    });
    // Someone else's personal project, or another organisation's, is one shared with them.
    expect(projectChipOf(project('personal', { id: 'user-ana', name: 'Ana' }), personal)).toEqual({ kind: 'shared' });
    expect(projectChipOf(project('org', { id: 'org-beta', name: 'Beta' }), personal)).toEqual({ kind: 'shared' });
    expect(projectChipOf(project('org', { id: 'org-beta', name: 'Beta' }), inAcme)).toEqual({ kind: 'shared' });
    // A server-wide project is an admin's own; anyone else has it because it was shared with them.
    expect(projectChipOf(project('server', null), { ...personal, appAdmin: true })).toEqual({ kind: 'server' });
    expect(projectChipOf(project('server', null), personal)).toEqual({ kind: 'shared' });
  });

  it('in Everyone’s projects: the owner’s name, a person’s or an organisation’s, or Server', () => {
    const admin = { ...personal, appAdmin: true };
    expect(projectChipOf(project('personal', { id: 'user-ana', name: 'Ana Lima' }), admin, true)).toEqual({
      kind: 'person',
      name: 'Ana Lima',
    });
    expect(projectChipOf(project('personal', { id: ME, name: 'Me Myself' }), admin, true)).toEqual({
      kind: 'person',
      name: 'Me Myself',
    });
    expect(projectChipOf(project('org', { id: ACME, name: 'Acme' }), admin, true)).toEqual({
      kind: 'organization',
      name: 'Acme',
    });
    expect(projectChipOf(project('server', null), admin, true)).toEqual({ kind: 'server' });
  });

  it('draws nothing it cannot know: no owner answered, the person or their organisations still loading', () => {
    expect(projectChipOf(project('personal', undefined), personal)).toBeNull();
    const loading: ChipViewer = { personId: null, personalOrgId: null, currentOrgId: null, appAdmin: false };
    expect(projectChipOf(project('personal', { id: ME, name: 'Me' }), loading)).toBeNull();
    expect(projectChipOf(project('org', { id: ACME, name: 'Acme' }), loading)).toBeNull();
    // A nameless owner (gone from the server) has no name to show.
    expect(projectChipOf(project('org', { id: ACME, name: '' }), inAcme)).toBeNull();
  });
});

function mockApi(): ApiClientHandle {
  const handle = createInProcessApiClient({
    scenario: DEFAULT_SCENARIO,
    seed: 1,
    deltaSink: () => undefined,
    latencyScale: 0,
  });
  handles.push(handle);
  return handle;
}

function renderHome(handle: ApiClientHandle) {
  return renderRoutes([{ path: '/code', element: <ProjectList /> }], {
    services: createTestServices({ api: handle.client, apiHandle: handle }),
    initialEntries: ['/code'],
  });
}

/** The card whose heading is `name`, once it shows. */
async function card(name: string): Promise<HTMLElement> {
  const grid = await screen.findByRole('list', { name: t('code.projects.gridLabel') });
  const heading = await within(grid).findByRole('heading', { level: 3, name });
  return heading.closest('li') as HTMLElement;
}

describe('the projects home’s cards say whose each project is', () => {
  it('in the Personal view: Personal for the person’s own (personal, or their personal organisation’s)', async () => {
    const handle = mockApi();
    await handle.client.createCodeProject({ name: 'Diary', scope: 'personal', source: { kind: 'empty' } });
    renderHome(handle);
    for (const name of ['Diary', SAMPLE_PROJECT.name]) {
      await waitFor(async () => {
        expect(within(await card(name)).getByText(t('code.projects.owner.personal'))).toBeInTheDocument();
      });
    }
  });

  it('in an organisation’s view: its name; someone else’s project shared with the person: Shared with you', async () => {
    const handle = mockApi();
    const api = handle.client;
    const mine: MyOrganizationList = { organizations: MY_ORGANIZATIONS, currentId: SHARED_ORGANIZATION.id };
    vi.spyOn(api, 'listMyOrganizations').mockResolvedValue(mine);
    const listed: CursorPage<CodeProject> = {
      data: [
        {
          ...SAMPLE_PROJECT,
          id: 'p-shared',
          name: 'Ana’s notes',
          owner: { id: 'user-ana', name: 'Ana Lima' },
          scope: 'personal',
        },
        {
          ...SAMPLE_PROJECT,
          id: 'p-org',
          name: 'Storefront',
          owner: { id: SHARED_ORGANIZATION.id, name: SHARED_ORGANIZATION.name },
        },
      ],
      prevCursor: null,
      nextCursor: null,
    };
    vi.spyOn(api, 'listCodeProjects').mockResolvedValue(listed);
    renderHome(handle);
    await waitFor(async () => {
      expect(within(await card('Storefront')).getByText(SHARED_ORGANIZATION.name)).toBeInTheDocument();
    });
    const shared = await card('Ana’s notes');
    expect(within(shared).getByText(t('code.projects.owner.shared'))).toBeInTheDocument();
    // Never the owner's own name in the person's own view: that is Everyone's projects'.
    expect(within(shared).queryByText('Ana Lima')).toBeNull();
    expect(within(shared).queryByText(MOCK_PERSON.displayName)).toBeNull();
  });
});
