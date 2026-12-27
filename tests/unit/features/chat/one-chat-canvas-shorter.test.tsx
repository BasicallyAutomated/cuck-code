/**
 * The canvas's "make it shorter" on a chat on sessions (one chat 17d; `chat.canvas`): a send names the document in
 * front of the person (the one open in the canvas, else the newest one the chat's replies wrote) as the message's
 * context (`SendCodeMessageRequest.context.documentId`), and the reply edits that document: a new version, which the
 * document now is. Over the in-process mock backend and the real surface (the Chat tab's SessionThread).
 *
 * Negative control: after one chat step 17 a session send named no document, so the reply wrote a new one (or none)
 * and the open document stayed at version 1.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { SessionThread } from '../../../../src/features/chat/sessions/SessionThread.tsx';
import { CANVAS_REPLY } from '../../../../src/mocks/chat.mock.ts';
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

describe('“make it shorter” on a chat on sessions', () => {
  it('a send names the open document, and the reply makes a new version of it', async () => {
    const env = createChatTestEnv();
    const api = env.services.api;
    const chat = await api.startProjectlessChat({});
    const send = vi.spyOn(api, 'sendCodeMessage');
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
    // The draft's card, and the canvas opens on it.
    await screen.findByRole('textbox', { name: t('chat.canvas.titleLabel') }, { timeout: 8000 });
    const drafted = send.mock.calls[0]?.[1];
    expect(drafted?.context?.documentId).toBeUndefined();

    fireEvent.change(field, { target: { value: 'Make it shorter' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    await waitFor(() => {
      expect(send).toHaveBeenCalledTimes(2);
    });
    const documentId = send.mock.calls[1]?.[1].context?.documentId;
    expect(documentId).toEqual(expect.any(String));
    await waitFor(
      async () => {
        const document = await api.getDocument(documentId ?? '');
        expect(document.version).toBe(2);
        expect(document.body).toBe(CANVAS_REPLY.shorterBody);
      },
      { timeout: 8000 },
    );
  });
});
