/**
 * Archive and the Trash on the client (design notes 2026-12-02 § C): the projects page's Archived and Trash lists
 * (Unarchive, Restore, Delete forever, Empty trash), and the picker's Delete that moves to the Trash with an Undo.
 */
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CodeSession } from '../../../../src/api/contract/index.ts';
import { createInProcessApiClient } from '../../../../src/api/index.ts';
import { codeWorkspaceSwitches } from '../../../../src/app/code/switches.ts';
import { t } from '../../../../src/copy/index.ts';
import { createServerWorkspace } from '../../../../src/features/code/backend/server-backend.ts';
import { createAgentController } from '../../../../src/features/code/state/agent.ts';
import { SessionPicker } from '../../../../src/features/code/views/sessions/SessionPicker.tsx';
import { ShelfLists } from '../../../../src/features/code/views/sessions/ShelfSection.tsx';
import { SAMPLE_PROJECT_ID } from '../../../../src/mocks/code.mock.ts';
import { DEFAULT_SCENARIO } from '../../../../src/mocks/scenario.ts';
import { TestProviders, createTestServices } from '../../shell/harness.tsx';

afterEach(cleanup);

function setupApi() {
  const handle = createInProcessApiClient({
    scenario: DEFAULT_SCENARIO,
    seed: 1,
    deltaSink: () => undefined,
    latencyScale: 0,
  });
  return { handle, api: handle.client };
}
const titled = (api: ReturnType<typeof setupApi>['api'], title: string): Promise<CodeSession> =>
  api.startCodeSession(SAMPLE_PROJECT_ID, { title, toolHost: 'server', permissionMode: 'ask' });
const openIds = async (api: ReturnType<typeof setupApi>['api']): Promise<readonly string[]> =>
  (await api.listCodeSessions(SAMPLE_PROJECT_ID, { limit: 50 })).data.map((one) => one.id);

describe('the Archived and Trash lists', () => {
  it('lists a deleted session in the Trash; Restore brings it back, Delete forever and Empty trash remove it', async () => {
    const { handle, api } = setupApi();
    const restored = await titled(api, 'Bring me back');
    const forever = await titled(api, 'Gone for good');
    const emptied = await titled(api, 'Emptied');
    for (const session of [restored, forever, emptied]) await api.deleteCodeSession(session.id);
    expect(await openIds(api)).not.toContain(restored.id);
    const user = userEvent.setup();
    render(
      <TestProviders services={createTestServices({ api, apiHandle: handle })}>
        <ShelfLists />
      </TestProviders>,
    );
    await user.click(await screen.findByRole('button', { name: t('code.shelf.trash') }));
    const row = (title: string) => screen.findByText(title).then((found) => found.closest('li') ?? document.body);

    await user.click(within(await row('Bring me back')).getByRole('button', { name: t('code.shelf.restore') }));
    await waitFor(async () => {
      expect(await openIds(api)).toContain(restored.id);
    });
    await waitFor(() => {
      expect(screen.queryByText('Bring me back')).toBeNull();
    });

    await user.click(within(await row('Gone for good')).getByRole('button', { name: t('code.shelf.deleteForever') }));
    const dialog = await screen.findByRole('alertdialog');
    await user.click(within(dialog).getByRole('button', { name: t('code.shelf.deleteForever') }));
    await waitFor(() => {
      expect(screen.queryByText('Gone for good')).toBeNull();
    });
    await expect(api.restoreCodeSession(forever.id)).rejects.toBeTruthy();

    await user.click(screen.getByRole('button', { name: t('code.shelf.emptyTrash') }));
    await user.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: t('code.shelf.emptyTrash') }),
    );
    expect(await screen.findByText(t('code.shelf.emptyTrashList'))).toBeTruthy();
    expect((await api.listCodeShelf({ shelf: 'trash' })).entries).toEqual([]);
    handle.dispose();
  });

  it('lists an archived session; Unarchive brings it back to the lists', async () => {
    const { handle, api } = setupApi();
    const session = await titled(api, 'Put away');
    await api.updateCodeSession(session.id, { archived: true });
    const user = userEvent.setup();
    render(
      <TestProviders services={createTestServices({ api, apiHandle: handle })}>
        <ShelfLists />
      </TestProviders>,
    );
    const title = await screen.findByText('Put away');
    await user.click(
      within(title.closest('li') ?? document.body).getByRole('button', { name: t('code.shelf.unarchive') }),
    );
    await waitFor(async () => {
      expect((await api.getCodeSession(session.id)).status).toBe('idle');
    });
    handle.dispose();
  });
});

describe('Delete in the picker', () => {
  it('moves the session to the Trash, and the toast’s Undo restores it and opens it again', async () => {
    const { handle, api } = setupApi();
    const agent = createAgentController({
      api,
      backend: createServerWorkspace({ api, projectId: SAMPLE_PROJECT_ID, languageServer: true }),
      markdown: { openStream: vi.fn(), closeStream: vi.fn(), renderMessages: vi.fn(() => Promise.resolve()) },
      switches: codeWorkspaceSwitches('web'),
      permissionMode: 'ask',
    });
    await agent.start();
    await agent.newSession();
    const session = agent.state().session;
    if (session === null) throw new Error('no session');
    const open = vi.spyOn(agent, 'open').mockResolvedValue();
    const restore = vi.spyOn(api, 'restoreCodeSession');
    const user = userEvent.setup();
    render(
      <TestProviders services={createTestServices({ api, apiHandle: handle })}>
        <SessionPicker agent={agent} session={session} running={false} />
      </TestProviders>,
    );
    await user.click(await screen.findByRole('button', { name: t('code.agent.sessions.delete') }));
    await user.click(await screen.findByRole('button', { name: t('code.agent.sessions.deleteConfirm') }));
    await waitFor(async () => {
      expect((await api.listCodeShelf({ shelf: 'trash' })).entries.map((entry) => entry.session.id)).toContain(
        session.id,
      );
    });
    await user.click(await screen.findByRole('button', { name: t('code.agent.sessions.undoDelete') }));
    await waitFor(() => {
      expect(restore).toHaveBeenCalledWith(session.id);
    });
    await waitFor(() => {
      expect(open).toHaveBeenCalledWith(session.id);
    });
    expect(await openIds(api)).toContain(session.id);
    agent.dispose();
    handle.dispose();
  });
});
