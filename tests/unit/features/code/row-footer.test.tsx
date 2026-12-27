/**
 * One row footer (one-chat step 3): a projectless chat's rows are a project chat's (src/app/chat-surface/ChatMessage.tsx).
 * A failed reply says so on its own row (the Chat tab's Failed badge and the reason) with Retry, which runs the turn
 * again; the chat's turn-error note is then not shown a second time. A stopped reply says Stopped. A supervisor's note
 * is a note, never "You". Over the real page and its own controller, the in-process engine serving a saved history.
 * Negative control: on main before this step the projectless rows had no footer but the info line (no Failed, no
 * Retry: the turn error said why without one) and drew the supervisor's note as "You".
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

afterEach(cleanup);

const markdown = {
  store: { get: () => undefined, subscribe: () => () => undefined },
  openStream: () => undefined,
  closeStream: () => undefined,
  renderMessages: () => Promise.resolve(),
} as unknown as MarkdownClient;

const at = '2026-12-09T08:00:00.000Z';

async function openWith(history: (chatId: string) => readonly Message[]) {
  const handle = createInProcessApiClient({
    scenario: DEFAULT_SCENARIO,
    seed: 1,
    deltaSink: () => undefined,
    latencyScale: 0,
  });
  const chat = await handle.client.startProjectlessChat({});
  const sendCodeMessage = vi.fn(handle.client.sendCodeMessage);
  const api = {
    ...handle.client,
    sendCodeMessage,
    listCodeSessionMessages: () => Promise.resolve({ data: history(chat.id), prevCursor: null, nextCursor: null }),
  };
  renderRoutes([{ path: '/', element: <ChatPage sessionId={chat.id} /> }], {
    services: createTestServices({ api, apiHandle: handle, markdown }),
    layout: createFakeLayoutController('expanded'),
  });
  return { handle, sendCodeMessage };
}

const message = (chatId: string, over: Partial<Message> & Pick<Message, 'id' | 'role' | 'content'>): Message => ({
  conversationId: chatId,
  status: 'complete',
  position: 1,
  createdAt: at,
  ...over,
});

describe('a projectless chat’s row footer', () => {
  it('a failed reply shows Failed, the reason and Retry on its row; Retry sends the words again', async () => {
    const { handle, sendCodeMessage } = await openWith((chatId) => [
      message(chatId, { id: 'u1', role: 'user', content: 'Plan a trip' }),
      message(chatId, {
        id: 'a1',
        role: 'assistant',
        content: '',
        status: 'error',
        error: { code: 'server', message: 'x', requestId: 'r', retryable: true },
      }),
    ]);
    const retry = await screen.findByRole('button', { name: t('chat.message.retry') }, { timeout: 5000 });
    const row = retry.closest('[data-ui="message-frame"]') as HTMLElement;
    expect(within(row).getByRole('heading', { name: t('chatSurface.message.agent') })).toBeTruthy();
    expect(within(row).getByText(String(t('chat.message.failed')))).toBeVisible();
    expect(within(row).getByText(String(t('errors.code.server')))).toBeVisible();
    fireEvent.click(retry);
    await waitFor(() => {
      expect(sendCodeMessage.mock.calls[0]?.[1]).toMatchObject({ content: 'Plan a trip' });
    });
    handle.dispose();
  });

  it('a stopped reply says Stopped; a supervisor’s note is a note, never “You”', async () => {
    const { handle } = await openWith((chatId) => [
      message(chatId, { id: 'u1', role: 'user', content: 'Plan a trip' }),
      message(chatId, { id: 'a1', role: 'assistant', content: 'Day one…', status: 'stopped' }),
      message(chatId, {
        id: 'n1',
        role: 'user',
        content: 'Keep to the budget.',
        author: { kind: 'system', id: 'supervisor' },
      }),
    ]);
    const note = await screen.findByText('Keep to the budget.', {}, { timeout: 5000 });
    expect(screen.getByText(String(t('chatSurface.message.systemNote')))).toBeVisible();
    expect(note.closest('[data-ui="message-frame"]')).toBeNull();
    expect(screen.getAllByRole('heading', { name: t('chatSurface.message.you') })).toHaveLength(1);
    expect(screen.getByText(String(t('chat.message.stopped')))).toBeVisible();
    handle.dispose();
  });
});
