/**
 * A build without the Code tab (one chat, step 17, owner decision D4): the Chat tab has messages only.
 *  - the list never asks for assistant conversations and has no Assistant / Messages split;
 *  - /chat is the messages (no New chat; New message instead), and the sidebar has no New chat;
 *  - an old assistant conversation's link says the chat is kept but not here, with no composer;
 *  - a messenger conversation is drawn as before.
 *
 * Negative control: before this step the list asked for `kind: 'assistant'`, the split showed, /chat was the new
 * assistant chat and an assistant conversation opened the old assistant view with its composer.
 */
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { MessagesHome } from '../../../../src/features/chat/sessions/ChatNotMoved.tsx';
import { ConversationSidebar } from '../../../../src/features/chat/sidebar/ConversationSidebar.tsx';
import { MOCK_CONVERSATION_IDS } from '../../../../src/mocks/chat.mock.ts';
import { MESSENGER_IDS } from '../../../../src/mocks/messaging.mock.ts';
import {
  createChatTestEnv,
  disposeChatTestEnvs,
  renderWithChat,
  stubJsdomScrollerHeight,
} from '../../chat/harness.tsx';
import { TestProviders } from '../../shell/harness.tsx';
import { openConversation, openList, waitForMessages } from './conversation.tsx';

vi.mock('../../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../../setup/capabilities.ts')).withSwitches(importOriginal, {
    code: { enabled: false },
    messaging: { enabled: true },
  }),
);

stubJsdomScrollerHeight();
beforeAll(async () => {
  await import('../../../../src/workers/markdown/pipeline.ts');
});
afterEach(() => {
  cleanup();
  disposeChatTestEnvs();
});

const assistantListReads = async (env: ReturnType<typeof createChatTestEnv>): Promise<number> =>
  (await env.apiHandle.requestLog()).filter(
    (entry) =>
      entry.endpoint === 'listConversations' &&
      (entry.params as { readonly query?: { readonly kind?: string } } | null)?.query?.kind === 'assistant',
  ).length;

describe('the Chat tab without the Code tab (D4)', () => {
  it('lists the messages only: no assistant list asked for, no split', async () => {
    const env = createChatTestEnv();
    openList(env);
    await waitFor(() => {
      expect(document.body.textContent).toContain(t('chat.messenger.sidebar.sections.direct'));
    });
    expect(document.querySelector('[data-ui="segment"]')).toBeNull();
    expect(await assistantListReads(env)).toBe(0);
  });

  it('has no New chat: the sidebar offers none and /chat is the messages', async () => {
    const env = createChatTestEnv();
    renderWithChat(
      env,
      <MemoryRouter initialEntries={['/chat']}>
        <ConversationSidebar activeId={null} onChoose={() => undefined} onNewChat={() => undefined} />
      </MemoryRouter>,
    );
    await screen.findByRole('button', { name: t('chat.messenger.sidebar.newMessage') });
    expect(screen.queryByRole('button', { name: t('chat.sidebar.newChat') })).toBeNull();
    cleanup();
    render(
      <TestProviders services={env.services}>
        <MemoryRouter initialEntries={['/chat']}>
          <MessagesHome />
        </MemoryRouter>
      </TestProviders>,
    );
    expect(screen.getByText(t('chat.messagesHome.title'))).toBeTruthy();
    expect(screen.getByRole('button', { name: t('chat.messenger.sidebar.newMessage') })).toBeTruthy();
  });

  it('an assistant conversation says it is kept, with no composer', async () => {
    const env = createChatTestEnv();
    openConversation(env, MOCK_CONVERSATION_IDS.welcome);
    expect(await screen.findByText(t('chat.notMoved.messagesOnly'))).toBeTruthy();
    expect(screen.getByText(t('chat.notMoved.title'))).toBeTruthy();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(document.querySelector('[role="feed"]')).toBeNull();
  });

  it('a messenger conversation is drawn as before', async () => {
    const env = createChatTestEnv();
    openConversation(env, MESSENGER_IDS.alex);
    await waitForMessages(8);
    expect(screen.queryByText(t('chat.notMoved.title'))).toBeNull();
  });
});
