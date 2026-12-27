/**
 * A message's versions on the Code screens (one-chat D1, 2026-12-09: keep versions ‹n/m› after Edit/Resend):
 * the person's words that have other versions (`Message.versions`, the server's `<turn>:in` ids) show the chat-ui
 * version navigator under them, as the Chat tab's rows do; stepping to another version asks the server to show it
 * (`switchCodeMessageVersion`, with that version's id) and the transcript reloads with that version and what followed
 * it. Words with one version show no navigator. Over the real projectless page and its own controller (the desk's rows
 * are the same ChatMessage with the same controls).
 * Negative control: before this, the Code screens drew no navigator (no "Versions" group at all).
 */
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Message, MessageVersions } from '../../../../src/api/contract/index.ts';
import { createInProcessApiClient } from '../../../../src/api/index.ts';
import type { MarkdownClient } from '../../../../src/app/markdown/index.ts';
import { t } from '../../../../src/copy/index.ts';
import { ChatPage } from '../../../../src/features/code/views/chats/ChatPage.tsx';
import { DEFAULT_SCENARIO } from '../../../../src/mocks/scenario.ts';
import { createFakeLayoutController, createTestServices, renderRoutes } from '../../shell/harness.tsx';

// The navigator is drawn only while the Chat tab's switch is on (a99cafbfb gates it by `chat.branching`): pinned on.
vi.mock('../../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../../setup/capabilities.ts')).withSwitches(importOriginal, { chat: { branching: true } }),
);

afterEach(cleanup);

const markdown = {
  store: { get: () => undefined, subscribe: () => () => undefined },
  openStream: () => undefined,
  closeStream: () => undefined,
  renderMessages: () => Promise.resolve(),
} as unknown as MarkdownClient;

const at = '2026-12-09T08:00:00.000Z';
const IDS = ['t1:in', 't2:in'] as const;

const message = (chatId: string, over: Partial<Message> & Pick<Message, 'id' | 'role' | 'content'>): Message => ({
  conversationId: chatId,
  status: 'complete',
  position: 1,
  createdAt: at,
  ...over,
});

/** The conversation as the server shows it with version `index` of the second message on show. */
function conversation(chatId: string, index: 0 | 1): readonly Message[] {
  const versions: MessageVersions = { ids: IDS, index };
  return [
    message(chatId, { id: 't0:in', role: 'user', content: 'Plan a trip' }),
    message(chatId, { id: 't0', role: 'assistant', content: 'Where to?' }),
    message(chatId, {
      id: IDS[index],
      role: 'user',
      content: index === 0 ? 'Lisbon' : 'Porto, then',
      versions,
    }),
    message(chatId, {
      id: index === 0 ? 't1' : 't2',
      role: 'assistant',
      content: index === 0 ? 'Lisbon in May is lovely.' : 'Porto it is.',
    }),
  ];
}

async function open() {
  const handle = createInProcessApiClient({
    scenario: DEFAULT_SCENARIO,
    seed: 1,
    deltaSink: () => undefined,
    latencyScale: 0,
  });
  const chat = await handle.client.startProjectlessChat({});
  let shown: 0 | 1 = 1;
  const switchCodeMessageVersion = vi.fn((_sessionId: string, messageId: string) => {
    shown = messageId === IDS[0] ? 0 : 1;
    return Promise.resolve({ continues: null });
  });
  const api = {
    ...handle.client,
    switchCodeMessageVersion,
    listCodeSessionMessages: () =>
      Promise.resolve({ data: conversation(chat.id, shown), prevCursor: null, nextCursor: null }),
  };
  renderRoutes([{ path: '/', element: <ChatPage sessionId={chat.id} /> }], {
    services: createTestServices({ api, apiHandle: handle, markdown }),
    layout: createFakeLayoutController('expanded'),
  });
  return { handle, chatId: chat.id, switchCodeMessageVersion };
}

describe('a message’s versions on the Code screens', () => {
  it('words with versions show ‹2/2›; the previous one is asked for and the chat reloads with what followed it', async () => {
    const { handle, chatId, switchCodeMessageVersion } = await open();
    const nav = await screen.findByRole('group', { name: t('ui.branchNavigator.label') }, { timeout: 5000 });
    // Only the words with versions have one, under them.
    expect(screen.getAllByRole('group', { name: t('ui.branchNavigator.label') })).toHaveLength(1);
    expect(nav.closest('[data-ui="message-frame"]')?.textContent).toContain('Porto, then');
    expect(within(nav).getByText(String(t('ui.branchNavigator.position', { index: '2', count: '2' })))).toBeTruthy();
    expect(screen.getByText('Porto it is.')).toBeTruthy();

    fireEvent.click(within(nav).getByRole('button', { name: t('ui.branchNavigator.previous') }));
    await waitFor(() => {
      expect(switchCodeMessageVersion).toHaveBeenCalledWith(chatId, IDS[0]);
    });
    // The chosen version and the reply that followed it are on show; the other version's are not.
    expect(await screen.findByText('Lisbon in May is lovely.', {}, { timeout: 5000 })).toBeTruthy();
    expect(screen.getByText('Lisbon')).toBeTruthy();
    expect(screen.queryByText('Porto it is.')).toBeNull();
    const after = screen.getByRole('group', { name: t('ui.branchNavigator.label') });
    expect(within(after).getByText(String(t('ui.branchNavigator.position', { index: '1', count: '2' })))).toBeTruthy();
    expect(switchCodeMessageVersion).toHaveBeenCalledTimes(1);
    handle.dispose();
  });
});
