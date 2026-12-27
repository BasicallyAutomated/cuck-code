/**
 * Apps in a chat on sessions (`apps.inChat`; one chat, lane 17c coverage audit; the old assistant view's
 * apps-in-chat.test.tsx): a reply's `app` part draws its AppCard on the one chat, Open shows the app live beside the
 * chat (`?canvasApp=`), Close hides it. Over the in-process mock backend and the real surface (SessionThread).
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Message } from '../../../../src/api/contract/index.ts';
import { t } from '../../../../src/copy/index.ts';
import { SessionThread } from '../../../../src/features/chat/sessions/SessionThread.tsx';
import { APP_REPLY_DOCUMENTS } from '../../../../src/mocks/app-replies.mock.ts';
import { createChatTestEnv, disposeChatTestEnvs, stubJsdomScrollerHeight } from '../../chat/harness.tsx';
import { TestProviders } from '../../shell/harness.tsx';
import { requested } from './conversation.tsx';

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

/** A chat whose one reply made an app (the app exists in the apps API). */
async function openChatWithApp() {
  const env = createChatTestEnv();
  const api = env.services.api;
  const app = await api.createApp({ title: 'Habit tracker', document: APP_REPLY_DOCUMENTS.habitTracker });
  const chat = await api.startProjectlessChat({});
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
        { type: 'app', appId: app.id, action: 'created', title: 'Habit tracker', version: 1, summary: 'A tracker' },
      ],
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
        <Where />
      </MemoryRouter>
    </TestProviders>,
  );
  return { env, app };
}

describe('apps in a chat on sessions', () => {
  it('a reply that made an app shows its card; Open runs it beside the chat, Close hides it', async () => {
    const { env, app } = await openChatWithApp();
    const card = await screen.findByRole(
      'group',
      { name: t('ui.appCard.label.created', { title: 'Habit tracker' }) },
      { timeout: 8000 },
    );
    fireEvent.click(within(card).getByRole('button', { name: t('ui.appCard.open') }));
    const panel = await screen.findByRole('region', { name: t('chat.apps.panel') }, { timeout: 8000 });
    expect(screen.getByRole('status', { name: 'where' }).textContent).toContain(`canvasApp=${app.id}`);
    expect(await within(panel).findByRole('form')).toBeVisible();
    expect(await requested(env)).toContain('getApp');
    fireEvent.click(screen.getByRole('button', { name: t('chat.apps.close') }));
    await waitFor(() => {
      expect(screen.queryByRole('region', { name: t('chat.apps.panel') })).toBeNull();
    });
  });
});
