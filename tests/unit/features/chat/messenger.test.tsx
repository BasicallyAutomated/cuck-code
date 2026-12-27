/**
 * Messenger mode in the conversation view (jsdom, the in-process MockBackend and markdown engine): a direct
 * conversation's bubbles, divider, quote, reactions and receipt; posting through the outbox; the simulated answer
 * arriving over realtime (appended after parsing, with no other row re-rendering); reactions; the sidebar's sections.
 */
import { act, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { getRenderCounts, resetRenderCounts } from '../../../../src/dev/probes.ts';
import { MESSENGER_ANSWERS, MESSENGER_IDS } from '../../../../src/mocks/messaging.mock.ts';
import { createChatTestEnv, disposeChatTestEnvs, settle, stubJsdomScrollerHeight } from '../../chat/harness.tsx';
import { labelled, openConversation, openList, requested, row, waitForMessages } from './conversation.tsx';

// Pins the switches these tests exercise, so they hold whatever config/capabilities.ts ships
// (`pnpm check:capabilities` runs them with each switch flipped).
vi.mock('../../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../../setup/capabilities.ts')).withSwitches(importOriginal, {
    messaging: {
      enabled: true,
      typing: true,
      presence: true,
      reactions: true,
      threads: true,
      readReceipts: true,
      mentions: true,
      voiceNotes: true,
    },
    // The plain composer field.
    chat: { richComposer: false },
  }),
);

stubJsdomScrollerHeight();

afterEach(() => {
  cleanup();
  disposeChatTestEnvs();
});

const articles = () => [...document.querySelectorAll<HTMLElement>('[role="feed"] > article')];

describe('messenger conversation', () => {
  it('draws bubbles with a quote, reactions, the unread divider and the receipt of the user’s message', async () => {
    const env = createChatTestEnv();
    openConversation(env, MESSENGER_IDS.alex);
    await waitForMessages(8);
    expect(document.querySelectorAll('[data-ui="message-frame"]')).toHaveLength(8);
    expect(document.body.textContent).toContain(t('ui.chat.unread.count.other', { count: '2' }));
    expect(document.querySelector('[data-ui="reaction-bar"]')).not.toBeNull();
    expect(row(4).textContent).toContain('The cache warm-up took longer than usual');
    // The user's newest message is delivered (Alex's markers): the receipt says so.
    expect(row(5).querySelector('[data-ui="delivery-status"]')?.textContent).toContain(t('ui.chat.delivery.delivered'));
    const served = await requested(env);
    expect(served.has('listReadMarkers')).toBe(true);
    expect(served.has('listParticipants')).toBe(true);
  });

  it('posts through the outbox; the answer arrives over realtime and no other row re-renders', async () => {
    const env = createChatTestEnv();
    const messenger = env.runtime.messenger;
    if (!messenger) throw new Error('messenger mode is on by default');
    const release = messenger.acquire();
    try {
      openConversation(env, MESSENGER_IDS.alex);
      await waitForMessages(8);
      const field = document.querySelector('textarea');
      if (!field) throw new Error('no composer');
      fireEvent.change(field, { target: { value: 'Backport it please' } });
      fireEvent.keyDown(field, { key: 'Enter' });
      // The post, then Alex's answer (the simulation: delivered, read, typing, answer).
      await waitFor(
        () => {
          expect(articles()).toHaveLength(10);
        },
        { timeout: 5_000 },
      );
      await settle();
      expect(articles().at(-2)?.textContent).toContain('Backport it please');
      expect(articles().at(-2)?.textContent).toContain(t('ui.chat.delivery.read'));
      expect(articles().at(-1)?.textContent).toContain(MESSENGER_ANSWERS[0]);
      // Another message arrives over realtime: it is parsed, then appended; no other row re-renders.
      resetRenderCounts();
      const latest = env.runtime.timeline(MESSENGER_IDS.alex).index.last()?.message;
      if (!latest) throw new Error('no messages');
      await act(async () => {
        messenger.apply({
          type: 'message.created',
          message: {
            ...latest,
            id: 'arrived-1',
            position: latest.position + 1,
            content: 'One more **thing**',
            createdAt: new Date().toISOString(),
          },
        });
        await settle();
      });
      expect(articles()).toHaveLength(11);
      expect(articles().at(-1)?.querySelector('strong')?.textContent).toBe('thing');
      const rows = Object.keys(getRenderCounts()).filter((key) => key.startsWith('chat.row:'));
      expect(rows).toEqual(['chat.row:arrived-1']);
      // Reading it cleared the unread count the answer raised.
      await waitFor(async () => {
        const record = await env.services.api.getConversation(MESSENGER_IDS.alex);
        expect(record.unreadCount).toBe(0);
      });
    } finally {
      release();
    }
  });

  it('reacting changes that row only, at once', async () => {
    const env = createChatTestEnv();
    openConversation(env, MESSENGER_IDS.designCrit);
    await waitForMessages(7);
    const target = row(3);
    const pill = [...target.querySelectorAll('[aria-pressed]')].find((element) => element.textContent.includes('😍'));
    if (!pill) throw new Error('no reaction pill');
    resetRenderCounts();
    await act(async () => {
      fireEvent.click(pill);
      await settle();
    });
    expect(pill.getAttribute('aria-pressed')).toBe('true');
    expect(row(3).textContent).toContain('3');
    const rows = Object.keys(getRenderCounts()).filter((key) => key.startsWith('chat.row:'));
    expect(rows).toEqual([`chat.row:${MESSENGER_IDS.designCrit}-m4`]);
    expect(labelled(document.body, t('ui.chat.reactions.label'))).toBeTruthy();
  });

  it('splits the list: the assistant chats, and Messages with direct, groups and channels in order', async () => {
    const env = createChatTestEnv();
    openList(env);
    // The Assistant view first (A2.40, UI-SPEC § 8): no messenger section on it.
    const messages = await waitFor(() => {
      const found = [...document.querySelectorAll<HTMLElement>('[data-ui="segment"]')].find((segment) =>
        segment.textContent.startsWith(t('chat.sidebar.views.messages')),
      );
      if (found === undefined) throw new Error('no Messages segment');
      return found;
    });
    expect(document.body.textContent).not.toContain(t('chat.messenger.sidebar.sections.channels'));
    fireEvent.click(messages);
    await waitFor(() => {
      expect(document.body.textContent).toContain(t('chat.messenger.sidebar.sections.channels'));
    });
    const text = document.body.textContent;
    const at = (label: string) => text.indexOf(label);
    expect(at(t('chat.messenger.sidebar.sections.direct'))).toBeLessThan(
      at(t('chat.messenger.sidebar.sections.groups')),
    );
    expect(at(t('chat.messenger.sidebar.sections.groups'))).toBeLessThan(
      at(t('chat.messenger.sidebar.sections.channels')),
    );
    expect(text).toContain('#general');
    const log = await env.apiHandle.requestLog();
    const kinds = log
      .filter((entry) => entry.endpoint === 'listConversations')
      .map((entry) => (entry.params as { readonly query?: { readonly kind?: string } } | null)?.query?.kind);
    expect(new Set(kinds)).toEqual(new Set(['assistant', 'messenger']));
  });
});
