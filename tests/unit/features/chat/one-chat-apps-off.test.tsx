/**
 * Apps in a chat on sessions switched off (`apps.inChat`, pinned; one chat, lane 17c coverage audit; the old
 * assistant view's apps-in-chat-off.test.tsx): a reply that made an app shows its words only: no AppCard, nothing
 * beside the chat, and the chat never asks for the app.
 */
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Message } from '../../../../src/api/contract/index.ts';
import { t } from '../../../../src/copy/index.ts';
import { SessionThread } from '../../../../src/features/chat/sessions/SessionThread.tsx';
import { createChatTestEnv, disposeChatTestEnvs, stubJsdomScrollerHeight } from '../../chat/harness.tsx';
import { TestProviders } from '../../shell/harness.tsx';
import { requested } from './conversation.tsx';

vi.mock('../../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../../setup/capabilities.ts')).withSwitches(importOriginal, {
    code: { enabled: true },
    apps: { inChat: false },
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

describe('apps in a chat on sessions, off', () => {
  it('shows the reply’s words without a card or a panel, and never requests the app', async () => {
    const env = createChatTestEnv();
    const chat = await env.services.api.startProjectlessChat({});
    const at = '2026-12-09T08:00:00.000Z';
    const messages: Message[] = [
      {
        id: 't1:in',
        conversationId: chat.id,
        role: 'user',
        content: 'Make me a habit tracker',
        status: 'complete',
        position: 1,
        createdAt: at,
      },
      {
        id: 't1',
        conversationId: chat.id,
        role: 'assistant',
        content: 'Here is a habit tracker.',
        status: 'complete',
        position: 2,
        createdAt: at,
        parts: [
          { type: 'text', text: 'Here is a habit tracker.' },
          { type: 'app', appId: 'app-1', action: 'created', title: 'Habit tracker', version: 1, summary: 'A tracker' },
        ],
      },
    ];
    vi.spyOn(env.services.api, 'listCodeSessionMessages').mockResolvedValue({
      data: messages,
      prevCursor: null,
      nextCursor: null,
    });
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
    await waitFor(
      () => {
        expect(screen.getByText('Here is a habit tracker.')).toBeVisible();
      },
      { timeout: 8000 },
    );
    expect(screen.queryByRole('group', { name: t('ui.appCard.label.created', { title: 'Habit tracker' }) })).toBeNull();
    expect(screen.queryByRole('region', { name: t('chat.apps.panel') })).toBeNull();
    expect(await requested(env)).not.toContain('getApp');
  });
});
