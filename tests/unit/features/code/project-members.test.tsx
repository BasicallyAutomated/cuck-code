/**
 * The Code tab's Members panel (A1.3) against the in-process MockBackend: its four states, adding a person by address
 * and removing one (confirmed), the refusals the server answers (a toast, nothing changed), and a personal project
 * saying it has none. The server's rules are proven in server/features/code/projects-members.test.ts.
 */
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CodeProject, EndpointId } from '../../../../src/api/contract/index.ts';
import { createInProcessApiClient, type ApiClientHandle } from '../../../../src/api/index.ts';
import { t } from '../../../../src/copy/index.ts';
import { ProjectMembers } from '../../../../src/features/code/views/members/MembersView.tsx';
import { SAMPLE_PROJECT_ID } from '../../../../src/mocks/code.mock.ts';
import type { EndpointVariant } from '../../../../src/mocks/scenario.ts';
import { createTestServices, TestProviders } from '../../shell/harness.tsx';

const handles: ApiClientHandle[] = [];
afterEach(() => {
  cleanup();
  for (const handle of handles.splice(0)) handle.dispose();
});

const PROJECT: Pick<CodeProject, 'id' | 'name' | 'scope'> = { id: SAMPLE_PROJECT_ID, name: 'Tiny math', scope: 'org' };

function open(
  endpoints: Partial<Record<EndpointId, EndpointVariant>> = {},
  project: Pick<CodeProject, 'id' | 'name' | 'scope'> = PROJECT,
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
    add: vi.spyOn(api, 'addCodeProjectMember'),
    remove: vi.spyOn(api, 'removeCodeProjectMember'),
  };
  render(
    <TestProviders services={createTestServices({ api, apiHandle })}>
      <ProjectMembers project={project} />
    </TestProviders>,
  );
  return { spies, user: userEvent.setup() };
}

async function region(): Promise<HTMLElement> {
  const regions = await screen.findAllByRole('region', { name: t('projectMembers.regionLabel') });
  const view = regions.find((element) => element.hasAttribute('aria-busy'));
  if (view === undefined) throw new Error('no state region');
  return view;
}

const listName = () => t('projectMembers.listLabel', { project: 'Tiny math' });

describe('Members panel: four states', () => {
  it('loading is a busy named region', async () => {
    open({ listCodeProjectMembers: 'loading' });
    expect(await region()).toHaveAttribute('aria-busy', 'true');
  });
  it('error shows its title and a retry', async () => {
    open({ listCodeProjectMembers: 'error' });
    const alert = await within(await region()).findByRole('alert');
    expect(alert).toHaveTextContent(t('projectMembers.errorTitle'));
    expect(within(alert).getByRole('button', { name: t('errors.retry') })).toBeInTheDocument();
  });
  it('empty says nobody was added, and still offers the add form', async () => {
    open({ listCodeProjectMembers: 'empty' });
    expect(await screen.findByText(t('projectMembers.empty'))).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: t('projectMembers.email') })).toBeInTheDocument();
  });
  it('populated lists the members, oldest first', async () => {
    open();
    const list = await screen.findByRole('list', { name: listName() });
    expect(
      within(list)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual([expect.stringContaining('Grace Hopper'), expect.stringContaining('Alan Turing')]);
  });
  it('a personal project lists its members like any other (2026-12-04: any project is shared)', async () => {
    const { spies } = open({}, { ...PROJECT, scope: 'personal' });
    const list = await screen.findByRole('list', { name: listName() });
    expect(within(list).getAllByRole('listitem').length).toBeGreaterThan(0);
    expect(spies.list).toHaveBeenCalled();
  });
});

describe('Members panel: changes', () => {
  it('adds a person by address and removes one after asking', async () => {
    const { user, spies } = open();
    const list = await screen.findByRole('list', { name: listName() });
    await user.type(screen.getByRole('textbox', { name: t('projectMembers.email') }), 'linus@example.com');
    await user.click(screen.getByRole('button', { name: t('projectMembers.add') }));
    await waitFor(() => {
      expect(spies.add).toHaveBeenCalledWith(SAMPLE_PROJECT_ID, { email: 'linus@example.com' });
    });
    expect(await within(list).findByText('Linus Ek')).toBeInTheDocument();
    const grace = within(list).getByText('Grace Hopper').closest('li') as HTMLElement;
    await user.click(within(grace).getByRole('button', { name: t('projectMembers.remove') }));
    const dialog = await screen.findByRole('alertdialog');
    await user.click(within(dialog).getByRole('button', { name: t('projectMembers.remove') }));
    await waitFor(() => {
      expect(spies.remove).toHaveBeenCalledWith(SAMPLE_PROJECT_ID, 'user-grace');
    });
    await waitFor(() => {
      expect(within(list).queryByText('Grace Hopper')).toBeNull();
    });
  });

  it('an address with no account is refused with a toast, and the list is unchanged', async () => {
    const { user } = open();
    const list = await screen.findByRole('list', { name: listName() });
    await user.type(screen.getByRole('textbox', { name: t('projectMembers.email') }), 'nobody@example.com');
    await user.click(screen.getByRole('button', { name: t('projectMembers.add') }));
    expect(await screen.findByText(t('projectMembers.addFailed'))).toBeInTheDocument();
    expect(within(list).getAllByRole('listitem')).toHaveLength(2);
  });

  it('a refused removal shows the failure and keeps the member', async () => {
    const { user } = open({ removeCodeProjectMember: 'error' });
    const list = await screen.findByRole('list', { name: listName() });
    const alan = within(list).getByText('Alan Turing').closest('li') as HTMLElement;
    await user.click(within(alan).getByRole('button', { name: t('projectMembers.remove') }));
    await user.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: t('projectMembers.remove') }),
    );
    expect(await screen.findByText(t('projectMembers.removeFailed'))).toBeInTheDocument();
    expect(within(list).getByText('Alan Turing')).toBeInTheDocument();
  });
});
