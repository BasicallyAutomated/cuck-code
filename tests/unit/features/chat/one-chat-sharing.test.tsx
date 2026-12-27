/**
 * A chat on sessions is shared by link like a Chat-tab conversation (one chat, lane 15d item 2; `sharing.conversations`):
 * the one chat's header, placed by the Chat tab, has Share; its dialog offers who may open the link (the organisation,
 * or anyone) but no "continue" (a chat on sessions is shared to view only); Create shares the chat by its session id,
 * whose holder reads its title, and continuing it is refused; Stop sharing ends the link. Over the in-process mock
 * backend and the real surface (the Code tab's projectless chat page in the Chat tab's SessionThread).
 *
 * Negative control: before this change the one chat had no Share action, and the mock knew no conversation by a
 * session's id (`not_found`).
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { ConversationShare } from '../../../../src/api/contract/index.ts';
import { toApiErrorBody } from '../../../../src/app/shell/index.ts';
import { t } from '../../../../src/copy/index.ts';
import { SessionThread } from '../../../../src/features/chat/sessions/SessionThread.tsx';
import { createChatTestEnv, disposeChatTestEnvs, stubJsdomScrollerHeight } from '../../chat/harness.tsx';
import { TestProviders } from '../../shell/harness.tsx';

vi.mock('../../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../../setup/capabilities.ts')).withSwitches(importOriginal, {
    code: { enabled: true },
    sharing: { conversations: true },
  }),
);

stubJsdomScrollerHeight();
beforeAll(async () => {
  await import('../../../../src/workers/markdown/pipeline.ts');
});
afterEach(() => {
  cleanup();
  disposeChatTestEnvs();
  vi.restoreAllMocks();
});

describe('sharing a chat on sessions', () => {
  it('shares the chat by its session id, view only, and stops sharing it', async () => {
    const env = createChatTestEnv();
    const api = env.services.api;
    const chat = await api.startProjectlessChat({ title: 'Trip to Lisbon' });
    const shared: ConversationShare[] = [];
    const share = api.shareConversation.bind(api);
    vi.spyOn(api, 'shareConversation').mockImplementation(async (...args) => {
      const answer = await share(...args);
      shared.push(answer);
      return answer;
    });
    render(
      <TestProviders services={env.services}>
        <MemoryRouter initialEntries={[`/chat/${chat.id}`]}>
          <Routes>
            <Route
              path="/chat/:id"
              element={<SessionThread id={chat.id} compact={false} fallback={() => <p>chat store view</p>} />}
            />
          </Routes>
        </MemoryRouter>
      </TestProviders>,
    );
    fireEvent.click(await screen.findByRole('button', { name: t('sharing.action') }, { timeout: 8000 }));
    await screen.findByText(t('sharing.visibility.label'));
    expect(screen.queryByText(t('sharing.access.label'))).toBeNull();
    fireEvent.click(await screen.findByRole('button', { name: t('ui.shareDialog.create') }));
    await waitFor(() => {
      expect(shared).toHaveLength(1);
    });
    const link = shared[0]?.link;
    expect(link?.conversationId).toBe(chat.id);
    expect(link?.access).toBe('view');

    const opened = await api.getSharedConversation(link?.token ?? '');
    expect(opened.title).toBe('Trip to Lisbon');
    const refused = await api.continueSharedConversation(link?.token ?? '').catch((error: unknown) => error);
    expect(toApiErrorBody(refused).code).toBe('forbidden');

    fireEvent.click(await screen.findByRole('button', { name: t('ui.shareDialog.revoke') }));
    await waitFor(async () => {
      expect((await api.getConversationShare(chat.id)).link).toBeNull();
    });
  });
});
