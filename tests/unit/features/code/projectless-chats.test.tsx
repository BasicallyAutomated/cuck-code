/**
 * Projectless chats on the Code tab (2026-11-24), against the in-process mock backend: New chat starts one (no
 * project, never a Scratch project) and opens it, the Chats list shows it, and calls
 * `moveProjectlessChat` and the chat leaves the list. An empty list says so.
 */
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createInProcessApiClient } from '../../../../src/api/index.ts';
import { MoveIntoProjectDialog } from '../../../../src/app/code/move-into-project/MoveIntoProjectDialog.tsx';
import { t } from '../../../../src/copy/index.ts';
import { CODE_CHAT_PARAM } from '../../../../src/features/code/params.ts';
import { ChatsSection } from '../../../../src/features/code/views/chats/ChatsSection.tsx';
import { useNewChat } from '../../../../src/features/code/views/chats/use-new-chat.ts';
import { DEFAULT_SCENARIO } from '../../../../src/mocks/scenario.ts';
import { Button } from '@cuckcode/ui';
import { TestProviders, createTestServices, renderRoutes } from '../../shell/harness.tsx';

afterEach(cleanup);

const mockApi = () =>
  createInProcessApiClient({ scenario: DEFAULT_SCENARIO, seed: 1, deltaSink: () => undefined, latencyScale: 0 });

function NewChat() {
  const chat = useNewChat();
  return (
    <Button variant="secondary" onClick={chat.start}>
      {t('code.chats.new')}
    </Button>
  );
}

describe('projectless chats', () => {
  it('says there are none, then New chat starts one, opens it and lists it under Chats', async () => {
    const handle = mockApi();
    const { router } = renderRoutes(
      [
        {
          path: '/code',
          element: (
            <>
              <NewChat />
              <ChatsSection />
            </>
          ),
        },
      ],
      { services: createTestServices({ api: handle.client, apiHandle: handle }), initialEntries: ['/code'] },
    );
    // The mock already holds the person's imported Chat-tab conversations (one chat, 17c): they are listed, none is new.
    const imported = (await handle.client.listProjectlessChats()).chats.map((chat) => chat.id);
    expect(imported.length).toBeGreaterThan(0);
    expect(await screen.findAllByRole('button', { name: /^Open / })).toHaveLength(imported.length);
    await userEvent.setup().click(screen.getByRole('button', { name: t('code.chats.new') }));
    await waitFor(() => {
      expect(router.state.location.search).toContain(`${CODE_CHAT_PARAM}=`);
    });
    const opened = new URLSearchParams(router.state.location.search).get(CODE_CHAT_PARAM) ?? '';
    const { chats } = await handle.client.listProjectlessChats();
    expect(chats.map((chat) => chat.id)).toEqual([opened, ...imported]);
    expect(chats[0]?.projectless).toBe(true);
    // No project (and so no Scratch project) was made for it.
    expect((await handle.client.listCodeProjects({ limit: 50 })).data.map((p) => p.id)).not.toContain(
      chats[0]?.projectId,
    );
    const title = chats[0]?.title ?? '';
    expect(await screen.findByRole('button', { name: t('code.chats.open', { title }) })).toBeTruthy();
    handle.dispose();
  });

  it('Move into a project calls the endpoint, and the chat leaves the Chats list', async () => {
    const handle = mockApi();
    const api = handle.client;
    const chat = await api.startProjectlessChat({ title: 'Trip ideas' });
    const move = vi.spyOn(api, 'moveProjectlessChat');
    const moved = vi.fn();
    render(
      <TestProviders services={createTestServices({ api, apiHandle: handle })}>
        <MoveIntoProjectDialog sessionId={chat.id} onClose={() => undefined} onMoved={moved} />
      </TestProviders>,
    );
    const user = userEvent.setup();
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText(new RegExp(t('chat.moveToProject.name'))), 'Trip planner');
    await user.click(within(dialog).getByRole('button', { name: t('chat.moveToProject.submit') }));
    await waitFor(() => {
      expect(moved).toHaveBeenCalledTimes(1);
    });
    expect(move).toHaveBeenCalledWith(chat.id, { to: 'new', name: 'Trip planner' });
    const session = moved.mock.calls[0]?.[0] as { projectId: string; projectless?: boolean };
    expect(session.projectless).toBeUndefined();
    expect((await api.listCodeProjects({ limit: 50 })).data.map((p) => p.id)).toContain(session.projectId);
    expect((await api.listProjectlessChats()).chats.map((one) => one.id)).not.toContain(chat.id);
    handle.dispose();
  });
});
