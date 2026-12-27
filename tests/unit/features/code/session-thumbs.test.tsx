/**
 * A chat on sessions rates its replies as the Chat tab did (one-chat step 15, lane S's `setCodeMessageFeedback`): a
 * finished reply has the thumbs, a thumb shows at once and goes to the server on the reply, a saved rating shows
 * pressed, and the person's own words have none. Over the projectless chat page (the Chat tab's one chat surface) and
 * the in-process engine. Negative control: before this change the page drew no thumbs.
 */
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Message } from '../../../../src/api/contract/index.ts';
import { createInProcessApiClient } from '../../../../src/api/index.ts';
import type { MarkdownClient } from '../../../../src/app/markdown/index.ts';
import { t } from '../../../../src/copy/index.ts';
import { ChatPage } from '../../../../src/features/code/views/chats/ChatPage.tsx';
import { DEFAULT_SCENARIO } from '../../../../src/mocks/scenario.ts';
import { createFakeLayoutController, createTestServices, renderRoutes } from '../../shell/harness.tsx';

vi.mock('../../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../../setup/capabilities.ts')).withSwitches(importOriginal, { chat: { feedback: true } }),
);

afterEach(cleanup);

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

describe('thumbs on a chat on sessions', () => {
  it('a finished reply is rated on its session; a saved rating shows pressed; your words have none', async () => {
    const handle = createInProcessApiClient({
      scenario: DEFAULT_SCENARIO,
      seed: 1,
      deltaSink: () => undefined,
      latencyScale: 0,
    });
    const chat = await handle.client.startProjectlessChat({});
    const setFeedback = vi.fn(() => Promise.resolve({ messageId: 'a2', value: 'up' as const, reason: null }));
    const api = {
      ...handle.client,
      setCodeMessageFeedback: setFeedback,
      listCodeSessionMessages: () =>
        Promise.resolve({
          data: [
            message(chat.id, { id: 'u1', role: 'user', content: 'Plan a trip' }),
            message(chat.id, {
              id: 'a1',
              role: 'assistant',
              content: 'Day one…',
              parts: [{ type: 'text', text: 'Day one…' }],
              feedback: { value: 'down', reason: null },
            }),
            message(chat.id, { id: 'u2', role: 'user', content: 'And day two?' }),
            message(chat.id, {
              id: 'a2',
              role: 'assistant',
              content: 'Day two…',
              parts: [{ type: 'text', text: 'Day two…' }],
            }),
          ],
          prevCursor: null,
          nextCursor: null,
        }),
    };
    renderRoutes([{ path: '/', element: <ChatPage sessionId={chat.id} /> }], {
      services: createTestServices({ api, apiHandle: handle, markdown }),
      layout: createFakeLayoutController('expanded'),
    });
    await screen.findByText('Day two…', {}, { timeout: 5000 });
    const groups = screen.getAllByRole('group', { name: t('ui.feedback.label') });
    expect(groups).toHaveLength(2);
    expect(within(groups[0] as HTMLElement).getByRole('button', { name: t('ui.feedback.down') })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    const up = within(groups[1] as HTMLElement).getByRole('button', { name: t('ui.feedback.up') });
    fireEvent.click(up);
    await waitFor(() => {
      expect(up).toHaveAttribute('aria-pressed', 'true');
    });
    expect(setFeedback).toHaveBeenCalledWith(chat.id, 'a2', { value: 'up', reason: null });
    cleanup();
    handle.dispose();
  });
});
