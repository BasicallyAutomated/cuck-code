/**
 * Sharing a project with people picked from a list (accounts phase 3c; 2026-12-04, decision 3), against the
 * in-process MockBackend: the Members panel offers everyone here who is not a member yet (`listShareablePeople`),
 * adds the picked ones by id, and says so when nobody is left; a personal project is shared like any other; and the
 * panel is offered in local mode too.
 */
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CodeProject, EndpointId } from '../../../../src/api/contract/index.ts';
import { createInProcessApiClient, type ApiClientHandle } from '../../../../src/api/index.ts';
import { t } from '../../../../src/copy/index.ts';
import { panelsFor } from '../../../../src/features/code/panels/registry.ts';
import type { WorkspaceValue } from '../../../../src/features/code/state/workspace.ts';
import { ProjectMembers } from '../../../../src/features/code/views/members/MembersView.tsx';
import { panel } from '../../../../src/features/code/views/members/panel.tsx';
import { SAMPLE_PROJECT_ID } from '../../../../src/mocks/code.mock.ts';
import type { EndpointVariant } from '../../../../src/mocks/scenario.ts';
import { createTestServices, TestProviders } from '../../shell/harness.tsx';

const handles: ApiClientHandle[] = [];
afterEach(() => {
  cleanup();
  for (const handle of handles.splice(0)) handle.dispose();
});

type Project = Pick<CodeProject, 'id' | 'name' | 'scope'>;
const PERSONAL: Project = { id: SAMPLE_PROJECT_ID, name: 'Tiny math', scope: 'personal' };

function open(
  project: Project = PERSONAL,
  endpoints: Partial<Record<EndpointId, EndpointVariant>> = {},
  readOnly = false,
) {
  const apiHandle = createInProcessApiClient({
    scenario: {
      global: 'populated',
      endpoints: Object.fromEntries(Object.entries(endpoints).map(([id, variant]) => [id, { variant }])),
    },
    seed: 1,
    deltaSink: () => undefined,
    latencyScale: 0,
  });
  handles.push(apiHandle);
  const api = apiHandle.client;
  const spies = {
    list: vi.spyOn(api, 'listCodeProjectMembers'),
    shareable: vi.spyOn(api, 'listShareablePeople'),
    add: vi.spyOn(api, 'addCodeProjectMember'),
  };
  // Someone who may not change the project (a member): the server answers `canManage: false`.
  if (readOnly) {
    spies.list.mockResolvedValue({
      projectId: project.id,
      owner: null,
      members: [],
      canManage: false,
      acceptsMembers: true,
      viewerId: 'user-001',
    });
  }
  render(
    <TestProviders services={createTestServices({ api, apiHandle })}>
      <ProjectMembers project={project} />
    </TestProviders>,
  );
  return { spies, user: userEvent.setup() };
}

const memberList = () => screen.findByRole('list', { name: t('projectMembers.listLabel', { project: 'Tiny math' }) });

describe('Members panel: sharing with people picked from a list', () => {
  it('a personal project lists its members and shares with someone picked by name', async () => {
    const { spies, user } = open();
    const list = await memberList();
    expect(spies.list).toHaveBeenCalledWith(SAMPLE_PROJECT_ID, expect.anything());
    // The old "personal project" notice (its copy key went in 4a) never shows: a personal project is shared too.
    expect(screen.queryByText('A personal project is yours alone: it has no members.')).toBeNull();

    await user.click(await screen.findByRole('button', { name: t('projectMembers.pick') }));
    const dialog = await screen.findByRole('dialog', { name: t('projectMembers.pickTitle', { project: 'Tiny math' }) });
    const search = within(dialog).getByRole('combobox', { name: t('projectMembers.pickLabel') });
    await user.click(search);
    await user.type(search, 'i');
    const options = await within(document.body).findAllByRole('option');
    const names = options.map((option) => option.textContent);
    // Only people who are not members yet: Linus, never Grace or Alan.
    expect(names.some((name) => name.includes('Linus Ek'))).toBe(true);
    expect(names.some((name) => name.includes('Grace Hopper') || name.includes('Alan Turing'))).toBe(false);
    await user.click(options.find((option) => option.textContent.includes('Linus Ek')) as HTMLElement);
    await user.click(within(dialog).getByRole('button', { name: t('projectMembers.pickSubmit') }));

    await waitFor(() => {
      expect(spies.add).toHaveBeenCalledWith(SAMPLE_PROJECT_ID, { userId: 'user-linus' });
    });
    expect(await within(list).findByText('Linus Ek')).toBeInTheDocument();
    expect(
      await screen.findByText(t('projectMembers.shared.one', { name: 'Linus Ek', project: 'Tiny math' })),
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    // Linus is a member now: nobody is left to pick.
    expect(await screen.findByText(t('projectMembers.nobodyToPick'))).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: t('projectMembers.pick') })).toBeNull();
  });

  it('typing an address still adds someone', async () => {
    const { spies, user } = open();
    await memberList();
    await user.type(screen.getByRole('textbox', { name: t('projectMembers.email') }), 'linus@example.com');
    await user.click(screen.getByRole('button', { name: t('projectMembers.add') }));
    await waitFor(() => {
      expect(spies.add).toHaveBeenCalledWith(SAMPLE_PROJECT_ID, { email: 'linus@example.com' });
    });
  });

  it('when nobody is left to pick, says so instead of offering the picker', async () => {
    open(PERSONAL, { listShareablePeople: 'empty' });
    expect(await screen.findByText(t('projectMembers.nobodyToPick'))).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: t('projectMembers.pick') })).toBeNull();
  });

  it('the people failing to load says why in the picker', async () => {
    const { user } = open(PERSONAL, { listShareablePeople: 'error' });
    await user.click(await screen.findByRole('button', { name: t('projectMembers.pick') }));
    const dialog = await screen.findByRole('dialog', { name: t('projectMembers.pickTitle', { project: 'Tiny math' }) });
    expect(await within(dialog).findByText(t('errors.code.forbidden'))).toBeInTheDocument();
  });

  it('someone who may not change the project gets no picker, and the people are never asked for', async () => {
    const { spies } = open(PERSONAL, {}, true);
    expect(await screen.findByText(t('projectMembers.readOnly'))).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: t('projectMembers.pick') })).toBeNull();
    expect(screen.queryByText(t('projectMembers.nobodyToPick'))).toBeNull();
    expect(spies.shareable).not.toHaveBeenCalled();
  });
});

describe('Members panel: offered for every project, in local mode too', () => {
  it('is in the side bar for a server sandbox and for a local folder', () => {
    for (const kind of ['server', 'local'] as const) {
      const workspace = { backend: { kind } } as unknown as WorkspaceValue;
      expect(panelsFor('sidebar', [panel], workspace, []).map((one) => one.id)).toEqual(['members']);
    }
  });
});
