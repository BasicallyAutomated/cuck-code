/**
 * The Members panel after the walk of accounts phase 3 (2026-12-04), against the in-process MockBackend: whose project
 * it is leads the panel (a member saw only themselves); a phone reaches it from its More view (no side bar there);
 * and its side-bar tab has a glyph of its own (the strip shows icons only; Shared files had the same one).
 */
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CodeProject, CodeProjectMemberList } from '../../../../src/api/contract/index.ts';
import { createInProcessApiClient, type ApiClient, type ApiClientHandle } from '../../../../src/api/index.ts';
import { t } from '../../../../src/copy/index.ts';
import { SIDEBAR_PANELS } from '../../../../src/features/code/panels/builtin.ts';
import { LANE_PANELS, panelsFor } from '../../../../src/features/code/panels/registry.ts';
import { WorkspaceContext, type WorkspaceValue } from '../../../../src/features/code/state/workspace.ts';
import { ProjectMembers } from '../../../../src/features/code/views/members/MembersView.tsx';
import { panel, phonePanel } from '../../../../src/features/code/views/members/panel.tsx';
import { PhoneMembers } from '../../../../src/features/code/views/members/PhoneMembers.tsx';
import { SAMPLE_PROJECT_ID } from '../../../../src/mocks/code.mock.ts';
import type { LayoutClass } from '../../../../src/lib/layout.ts';
import { createFakeLayoutController, createTestServices, TestProviders } from '../../shell/harness.tsx';

const handles: ApiClientHandle[] = [];
afterEach(() => {
  cleanup();
  for (const handle of handles.splice(0)) handle.dispose();
});

type Project = Pick<CodeProject, 'id' | 'name' | 'scope'>;
const PROJECT: Project = { id: SAMPLE_PROJECT_ID, name: 'Tiny math', scope: 'personal' };
const ME = 'user-me';
const listName = () => t('projectMembers.listLabel', { project: 'Tiny math' });

/** Renders `children` over the in-process MockBackend (in `layout`; `prepare` sees its client first). */
function renderWith(children: ReactNode, layout?: LayoutClass, prepare?: (api: ApiClient) => void) {
  const handle = createInProcessApiClient({
    scenario: { global: 'populated', endpoints: {} },
    seed: 1,
    deltaSink: () => undefined,
    latencyScale: 0,
  });
  handles.push(handle);
  prepare?.(handle.client);
  render(
    <TestProviders
      services={createTestServices({ api: handle.client, apiHandle: handle })}
      {...(layout === undefined ? {} : { layout: createFakeLayoutController(layout) })}
    >
      {children}
    </TestProviders>,
  );
}

/** The panel as `ME`, a member who may not change the project, with `owner` as the server answers it; its list. */
async function asMember(owner: CodeProjectMemberList['owner'], project: Project = PROJECT) {
  renderWith(<ProjectMembers project={project} />, undefined, (api) => {
    vi.spyOn(api, 'listCodeProjectMembers').mockResolvedValue({
      projectId: project.id,
      owner,
      members: [{ userId: ME, displayName: 'Carol Stone', addedAt: '2026-12-03T10:00:00.000Z' }],
      canManage: false,
      acceptsMembers: true,
      viewerId: ME,
    });
  });
  return screen.findByRole('list', { name: listName() });
}

describe('Members panel: whose project it is', () => {
  it('a member of a personal project sees its person above themselves, as its owner', async () => {
    const list = await asMember({ id: 'user-bob', name: 'Bob Ward' });
    const owner = screen.getByText('Bob Ward');
    expect(list).not.toContainElement(owner);
    expect(owner.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByText(t('projectMembers.owner'))).toBeInTheDocument();
    expect(screen.getByText(t('projectMembers.ownerPerson'))).toBeInTheDocument();
    // "You" once: on the member's own row, never on the owner's.
    expect(within(list).getByText(t('projectMembers.you'))).toBeInTheDocument();
    expect(screen.getAllByText(t('projectMembers.you'))).toHaveLength(1);
    // The member's one action stays on their row: named Leave, described by their name.
    expect(within(list).getByRole('button', { name: t('projectMembers.leave') })).toHaveAccessibleDescription(
      'Carol Stone',
    );
  });

  it("an organisation's project names the organisation; the owner reading their own is 'you' there", async () => {
    await asMember({ id: 'org-acme', name: 'Acme' }, { ...PROJECT, scope: 'org' });
    expect(screen.getByText('Acme')).toBeInTheDocument();
    expect(screen.getByText(t('projectMembers.ownerOrganization'))).toBeInTheDocument();
    cleanup();
    await asMember({ id: ME, name: 'Carol Stone' });
    expect(screen.getAllByText(t('projectMembers.you'))).toHaveLength(2);
  });

  it('a server-wide project (nobody owns it) shows no owner', async () => {
    await asMember(null, { ...PROJECT, scope: 'server' });
    expect(screen.queryByText(t('projectMembers.owner'))).toBeNull();
  });
});

describe('Members panel on a phone', () => {
  const phone = (layout: LayoutClass) => {
    const workspace = { project: { ...PROJECT, scope: 'org' } } as unknown as WorkspaceValue;
    renderWith(
      <WorkspaceContext value={workspace}>
        <PhoneMembers />
      </WorkspaceContext>,
      layout,
    );
    return userEvent.setup();
  };

  it('is a sheet opener on the More view (`-phone`, the agent slot), for every project', () => {
    expect(phonePanel.id.endsWith('-phone')).toBe(true);
    for (const kind of ['server', 'local'] as const) {
      const workspace = { backend: { kind } } as unknown as WorkspaceValue;
      expect(panelsFor('agent', [], workspace).map((one) => one.id)).toContain('members-phone');
    }
  });

  it('opens the panel as a sheet: whose project it is and who it is shared with', async () => {
    const user = phone('compact');
    await user.click(screen.getByRole('button', { name: t('projectMembers.label') }));
    const sheet = await screen.findByRole('dialog', { name: t('projectMembers.label') });
    const list = await within(sheet).findByRole('list', { name: listName() });
    expect(within(list).getByText('Grace Hopper')).toBeInTheDocument();
    expect(within(sheet).getByText(t('projectMembers.owner'))).toBeInTheDocument();
  });

  it('draws nothing where the side bar has the tab', () => {
    phone('expanded');
    expect(screen.queryByRole('button', { name: t('projectMembers.label') })).toBeNull();
  });
});

it("the side bar's Members tab has a glyph no other tab there has, Shared files' included", () => {
  const others = [...SIDEBAR_PANELS, ...LANE_PANELS].filter((one) => one.slot === 'sidebar' && one.id !== panel.id);
  expect(others.map((one) => one.id)).toContain('shared-files');
  expect(others.filter((one) => one.icon === panel.icon).map((one) => one.id)).toEqual([]);
  expect(phonePanel.icon).toBe(panel.icon);
});
