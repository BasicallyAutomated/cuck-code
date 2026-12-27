/**
 * Test helper: a chat on sessions opened in the Chat tab (SessionThread, over the in-process mock backend and the real
 * one-chat surface) whose history is one exchange, the reply carrying the parts (and fields) a test gives it.
 */
import { render } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { vi } from 'vitest';
import type { Message, MessagePart } from '../../../../src/api/contract/index.ts';
import { SessionThread } from '../../../../src/features/chat/sessions/SessionThread.tsx';
import { createChatTestEnv } from '../../chat/harness.tsx';
import { TestProviders } from '../../shell/harness.tsx';

export type ChatTestEnv = ReturnType<typeof createChatTestEnv>;

/** Opens a new projectless chat whose one reply has `parts` (and `reply`'s other fields). */
export async function openChatWithReply(
  parts: readonly MessagePart[],
  reply: Partial<Message> = {},
  env: ChatTestEnv = createChatTestEnv(),
): Promise<ChatTestEnv> {
  const api = env.services.api;
  const chat = await api.startProjectlessChat({});
  const at = '2026-12-10T08:00:00.000Z';
  const messages: Message[] = [
    {
      id: 't1:in',
      conversationId: chat.id,
      role: 'user',
      content: 'Go on',
      status: 'complete',
      position: 1,
      createdAt: at,
    },
    {
      id: 't1',
      conversationId: chat.id,
      role: 'assistant',
      content: 'Here it is.',
      status: 'complete',
      position: 2,
      createdAt: at,
      parts: [{ type: 'text', text: 'Here it is.' }, ...parts],
      ...reply,
    },
  ];
  vi.spyOn(api, 'listCodeSessionMessages').mockResolvedValue({ data: messages, prevCursor: null, nextCursor: null });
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
  return env;
}
