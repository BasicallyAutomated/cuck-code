/**
 * `sharing.conversations` off (pinned): an open chat's header has no Share, and no sharing (or organisation) request.
 *
 * Test update (one chat, step 17, owner-approved): Share lives in the one chat's header (chats on sessions,
 * ./one-chat-sharing.test.tsx is the on state); the chat store's assistant view that held it before is gone.
 */
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { SessionThread } from '../../../../src/features/chat/sessions/SessionThread.tsx';
import { createChatTestEnv, disposeChatTestEnvs, settle, stubJsdomScrollerHeight } from '../../chat/harness.tsx';
import { TestProviders } from '../../shell/harness.tsx';
import { requested } from './conversation.tsx';

vi.mock('../../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../../setup/capabilities.ts')).withSwitches(importOriginal, {
    code: { enabled: true },
    sharing: { conversations: false },
  }),
);

stubJsdomScrollerHeight();
beforeAll(async () => {
  await import('../../../../src/workers/markdown/pipeline.ts');
});
afterEach(() => {
  cleanup();
  disposeChatTestEnvs();
});

describe('sharing off', () => {
  it('shows no Share and asks for no link', async () => {
    const env = createChatTestEnv();
    const chat = await env.services.api.startProjectlessChat({ title: 'Trip to Lisbon' });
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
    await screen.findByRole('textbox', {}, { timeout: 8000 });
    await settle(10);
    expect(screen.queryByRole('button', { name: t('sharing.action') })).toBeNull();
    const served = await requested(env);
    expect(served.has('getConversationShare')).toBe(false);
    expect(served.has('listOrgs')).toBe(false);
  });
});
