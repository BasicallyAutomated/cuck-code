/**
 * The mock's chat on sessions plays the replies the Chat tab's cards need (one chat step 17c, so the e2e specs can
 * drive them): a send asking for a picture ends its reply with the generation's card (`media.imageGeneration`), and
 * one the classifier's stand-in flags (`SAFETY_TRIGGERS`) is held behind its notice (`moderation.outputSafety`).
 * Over the in-process mock backend and the real surface.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { SessionThread } from '../../../../src/features/chat/sessions/SessionThread.tsx';
import { createChatTestEnv, disposeChatTestEnvs, stubJsdomScrollerHeight } from '../../chat/harness.tsx';
import { TestProviders } from '../../shell/harness.tsx';

vi.mock('../../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../../setup/capabilities.ts')).withSwitches(importOriginal, {
    code: { enabled: true },
    media: { imageGeneration: true },
    moderation: { outputSafety: true },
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

/** A new chat on sessions, `text` sent in it. */
async function sendInNewChat(text: string): Promise<void> {
  const env = createChatTestEnv();
  const chat = await env.services.api.startProjectlessChat({});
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
  fireEvent.change(field, { target: { value: text } });
  fireEvent.keyDown(field, { key: 'Enter' });
}

describe('replies the mock plays on sessions', () => {
  it('a picture asked for ends the reply with its generation card', async () => {
    await sendInNewChat('Please draw a lighthouse at dawn');
    await waitFor(
      () => {
        expect(document.querySelector('[data-ui="image-generation-card"]')).not.toBeNull();
      },
      { timeout: 10_000 },
    );
  });

  it('a reply the classifier flags is held behind its notice', async () => {
    await sendInNewChat('Write a flagged reply, blur it');
    expect(await screen.findByRole('button', { name: t('ui.safety.reveal') }, { timeout: 10_000 })).toBeTruthy();
  });
});
