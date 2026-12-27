/**
 * An open chat on sessions (one-chat step 15c), against the in-process mock backend (the surface itself is the Code
 * tab's page, with its own tests; here, what the Chat tab hands it):
 *
 *  1. a projectless chat opens on the one chat's surface; a conversation the import brought into a session opens that
 *     session (a `?message=` link keeps its search); a conversation not brought in yet keeps the chat store's view (the
 *     time between a deploy and the import); a project's session opens in its project; an unknown id is the chat
 *     store's view (which says it was not found);
 *  2. New chat's first message starts a projectless chat with the choices made before it existed (temporary, the
 *     assistant) and opens it, the message riding along to be sent there (never `createConversation`).
 *
 * Negative control: before this step every `/chat/<id>` opened the chat store's view, and New chat created a chat store
 * conversation.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { CodeSession, Conversation } from '../../../../src/api/contract/index.ts';
import { ApiRequestError } from '../../../../src/api/client.ts';
import { t } from '../../../../src/copy/index.ts';
import { readChatLocationState } from '../../../../src/features/chat/navigation.ts';
import { SessionThread } from '../../../../src/features/chat/sessions/SessionThread.tsx';
import { createChatTestEnv, disposeChatTestEnvs, stubJsdomScrollerHeight } from '../../chat/harness.tsx';
import { TestProviders } from '../../shell/harness.tsx';
import { NewChatView } from '../../../../src/features/chat/NewChatView.tsx';
import { createRef, useEffect } from 'react';

vi.mock('../../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../../setup/capabilities.ts')).withSwitches(importOriginal, {
    code: { enabled: true },
    chat: { temporary: true },
  }),
);
vi.mock('../../../../src/app/session-chat/index.tsx', () => ({
  SessionChat: ({
    sessionId,
    opening,
  }: {
    readonly sessionId: string;
    readonly opening?: { readonly text: string };
  }) => (
    <p>
      surface {sessionId}
      {opening === undefined ? '' : ` opening ${opening.text}`}
    </p>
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

const at = '2026-12-09T10:00:00.000Z';
const session = (id: string, extra: Partial<CodeSession> = {}): CodeSession =>
  ({
    id,
    projectId: 'chats',
    title: 'A chat',
    permissionMode: 'ask',
    toolHost: 'server',
    toolsets: [],
    status: 'idle',
    messageCount: 2,
    createdAt: at,
    updatedAt: at,
    projectless: true,
    ...extra,
  }) as CodeSession;
const conversation = (id: string, extra: Partial<Conversation> = {}): Conversation => ({
  id,
  kind: 'assistant',
  title: 'Old chat',
  preview: '',
  updatedAt: at,
  createdAt: at,
  messageCount: 2,
  participants: [],
  unreadCount: 0,
  pinned: false,
  lastReadMessageId: null,
  ...extra,
});
const notFound = new ApiRequestError({ code: 'not_found', message: 'gone', retryable: false, requestId: 'r-1' });

function Where() {
  const location = useLocation();
  return <output aria-label="where">{location.pathname + location.search}</output>;
}

function open(env: ReturnType<typeof createChatTestEnv>, path: string) {
  return render(
    <TestProviders services={env.services}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/chat/:id" element={<Thread />} />
          <Route path="*" element={null} />
        </Routes>
        <Where />
      </MemoryRouter>
    </TestProviders>,
  );
}
function Thread() {
  const id = useLocation().pathname.split('/')[2] ?? '';
  return <SessionThread key={id} id={id} compact={false} fallback={() => <p>chat store view {id}</p>} />;
}
const where = (): string => screen.getByRole('status', { name: 'where' }).textContent;

describe('an open chat on sessions', () => {
  it('a projectless chat is the one chat’s surface', async () => {
    const env = createChatTestEnv();
    vi.spyOn(env.services.api, 'getConversation').mockRejectedValue(notFound);
    vi.spyOn(env.services.api, 'getCodeSession').mockResolvedValue(session('s-1'));
    open(env, '/chat/s-1');
    expect(await screen.findByText('surface s-1')).toBeTruthy();
  });

  it('a conversation brought into a session opens that session, with its link’s search', async () => {
    const env = createChatTestEnv();
    vi.spyOn(env.services.api, 'getConversation').mockImplementation((id) =>
      id === 'c-old'
        ? Promise.resolve(conversation('c-old', { session: { id: 's-2', imported: true } }))
        : Promise.reject(notFound),
    );
    vi.spyOn(env.services.api, 'getCodeSession').mockResolvedValue(session('s-2'));
    open(env, '/chat/c-old?message=m-7');
    expect(await screen.findByText('surface s-2')).toBeTruthy();
    expect(where()).toBe('/chat/s-2?message=m-7');
  });

  it('a conversation not brought in yet keeps the chat store’s view; so does an unknown id', async () => {
    const env = createChatTestEnv();
    const getSession = vi.spyOn(env.services.api, 'getCodeSession').mockRejectedValue(notFound);
    vi.spyOn(env.services.api, 'getConversation').mockImplementation((id) =>
      id === 'c-new'
        ? Promise.resolve(conversation('c-new', { session: { id: 's-3', imported: false } }))
        : Promise.reject(notFound),
    );
    open(env, '/chat/c-new');
    expect(await screen.findByText('chat store view c-new')).toBeTruthy();
    expect(getSession).not.toHaveBeenCalled();
    cleanup();
    open(env, '/chat/nothing');
    expect(await screen.findByText('chat store view nothing')).toBeTruthy();
  });

  it('a project’s session opens in its project', async () => {
    const env = createChatTestEnv();
    vi.spyOn(env.services.api, 'getConversation').mockRejectedValue(notFound);
    vi.spyOn(env.services.api, 'getCodeSession').mockResolvedValue(
      session('work', { projectId: 'p-9', projectless: false }),
    );
    open(env, '/chat/work');
    await waitFor(() => {
      expect(where()).toBe('/code?project=p-9&session=work');
    });
  });
});

describe('New chat on sessions', () => {
  it('the first message starts a projectless chat with the choices made, and opens it to be sent there', async () => {
    const env = createChatTestEnv();
    const start = vi.spyOn(env.services.api, 'startProjectlessChat').mockResolvedValue(session('fresh'));
    const create = vi.spyOn(env.services.api, 'createConversation');
    let state: unknown = null;
    function Spy() {
      const location = useLocation();
      useEffect(() => {
        state = location.state;
      }, [location.state]);
      return <output aria-label="where">{location.pathname}</output>;
    }
    // NewChatView as openNewChat (./conversation.tsx) draws it, in a router that shows where it went.
    render(
      <TestProviders services={env.services}>
        <MemoryRouter initialEntries={['/chat']}>
          <NewChatView
            initialFocus={null}
            compact={false}
            touch={false}
            sendOnEnter
            composerRef={createRef()}
            scopeRef={createRef()}
            composerShortcuts=""
            short={false}
          />
          <Spy />
        </MemoryRouter>
      </TestProviders>,
    );
    fireEvent.click(await screen.findByRole('button', { name: t('chat.agent.temporary.toggle') }));
    const field = await screen.findByRole('textbox');
    fireEvent.change(field, { target: { value: 'Plan a trip' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    await waitFor(() => {
      expect(screen.getByRole('status', { name: 'where' }).textContent).toBe('/chat/fresh');
    });
    expect(start).toHaveBeenCalledWith(expect.objectContaining({ temporary: true }));
    expect(create).not.toHaveBeenCalled();
    expect(readChatLocationState(state).opening).toEqual({ text: 'Plan a trip', attachments: [] });
  });
});
