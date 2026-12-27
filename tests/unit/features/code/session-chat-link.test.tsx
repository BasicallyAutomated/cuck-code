/**
 * `?message=` links on the one chat (one chat, lane 15d item 3; `reach.deepLinks`): the Chat tab hands the surface the
 * message its URL names (`SessionChatProps.link`) and drops the param once it is shown; the surface marks that message
 * (`aria-current`, the accent outline), brings it into view and focuses it. A message is named by its id, its reply id
 * or the turn a Chat-tab message became (`<turn>:in` for the person's words).
 *
 * Negative control: before this change the redirect kept `?message=` but the surface neither marked nor focused it.
 */
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { CodeSession, Message } from '../../../../src/api/contract/index.ts';
import { ApiRequestError } from '../../../../src/api/client.ts';
import { createInProcessApiClient } from '../../../../src/api/index.ts';
import type { MarkdownClient } from '../../../../src/app/markdown/index.ts';
import { ChatPage } from '../../../../src/features/code/views/chats/ChatPage.tsx';
import { SessionThread } from '../../../../src/features/chat/sessions/SessionThread.tsx';
import { DEFAULT_SCENARIO } from '../../../../src/mocks/scenario.ts';
import { createChatTestEnv, disposeChatTestEnvs, stubJsdomScrollerHeight } from '../../chat/harness.tsx';
import { createFakeLayoutController, createTestServices, renderRoutes, TestProviders } from '../../shell/harness.tsx';

vi.mock('../../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../../setup/capabilities.ts')).withSwitches(importOriginal, {
    code: { enabled: true },
    reach: { deepLinks: true },
  }),
);
// The Chat tab's side: what it hands the surface (the surface itself is drawn below, through ChatPage).
vi.mock('../../../../src/app/session-chat/index.tsx', () => ({
  SessionChat: ({ link }: { readonly link?: { readonly messageId: string; readonly onShown: () => void } }) => (
    <button type="button" onClick={link?.onShown}>
      linked {link?.messageId ?? 'none'}
    </button>
  ),
}));

stubJsdomScrollerHeight();
beforeAll(async () => {
  await import('../../../../src/workers/markdown/pipeline.ts');
});
afterEach(() => {
  cleanup();
  disposeChatTestEnvs();
  vi.restoreAllMocks();
});

const markdown = {
  store: { get: () => undefined, subscribe: () => () => undefined },
  openStream: () => undefined,
  closeStream: () => undefined,
  renderMessages: () => Promise.resolve(),
} as unknown as MarkdownClient;

const message = (chatId: string, over: Partial<Message> & Pick<Message, 'id' | 'role' | 'content'>): Message => ({
  conversationId: chatId,
  status: 'complete',
  position: 1,
  createdAt: '2026-12-09T08:00:00.000Z',
  ...over,
});

describe('a ?message= link on the one chat', () => {
  it('marks the message it names, brings it into view and focuses it, then tells the host', async () => {
    const handle = createInProcessApiClient({
      scenario: DEFAULT_SCENARIO,
      seed: 1,
      deltaSink: () => undefined,
      latencyScale: 0,
    });
    const chat = await handle.client.startProjectlessChat({});
    const api = {
      ...handle.client,
      listCodeSessionMessages: () =>
        Promise.resolve({
          data: [
            message(chat.id, { id: 't1:in', role: 'user', content: 'Plan a trip' }),
            message(chat.id, {
              id: 't1',
              role: 'assistant',
              content: 'Day one…',
              parts: [{ type: 'text', text: 'Day one…' }],
            }),
            message(chat.id, { id: 't2:in', role: 'user', content: 'And day two?' }),
            message(chat.id, {
              id: 't2',
              role: 'assistant',
              content: 'Day two…',
              parts: [{ type: 'text', text: 'Day two…' }],
            }),
          ],
          prevCursor: null,
          nextCursor: null,
        }),
    };
    const onShown = vi.fn();
    renderRoutes([{ path: '/', element: <ChatPage sessionId={chat.id} link={{ messageId: 't1', onShown }} /> }], {
      services: createTestServices({ api, apiHandle: handle, markdown }),
      layout: createFakeLayoutController('expanded'),
    });
    const words = await screen.findByText('Day one…', {}, { timeout: 5000 });
    await waitFor(() => {
      expect(onShown).toHaveBeenCalled();
    });
    const marked = document.querySelectorAll('[aria-current="true"]');
    expect(marked).toHaveLength(1);
    expect(marked[0]?.contains(words)).toBe(true);
    await waitFor(() => {
      expect(document.activeElement?.contains(words)).toBe(true);
    });
    expect(screen.getByText('Day two…').closest('[aria-current="true"]')).toBeNull();
    handle.dispose();
  });

  it('the Chat tab hands the surface the message its URL names and drops the param once shown', async () => {
    const env = createChatTestEnv();
    const notFound = new ApiRequestError({ code: 'not_found', message: 'gone', retryable: false, requestId: 'r' });
    vi.spyOn(env.services.api, 'getConversation').mockRejectedValue(notFound);
    vi.spyOn(env.services.api, 'getCodeSession').mockResolvedValue({
      id: 's-1',
      projectId: 'chats',
      title: 'A chat',
      permissionMode: 'ask',
      toolHost: 'server',
      toolsets: [],
      status: 'idle',
      messageCount: 2,
      createdAt: '2026-12-09T10:00:00.000Z',
      updatedAt: '2026-12-09T10:00:00.000Z',
      projectless: true,
    } as unknown as CodeSession);
    function Where() {
      const location = useLocation();
      return <output aria-label="where">{location.pathname + location.search}</output>;
    }
    render(
      <TestProviders services={env.services}>
        <MemoryRouter initialEntries={['/chat/s-1?message=m-7']}>
          <Routes>
            <Route
              path="/chat/:id"
              element={<SessionThread id="s-1" compact={false} fallback={() => <p>chat store view</p>} />}
            />
          </Routes>
          <Where />
        </MemoryRouter>
      </TestProviders>,
    );
    (await screen.findByRole('button', { name: 'linked m-7' })).click();
    await waitFor(() => {
      expect(screen.getByRole('status', { name: 'where' }).textContent).toBe('/chat/s-1');
    });
    expect(await screen.findByRole('button', { name: 'linked none' })).toBeTruthy();
  });
});
