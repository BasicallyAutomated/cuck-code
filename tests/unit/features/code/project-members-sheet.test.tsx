/**
 * The Members panel after the walk of accounts phase 3 on ci-a (2026-12-04), against the in-process MockBackend: a
 * member's panel says once who may add or remove members (its intro said it too); and on a phone, where the panel is a
 * sheet, Share's list closes on a pick, its dialog dims the sheet under it, and what the share did is said in the
 * sheet, not in a toast over the sheet's own form.
 */
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CodeProject } from '../../../../src/api/contract/index.ts';
import { createInProcessApiClient, type ApiClient, type ApiClientHandle } from '../../../../src/api/index.ts';
import { t } from '../../../../src/copy/index.ts';
import { WorkspaceContext, type WorkspaceValue } from '../../../../src/features/code/state/workspace.ts';
import { ProjectMembers } from '../../../../src/features/code/views/members/MembersView.tsx';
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

/** How often `text` says `phrase`. */
const times = (text: string, phrase: string): number => text.split(phrase).length - 1;

describe('Members panel: who may add or remove members is said once', () => {
  it('a member reads it once: the intro says what members do, the panel’s end who changes them', async () => {
    renderWith(<ProjectMembers project={PROJECT} />, undefined, (api) => {
      vi.spyOn(api, 'listCodeProjectMembers').mockResolvedValue({
        projectId: PROJECT.id,
        owner: { id: 'user-bob', name: 'Bob Ward' },
        members: [{ userId: 'user-me', displayName: 'Carol Stone', addedAt: '2026-12-03T10:00:00.000Z' }],
        canManage: false,
        acceptsMembers: true,
        viewerId: 'user-me',
      });
    });
    const note = await screen.findByText(t('projectMembers.readOnly'));
    const panel = screen.getByRole('region', { name: t('projectMembers.label') });
    expect(screen.getByText(t('projectMembers.intro'))).toBeInTheDocument();
    // The walk's panel: "…; only someone who may change the project adds or removes them." then the note again.
    expect(times(panel.textContent, 'adds or removes')).toBe(1);
    expect(note.textContent).toContain('adds or removes');
  });
});

describe('Members panel on a phone: Share from the sheet', () => {
  it('a pick closes the list; the dialog dims the sheet; the sheet says what the share did, no toast does', async () => {
    const user = userEvent.setup();
    const workspace = { project: PROJECT } as unknown as WorkspaceValue;
    renderWith(
      <WorkspaceContext value={workspace}>
        <PhoneMembers />
      </WorkspaceContext>,
      'compact',
    );
    await user.click(screen.getByRole('button', { name: t('projectMembers.label') }));
    const sheet = await screen.findByRole('dialog', { name: t('projectMembers.label') });
    const backdrops = () => document.querySelectorAll('[role="presentation"][class*="backdrop"]').length;
    const underSheet = backdrops();
    await user.click(await within(sheet).findByRole('button', { name: t('projectMembers.pick') }));
    const dialog = await screen.findByRole('dialog', { name: t('projectMembers.pickTitle', { project: 'Tiny math' }) });
    // Its own scrim over the sheet's: the sheet's controls are dimmed under it.
    expect(backdrops()).toBe(underSheet + 1);

    // Picked from the list as it opens (no search): the list closes, Role and Share are in view.
    await user.click(within(dialog).getByRole('button', { name: t('ui.combobox.toggle') }));
    await user.click(await screen.findByRole('option', { name: /Linus Ek/ }));
    await waitFor(() => {
      expect(screen.queryByRole('listbox')).toBeNull();
    });
    await user.click(within(dialog).getByRole('button', { name: t('projectMembers.pickSubmit') }));

    const said = t('projectMembers.shared.one', { name: 'Linus Ek', project: 'Tiny math' });
    const status = within(sheet).getByRole('status');
    await waitFor(() => {
      expect(status).toHaveTextContent(said);
    });
    // Said there only: no toast over the sheet.
    expect(screen.getAllByText(said)).toHaveLength(1);
    expect(
      within(sheet).getByRole('list', { name: t('projectMembers.listLabel', { project: 'Tiny math' }) }),
    ).toContainElement(within(sheet).getByText('Linus Ek'));
  });

  it('on a wider layout a share still ends in a toast (the side bar has room under it)', async () => {
    const user = userEvent.setup();
    renderWith(<ProjectMembers project={PROJECT} />, 'expanded');
    await user.click(await screen.findByRole('button', { name: t('projectMembers.pick') }));
    const dialog = await screen.findByRole('dialog', { name: t('projectMembers.pickTitle', { project: 'Tiny math' }) });
    await user.click(within(dialog).getByRole('button', { name: t('ui.combobox.toggle') }));
    await user.click(await screen.findByRole('option', { name: /Linus Ek/ }));
    await user.click(within(dialog).getByRole('button', { name: t('projectMembers.pickSubmit') }));
    const said = t('projectMembers.shared.one', { name: 'Linus Ek', project: 'Tiny math' });
    const toasts = await screen.findByRole('region', { name: t('ui.toast.region') });
    expect(await within(toasts).findByText(said)).toBeInTheDocument();
    expect(screen.queryByRole('status', { name: said })).toBeNull();
  });
});
