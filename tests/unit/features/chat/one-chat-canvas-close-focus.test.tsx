/**
 * The canvas a reply opened on its own, on a chat on sessions (`chat.canvas`): Close hands focus to the chat's
 * composer, where the next request is written (e2e chat/canvas.spec.ts: "draft, edit, autosave, a shorter version,
 * step back, close", whose phone closes the Sheet to reach the composer). The surface lends the canvas its composer.
 *
 * Negative control: before this the canvas held a composer ref nothing filled (the surface's composer is its own), so
 * focus stayed wherever the closing left it (on a phone: nowhere).
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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

describe('the canvas a reply opened, on a chat on sessions', () => {
  it('Close hands focus to the chat’s composer', async () => {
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
    fireEvent.change(field, { target: { value: 'Please draft a launch plan' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    const name = t('chat.canvas.region', { title: CANVAS_REPLY.title });
    const region = await screen.findByRole('region', { name }, { timeout: 8000 });
    // Focus somewhere the closing takes away (the pane's own Close), as a phone's Sheet takes its Close with it.
    const close = within(region).getByRole('button', { name: t('chat.canvas.close') });
    close.focus();
    fireEvent.click(close);
    await waitFor(() => {
      expect(screen.queryByRole('region', { name })).toBeNull();
    });
    await waitFor(() => {
      expect(screen.getByRole('textbox', { name: t('code.chats.composerLabel') })).toHaveFocus();
    });
  });
});
