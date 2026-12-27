/**
 * Messenger mode switched off (config/capabilities.ts › messaging.enabled = false): the chat is the assistant chat.
 * No messenger runtime, no realtime subscription from chat, the list asks for assistant conversations only and shows
 * their recency sections (no kind sections, no New message), and no messenger endpoint is ever called.
 */
import { cleanup, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { MOCK_CONVERSATION_IDS } from '../../../../src/mocks/chat.mock.ts';
import { createChatTestEnv, disposeChatTestEnvs, settle, stubJsdomScrollerHeight } from '../../chat/harness.tsx';
import { openConversation, openList, requested, screen } from './conversation.tsx';

vi.mock('../../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../../setup/capabilities.ts')).withSwitches(importOriginal, {
    messaging: { enabled: false },
    // The list's recency sections and actions (pinned, so this holds whatever ships).
    chat: { conversationActions: true },
  }),
);

stubJsdomScrollerHeight();

afterEach(() => {
  cleanup();
  disposeChatTestEnvs();
});

/** Every endpoint of the messenger API (src/api/contract/messaging.ts). */
const MESSENGER_ENDPOINTS = [
  'listParticipants',
  'postMessage',
  'updateMessage',
  'deleteMessage',
  'setReaction',
  'listThreadReplies',
  'markConversationRead',
  'listReadMarkers',
  'fetchAudio',
] as const;

describe('messaging off', () => {
  it('has no messenger runtime (so nothing subscribes to realtime for it)', () => {
    const env = createChatTestEnv();
    expect(env.runtime.messenger).toBeNull();
  });

  it('the list asks for assistant conversations only, in recency sections', async () => {
    const env = createChatTestEnv();
    openList(env);
    await waitFor(() => {
      expect(document.body.textContent).toContain(t('chat.sidebar.sections.pinned'));
    });
    const text = document.body.textContent;
    for (const label of ['direct', 'groups', 'channels', 'assistant'] as const) {
      expect(text).not.toContain(t(`chat.messenger.sidebar.sections.${label}`));
    }
    expect(text).not.toContain('#general');
    const log = await env.apiHandle.requestLog();
    const kinds = log
      .filter((entry) => entry.endpoint === 'listConversations')
      .map((entry) => (entry.params as { readonly query?: { readonly kind?: string } } | null)?.query?.kind);
    expect(new Set(kinds)).toEqual(new Set(['assistant']));
  });

  // Test update (one chat, step 17, owner-approved): an old assistant conversation no longer opens the old assistant
  // view; it says it has not moved yet (an assistant chat is a session, the one chat's surface).
  it('an assistant conversation of the chat store says it has not moved, and no messenger endpoint is called', async () => {
    const env = createChatTestEnv();
    openConversation(env, MOCK_CONVERSATION_IDS.welcome);
    expect(await screen.findByText(t('chat.notMoved.title'))).toBeTruthy();
    expect(document.querySelector('[data-ui="splitter"]')).toBeNull();
    expect(document.querySelector('[aria-label="' + t('chat.messenger.voice.record') + '"]')).toBeNull();
    expect(document.body.textContent).not.toContain(t('chat.messenger.header.membersCount.other', { count: '2' }));
    await settle(10);
    const served = await requested(env);
    for (const endpoint of MESSENGER_ENDPOINTS) expect(served.has(endpoint), endpoint).toBe(false);
  });
});
