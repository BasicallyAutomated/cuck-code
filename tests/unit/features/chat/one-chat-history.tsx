/**
 * Test helper: a chat on sessions opened in the Chat tab (SessionThread, over the in-process mock backend and the real
 * one-chat surface) whose history is the messages a test builds for it (one exchange by default: the person's words
 * and a reply, each with the parts and fields the test gives it).
 */
import { render } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { vi } from 'vitest';
import type { CodeSession, Message } from '../../../../src/api/contract/index.ts';
import { SessionThread } from '../../../../src/features/chat/sessions/SessionThread.tsx';
import { createChatTestEnv } from '../../chat/harness.tsx';
import { TestProviders } from '../../shell/harness.tsx';

export type ChatTestEnv = ReturnType<typeof createChatTestEnv>;

const AT = '2026-12-10T08:00:00.000Z';

/** One exchange: the person's words (`t1:in`) and the reply (`t1`), with what each test adds. */
export function exchange(chatId: string, words: Partial<Message> = {}, reply: Partial<Message> = {}): Message[] {
  return [
    {
      id: 't1:in',
      conversationId: chatId,
      role: 'user',
      content: 'Go on',
      status: 'complete',
      position: 1,
      createdAt: AT,
      ...words,
    },
    {
      id: 't1',
      conversationId: chatId,
      role: 'assistant',
      content: 'Here it is.',
      status: 'complete',
      position: 2,
      createdAt: AT,
      parts: [{ type: 'text', text: 'Here it is.' }],
      ...reply,
    },
  ];
}

/**
 * Opens a new projectless chat whose history is `build(chatId)` (its newest page), with `older(chatId)` as the one
 * page before it when given; `build` null: the mock's own (a new chat's, empty, and what is sent in it). Resolves with
 * the env and the chat.
 */
export async function openChatWithMessages(
  build: ((chatId: string) => readonly Message[]) | null,
  env: ChatTestEnv = createChatTestEnv(),
  older?: (chatId: string) => readonly Message[],
): Promise<{ readonly env: ChatTestEnv; readonly chat: CodeSession }> {
  const api = env.services.api;
  const chat = await api.startProjectlessChat({});
  if (build !== null)
    vi.spyOn(api, 'listCodeSessionMessages').mockImplementation((_sessionId, query) =>
      Promise.resolve(
        query.before === undefined || older === undefined
          ? { data: [...build(chat.id)], prevCursor: older === undefined ? null : 'older', nextCursor: null }
          : { data: [...older(chat.id)], prevCursor: null, nextCursor: null },
      ),
    );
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
  return { env, chat };
}
