/**
 * The mock's chat on sessions makes an app when one is asked for (`apps.inChat`; one chat step 17c, so the e2e specs
 * can drive it): "Make me a habit tracker" in a projectless chat ends its reply with the app's card, and the app opens
 * beside the chat on its own (`?canvasApp=`). Over the in-process mock backend and the real surface.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { SessionThread } from '../../../../src/features/chat/sessions/SessionThread.tsx';
import { createChatTestEnv, disposeChatTestEnvs, stubJsdomScrollerHeight } from '../../chat/harness.tsx';
import { TestProviders } from '../../shell/harness.tsx';

vi.mock('../../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../../setup/capabilities.ts')).withSwitches(importOriginal, {
    code: { enabled: true },
    apps: { inChat: true },
    chat: { canvas: false },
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
  return <output aria-label="where">{useLocation().search}</output>;
}

describe('an app asked for in a chat on sessions', () => {
  it('ends the reply with the app’s card, and the app opens beside the chat', async () => {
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
          <Where />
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
    fireEvent.change(field, { target: { value: 'Make me a habit tracker' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(
      await screen.findByRole(
        'group',
        { name: t('ui.appCard.label.created', { title: 'Habit tracker' }) },
        { timeout: 8000 },
      ),
    ).toBeTruthy();
    await waitFor(() => {
      expect(screen.getByRole('status', { name: 'where' }).textContent).toContain('canvasApp=');
    });
  });
});
