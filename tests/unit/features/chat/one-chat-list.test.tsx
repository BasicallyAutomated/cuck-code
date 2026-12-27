/**
 * The Chat tab lists the person's chats on sessions (one-chat step 15b). Against the in-process mock backend:
 *
 *  1. the list is the person's projectless chats, plus the conversations the import has not brought in yet (their
 *     sessions left out, so nothing shows twice); an imported conversation shows as its session only; a draft nobody
 *     wrote in shows only while it is open; a search matches a chat's title;
 *  2. a chat's actions are its session's: Archive archives it, and Delete moves it to the Trash (30 days) with Undo in
 *     the toast, never the chat store's hard delete (chat lifecycle, design notes 2026-12-02 § C).
 *
 * Negative control: before this step the list read only the chat store (`listConversations`) and every Delete was the
 * chat store's hard delete.
 */
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { CodeSession, ConversationSummary } from '../../../../src/api/contract/index.ts';
import { t } from '../../../../src/copy/index.ts';
import { sessionSummary, type SessionChatSummary } from '../../../../src/features/chat/sessions/chats.ts';
import { useConversationActions } from '../../../../src/features/chat/sidebar/conversation-actions.tsx';
import { ConversationList } from '../../../../src/features/chat/sidebar/ConversationList.tsx';
import { Button } from '@cuckcode/ui';
import {
  createChatTestEnv,
  disposeChatTestEnvs,
  renderWithChat,
  stubJsdomScrollerHeight,
} from '../../chat/harness.tsx';

vi.mock('../../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../../setup/capabilities.ts')).withSwitches(importOriginal, {
    code: { enabled: true },
    chat: { search: true, conversationActions: true },
    messaging: { enabled: false },
  }),
);

stubJsdomScrollerHeight();

// The in-process markdown client loads its pipeline lazily: loaded first, so no load is left running at the end.
beforeAll(async () => {
  await import('../../../../src/workers/markdown/pipeline.ts');
});

afterEach(() => {
  cleanup();
  disposeChatTestEnvs();
  vi.restoreAllMocks();
});

const at = (minutes: number): string => new Date(Date.UTC(2026, 11, 9, 10, minutes)).toISOString();
const chat = (id: string, title: string, extra: Partial<CodeSession> = {}): CodeSession =>
  ({
    id,
    projectId: 'chats',
    title,
    permissionMode: 'ask',
    toolHost: 'server',
    toolsets: [],
    status: 'idle',
    messageCount: 4,
    createdAt: at(0),
    updatedAt: at(1),
    projectless: true,
    pinnedAt: null,
    ...extra,
  }) as CodeSession;
const conversation = (id: string, title: string, extra: Partial<ConversationSummary> = {}): ConversationSummary => ({
  id,
  kind: 'assistant',
  title,
  preview: '',
  updatedAt: at(3),
  messageCount: 2,
  participants: [],
  unreadCount: 0,
  pinned: false,
  lastReadMessageId: null,
  ...extra,
});

const SESSIONS = [
  chat('draft', '', { messageCount: 0, updatedAt: at(9) }),
  chat('loose', 'Loose ends', { updatedAt: at(8) }),
  chat('behind', 'Old chat’s session', { updatedAt: at(7) }),
  chat('moved', 'Brought in', { updatedAt: at(6) }),
  chat('pin', 'Pinned plan', { pinnedAt: at(5), updatedAt: at(2) }),
];
const CONVERSATIONS = [
  conversation('c-old', 'Old chat', { session: { id: 'behind', imported: false }, updatedAt: at(4) }),
  conversation('c-moved', 'Brought in (store)', { session: { id: 'moved', imported: true } }),
];

const options = (): string[] => [...document.querySelectorAll('[role="option"]')].map((one) => one.textContent);

function list(activeId: string | null) {
  const env = createChatTestEnv();
  vi.spyOn(env.services.api, 'listProjectlessChats').mockResolvedValue({ chats: SESSIONS });
  vi.spyOn(env.services.api, 'listConversations').mockResolvedValue({
    data: CONVERSATIONS.toReversed(),
    prevCursor: null,
    nextCursor: null,
  });
  renderWithChat(
    env,
    <MemoryRouter>
      <ConversationList activeId={activeId} onChoose={() => undefined} />
    </MemoryRouter>,
  );
  return env;
}

describe('the Chat tab lists the person’s chats on sessions', () => {
  it('sessions and the conversations not imported yet, each once; pinned first; a draft only while open', async () => {
    list(null);
    await waitFor(() => {
      expect(options()).toHaveLength(4);
    });
    const shown = options();
    expect(shown[0]).toContain('Pinned plan');
    expect(shown[1]).toContain('Loose ends');
    expect(shown[2]).toContain('Brought in');
    expect(shown[2]).not.toContain('(store)');
    expect(shown[3]).toContain('Old chat');
    expect(shown.join(' ')).not.toContain('Old chat’s session');
    cleanup();

    list('draft');
    await waitFor(() => {
      expect(options()).toHaveLength(5);
    });
    expect(options()[1]).toContain(t('chat.sidebar.untitled'));
  });

  it('a search matches a chat’s title', async () => {
    list(null);
    await waitFor(() => {
      expect(options()).toHaveLength(4);
    });
    fireEvent.change(screen.getByRole('searchbox', { name: t('chat.sidebar.search.label') }), {
      target: { value: 'loose' },
    });
    await waitFor(() => {
      expect(options().some((one) => one.includes('Loose ends'))).toBe(true);
      expect(options().some((one) => one.includes('Pinned plan'))).toBe(false);
    });
  });
});

/** The menu items a chat gets (the list's context menu and the header's More menu), as plain buttons. */
function Actions({ summary }: { readonly summary: SessionChatSummary }) {
  const actions = useConversationActions(null);
  return (
    <>
      {actions.itemsFor(summary).flatMap((item) =>
        'label' in item && 'onSelect' in item
          ? [
              <Button key={item.id} onClick={item.onSelect}>
                {item.label}
              </Button>,
            ]
          : [],
      )}
      {actions.dialog}
    </>
  );
}

describe('a chat’s actions are its session’s', () => {
  it('Archive archives it; Delete moves it to the Trash with Undo, never the chat store’s delete', async () => {
    const env = createChatTestEnv();
    const update = vi.spyOn(env.services.api, 'updateCodeSession').mockResolvedValue(chat('loose', 'Loose ends'));
    const trash = vi.spyOn(env.services.api, 'deleteCodeSession').mockResolvedValue(null);
    const restore = vi.spyOn(env.services.api, 'restoreCodeSession').mockResolvedValue(chat('loose', 'Loose ends'));
    const hardDelete = vi.spyOn(env.services.api, 'deleteConversation');
    renderWithChat(
      env,
      <MemoryRouter>
        <Actions summary={sessionSummary(chat('loose', 'Loose ends'), 'Untitled')} />
      </MemoryRouter>,
    );
    expect(screen.getAllByRole('button').map((button) => button.textContent)).toEqual([
      t('chat.sidebar.actions.rename'),
      t('chat.sidebar.actions.pin'),
      t('chat.sidebar.actions.archive'),
      t('chat.sidebar.actions.trash'),
    ]);
    fireEvent.click(screen.getByRole('button', { name: t('chat.sidebar.actions.archive') }));
    await waitFor(() => {
      expect(update).toHaveBeenCalledWith('loose', { archived: true });
    });

    fireEvent.click(screen.getByRole('button', { name: t('chat.sidebar.actions.trash') }));
    fireEvent.click(await screen.findByRole('button', { name: t('chat.sidebar.trash.confirm') }));
    await waitFor(() => {
      expect(trash).toHaveBeenCalledWith('loose');
    });
    fireEvent.click(await screen.findByRole('button', { name: t('chat.sidebar.trash.undo') }));
    await waitFor(() => {
      expect(restore).toHaveBeenCalledWith('loose');
    });
    expect(hardDelete).not.toHaveBeenCalled();
  });
});
