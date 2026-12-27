/**
 * Messenger mode on with each of its optional parts off (config/capabilities.ts › messaging, pinned): `typing`,
 * `presence`, `reactions`, `threads`, `readReceipts`, `mentions` and `voiceNotes`. Each leaves no control, no mark
 * and no request behind — no typing indicator (a realtime `typing` event changes nothing) and no `sendTyping`; no
 * presence dot; no reaction bar and no `setReaction`; no thread chip and no `listThreadReplies`; no "Delivered" /
 * "Read" and no `listReadMarkers`; no "@" suggestions and no mention marks; no record button, no voice message
 * player and no `fetchAudio` — while the messenger itself still lists, opens and posts. The on-state is
 * tests/unit/features/chat/messenger.test.tsx; messenger mode off is tests/unit/features/chat/messaging-off.test.tsx.
 */
import { act, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { MESSENGER_IDS, MESSENGER_THREAD_ROOT } from '../../../../src/mocks/messaging.mock.ts';
import type { PlatformVoiceRecorder } from '../../../../src/platform/index.ts';
import { createChatTestEnv, disposeChatTestEnvs, settle, stubJsdomScrollerHeight } from '../../chat/harness.tsx';
import { openConversation, openList, showMessages, requested } from '../chat/conversation.tsx';

vi.mock('../../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../../setup/capabilities.ts')).withSwitches(importOriginal, {
    messaging: {
      enabled: true,
      typing: false,
      presence: false,
      reactions: false,
      threads: false,
      readReceipts: false,
      mentions: false,
      voiceNotes: false,
    },
    // The plain composer field (its textarea is driven below).
    chat: { richComposer: false },
  }),
);

stubJsdomScrollerHeight();

afterEach(() => {
  cleanup();
  disposeChatTestEnvs();
  vi.restoreAllMocks();
});

const articles = () => [...document.querySelectorAll<HTMLElement>('[role="feed"] > article')];

/** Waits until the conversation's messages are on screen (however many it holds). */
async function waitForSome(): Promise<void> {
  await waitFor(
    () => {
      expect(articles().length).toBeGreaterThan(0);
    },
    { timeout: 5_000 },
  );
  await settle();
}

function composerField(): HTMLTextAreaElement {
  const field = document.querySelector('textarea');
  if (!field) throw new Error('no composer');
  return field;
}

describe('messenger parts off', () => {
  it('typing: a realtime typing event shows nothing, and typing in the composer announces nothing', async () => {
    const env = createChatTestEnv();
    const messenger = env.runtime.messenger;
    if (!messenger) throw new Error('messenger mode is pinned on');
    const sendTyping = vi.spyOn(env.services.api, 'sendTyping');
    openConversation(env, MESSENGER_IDS.alex);
    await waitForSome();
    await act(async () => {
      messenger.apply({ type: 'typing', conversationId: MESSENGER_IDS.alex, personId: 'person-alex', typing: true });
      await settle();
    });
    expect(document.querySelector('[data-ui="typing-indicator"]')).toBeNull();
    expect(document.body.textContent).not.toContain(t('ui.chat.typing.one', { name: 'Alex Chen' }));
    fireEvent.change(composerField(), { target: { value: 'Still here' } });
    await settle();
    expect(sendTyping).not.toHaveBeenCalled();
  });

  it('presence: the direct conversations list their people with no presence dot', async () => {
    const env = createChatTestEnv();
    openList(env);
    await showMessages();
    await waitFor(() => {
      expect(document.body.textContent).toContain(t('chat.messenger.sidebar.sections.direct'));
    });
    await waitFor(() => {
      expect(document.body.textContent).toContain('Alex Chen');
    });
    await settle();
    expect(document.querySelectorAll('[data-ui="avatar"]').length).toBeGreaterThan(0);
    expect(document.querySelector('[data-ui="presence-dot"]')).toBeNull();
  });

  it('reactions and receipts: no reaction bar, no Delivered or Read, and neither request', async () => {
    const env = createChatTestEnv();
    openConversation(env, MESSENGER_IDS.designCrit);
    await waitForSome();
    // The mock's seeded reactions are still in the data; none is drawn and none can be added.
    expect(document.querySelector('[data-ui="reaction-bar"]')).toBeNull();
    expect(document.querySelector('[aria-label="' + t('ui.chat.reactions.label') + '"]')).toBeNull();
    cleanup();
    openConversation(env, MESSENGER_IDS.alex);
    await waitForSome();
    const text = document.body.textContent;
    expect(text).not.toContain(t('ui.chat.delivery.delivered'));
    expect(text).not.toContain(t('ui.chat.delivery.read'));
    const served = await requested(env);
    expect(served.has('listReadMarkers')).toBe(false);
    expect(served.has('setReaction')).toBe(false);
  });

  it('threads and mentions: no thread chip, no thread request, no mention marks and no "@" suggestions', async () => {
    const env = createChatTestEnv();
    openConversation(env, MESSENGER_IDS.general);
    await waitForSome();
    // #general's thread root is on screen, but no "n replies, last reply …" chip is drawn anywhere.
    expect(document.querySelector(`[role="feed"] > article[data-key="${MESSENGER_THREAD_ROOT}"]`)).not.toBeNull();
    const lastReply = t('ui.chat.thread.lastReply', { time: '' }).trim();
    expect(
      [...document.querySelectorAll('[aria-label]')].some((element) =>
        (element.getAttribute('aria-label') ?? '').includes(lastReply),
      ),
    ).toBe(false);
    expect(document.body.textContent).not.toContain(lastReply);
    // Sam's "@robin …" is plain text: the markdown pipeline marks no mention.
    await waitFor(() => {
      expect(document.body.textContent).toContain('could you look at the empty-state copy');
    });
    expect(document.querySelector('[data-mention]')).toBeNull();
    fireEvent.change(composerField(), { target: { value: '@sa', selectionStart: 3, selectionEnd: 3 } });
    await settle();
    expect(document.querySelector('[data-ui="mention-suggest"]')).toBeNull();
    const served = await requested(env);
    expect(served.has('listThreadReplies')).toBe(false);
  });

  it('voice notes: no record button even with a recorder, no player and no audio request', async () => {
    const recorder = (): PlatformVoiceRecorder => {
      throw new Error('voice notes are off: the recorder is never started');
    };
    const env = createChatTestEnv({ platform: { voiceRecorder: recorder } });
    openConversation(env, MESSENGER_IDS.priya);
    await waitForSome();
    expect(document.querySelector(`[aria-label="${t('chat.messenger.voice.record')}"]`)).toBeNull();
    expect(document.querySelector('[data-ui="voice-recorder"]')).toBeNull();
    expect(document.querySelector('[data-ui="audio-player"]')).toBeNull();
    const served = await requested(env);
    expect(served.has('fetchAudio')).toBe(false);
  });

  it('the messenger still posts: the message is sent and drawn', async () => {
    const env = createChatTestEnv();
    openConversation(env, MESSENGER_IDS.alex);
    await waitForSome();
    const before = articles().length;
    const field = composerField();
    fireEvent.change(field, { target: { value: 'Backport it please' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    await waitFor(
      () => {
        expect(articles().length).toBeGreaterThan(before);
      },
      { timeout: 5_000 },
    );
    expect(document.body.textContent).toContain('Backport it please');
    await waitFor(async () => {
      expect((await requested(env)).has('postMessage')).toBe(true);
    });
  });
});
