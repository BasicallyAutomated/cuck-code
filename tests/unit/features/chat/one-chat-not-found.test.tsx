/**
 * An id that is neither a conversation nor a session, on sessions (one-chat step 15c): the chat store's view says it
 * was not found, once. Found by the e2e (chat/states "not found") on ci-a: the thread went back and forth between the
 * chat store's view (which reads the conversation again as it mounts) and deciding, reading the conversation, its
 * messages and the session over and over, "Loading conversation…" forever.
 */
import { cleanup, screen, waitFor } from '@testing-library/react';
import { createRef } from 'react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { ConversationView } from '../../../../src/features/chat/ConversationView.tsx';
import { SessionThread } from '../../../../src/features/chat/sessions/SessionThread.tsx';
import {
  createChatTestEnv,
  disposeChatTestEnvs,
  renderWithChat,
  stubJsdomScrollerHeight,
} from '../../chat/harness.tsx';

vi.mock('../../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../../setup/capabilities.ts')).withSwitches(importOriginal, { code: { enabled: true } }),
);

stubJsdomScrollerHeight();
beforeAll(async () => {
  await import('../../../../src/workers/markdown/pipeline.ts');
});
afterEach(() => {
  cleanup();
  disposeChatTestEnvs();
});

describe('an id that is no chat, on sessions', () => {
  it('is the chat store’s “not found”, read once', async () => {
    const env = createChatTestEnv();
    const id = 'conv-does-not-exist';
    const storeView = () => (
      <ConversationView
        conversationId={id}
        initialFocus={null}
        compact={false}
        touch={false}
        sendOnEnter
        showTimestamps
        density="comfortable"
        composerRef={createRef()}
        scopeRef={createRef()}
        composerShortcuts=""
      />
    );
    renderWithChat(
      env,
      <MemoryRouter initialEntries={[`/chat/${id}`]}>
        <SessionThread id={id} compact={false} fallback={storeView} />
      </MemoryRouter>,
    );
    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 1, name: t('chat.thread.notFound') })).toBeTruthy();
    });
    // It stays: a few reads, never a loop.
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(screen.getByRole('heading', { level: 1, name: t('chat.thread.notFound') })).toBeTruthy();
    const reads = (await env.apiHandle.requestLog()).filter((entry) => entry.endpoint === 'getConversation');
    expect(reads.length).toBeLessThanOrEqual(3);
  });
});
