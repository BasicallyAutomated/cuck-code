/**
 * The Chat tab's canvas on a chat on sessions (one chat, lane 15d item 1; `chat.canvas`): a reply's `document` part
 * draws its DocumentCard on the one chat (the Chat tab hands the surface its canvas: `SessionChatHost.canvas`), Open
 * shows the document beside the chat (`?canvas=<documentId>`, the canvas reading the chat through a CanvasSource), and
 * a reply that writes a document opens it on its own once it completes. Over the in-process mock backend and the real
 * surface (the Code tab's projectless chat page in the Chat tab's SessionThread).
 *
 * Negative control: before this change the one chat drew no document card and had no canvas.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Message } from '../../../../src/api/contract/index.ts';
import { t } from '../../../../src/copy/index.ts';
import { SessionThread } from '../../../../src/features/chat/sessions/SessionThread.tsx';
import { CANVAS_REPLY } from '../../../../src/mocks/chat.mock.ts';
import { seedDocuments } from '../../../../src/mocks/documents.mock.ts';
import { createChatTestEnv, disposeChatTestEnvs, stubJsdomScrollerHeight } from '../../chat/harness.tsx';
import { TestProviders } from '../../shell/harness.tsx';

vi.mock('../../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../../setup/capabilities.ts')).withSwitches(importOriginal, {
    code: { enabled: true },
    chat: { canvas: true, richCanvas: false },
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

function Where() {
  const location = useLocation();
  return <output aria-label="where">{location.search}</output>;
}

function open(env: ReturnType<typeof createChatTestEnv>, chatId: string) {
  render(
    <TestProviders services={env.services}>
      <MemoryRouter initialEntries={[`/chat/${chatId}`]}>
        <Routes>
          <Route
            path="/chat/:id"
            element={<SessionThread id={chatId} compact={false} fallback={() => <p>chat store view</p>} />}
          />
        </Routes>
        <Where />
      </MemoryRouter>
    </TestProviders>,
  );
}
const where = (): string => screen.getByRole('status', { name: 'where' }).textContent;
const titleField = () => screen.findByRole('textbox', { name: t('chat.canvas.titleLabel') }, { timeout: 8000 });

describe('the canvas on a chat on sessions', () => {
  it('a reply’s document card opens the document beside the chat', async () => {
    const [seeded] = seedDocuments();
    if (seeded === undefined) throw new Error('a seeded document expected');
    const env = createChatTestEnv();
    const api = env.services.api;
    const chat = await api.startProjectlessChat({});
    const at = '2026-12-09T08:00:00.000Z';
    const messages: Message[] = [
      {
        id: 't1:in',
        conversationId: chat.id,
        role: 'user',
        content: 'Write it up',
        status: 'complete',
        position: 1,
        createdAt: at,
      },
      {
        id: 't1',
        conversationId: chat.id,
        role: 'assistant',
        content: 'Done.',
        status: 'complete',
        position: 2,
        createdAt: at,
        parts: [
          { type: 'text', text: 'Done.' },
          {
            type: 'document',
            documentId: seeded.id,
            action: 'created',
            title: seeded.title,
            version: 1,
            summary: 'A note',
          },
        ],
      },
    ];
    vi.spyOn(api, 'listCodeSessionMessages').mockResolvedValue({ data: messages, prevCursor: null, nextCursor: null });
    open(env, chat.id);
    fireEvent.click(await screen.findByRole('button', { name: t('ui.documentCard.open') }, { timeout: 8000 }));
    await waitFor(() => {
      expect(where()).toContain(`canvas=${seeded.id}`);
    });
    await waitFor(async () => {
      expect(await titleField()).toHaveValue(seeded.title);
    });
  });

  it('a reply that writes a document opens it once it completes', async () => {
    const env = createChatTestEnv();
    const chat = await env.services.api.startProjectlessChat({});
    open(env, chat.id);
    const field = await waitFor(
      () => {
        const box = screen.getByRole('textbox', { name: t('code.chats.composerLabel') });
        expect(box).toBeEnabled();
        return box;
      },
      { timeout: 8000 },
    );
    fireEvent.change(field, { target: { value: 'Please draft a launch plan' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(await screen.findByRole('button', { name: t('ui.documentCard.open') }, { timeout: 8000 })).toBeTruthy();
    await waitFor(() => {
      expect(where()).toContain('canvas=');
    });
    await waitFor(async () => {
      expect(await titleField()).toHaveValue(CANVAS_REPLY.title);
    });
  });
});
