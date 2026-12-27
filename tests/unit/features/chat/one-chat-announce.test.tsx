/**
 * What a screen reader hears on a chat on sessions (one chat 17d: the Chat tab's announcements, kept on the one chat),
 * through the app's one live region (useAnnounce): a reply that finished ("Response complete"), one that was stopped
 * ("Response stopped"), one that failed (assertive, with its reason), and an earlier page the person loaded ("Loaded 2
 * earlier messages"). Each once, never per streamed word.
 *
 * Negative control: after one chat step 17 the one chat announced none of them (the chat.announce keys had no reader).
 */
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Message, StreamOutcome } from '../../../../src/api/contract/index.ts';
import { t } from '../../../../src/copy/index.ts';
import {
  resetAnnouncerForTests,
  subscribeAnnouncements,
  type Announcement,
} from '../../../../packages/ui/src/Announcer/store.ts';
import { createChatTestEnv, disposeChatTestEnvs, stubJsdomScrollerHeight } from '../../chat/harness.tsx';
import { exchange, openChatWithMessages } from './one-chat-history.tsx';

vi.mock('../../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../../setup/capabilities.ts')).withSwitches(importOriginal, { code: { enabled: true } }),
);

stubJsdomScrollerHeight();
beforeAll(async () => {
  await import('../../../../src/workers/markdown/pipeline.ts');
});

let heard: Announcement[] = [];
let off: () => void = () => undefined;
beforeEach(() => {
  resetAnnouncerForTests();
  heard = [];
  off = subscribeAnnouncements((announcement) => {
    heard.push(announcement);
  });
});
afterEach(() => {
  off();
  cleanup();
  disposeChatTestEnvs();
  vi.restoreAllMocks();
});

const said = (text: string) => heard.filter((announcement) => announcement.message === text);

/** Sends `words` from the chat's composer once it takes them. */
async function send(words: string): Promise<void> {
  const field = await waitFor(
    () => {
      const box = screen.getByRole('textbox', { name: t('code.chats.composerLabel') });
      expect(box).toBeEnabled();
      return box;
    },
    { timeout: 8000 },
  );
  fireEvent.change(field, { target: { value: words } });
  fireEvent.keyDown(field, { key: 'Enter' });
}

describe('announcements on a chat on sessions', () => {
  it('a reply that finished is announced once', async () => {
    await openChatWithMessages(null);
    await send('Tell me more');
    await waitFor(
      () => {
        expect(said(t('chat.announce.complete'))).toHaveLength(1);
      },
      { timeout: 8000 },
    );
    expect(said(t('chat.announce.complete'))[0]?.politeness).toBe('polite');
  });

  it('a reply that failed is announced once, assertively, with its reason', async () => {
    await openChatWithMessages(null, createChatTestEnv({ mock: 'sendCodeMessage:errorMidStream' }));
    await send('Tell me more');
    await waitFor(
      () => {
        expect(heard.filter((announcement) => announcement.politeness === 'assertive')).toHaveLength(1);
      },
      { timeout: 8000 },
    );
    const failed = heard.find((announcement) => announcement.politeness === 'assertive');
    expect(failed?.message.startsWith(t('chat.announce.failed', { reason: '' }).trim())).toBe(true);
    expect(said(t('chat.announce.complete'))).toHaveLength(0);
  });

  it('a stopped reply is announced once', async () => {
    const { env } = await openChatWithMessages(null);
    // A reply that runs until it is stopped: its stream ends as stopped once Stop cancels it.
    vi.spyOn(env.services.api, 'sendCodeMessage').mockImplementation((sessionId, body, options) => {
      const reply: Message = {
        id: body.assistantClientMessageId,
        clientMessageId: body.assistantClientMessageId,
        conversationId: sessionId,
        role: 'assistant',
        content: '',
        status: 'streaming',
        position: 2,
        createdAt: '2026-12-10T08:00:00.000Z',
      };
      let end: (outcome: StreamOutcome) => void = () => undefined;
      const done = new Promise<StreamOutcome>((resolve) => {
        end = resolve;
      });
      queueMicrotask(() => {
        options.onEvent({ type: 'message.created', message: reply });
      });
      return {
        docId: body.assistantClientMessageId,
        done,
        cancel: () => {
          const stopped = { ...reply, status: 'stopped' as const };
          options.onEvent({ type: 'message.stopped', message: stopped });
          end({ kind: 'stopped', message: stopped });
        },
        detach: () => undefined,
      };
    });
    await send('Tell me more');
    await userEvent.click(await screen.findByRole('button', { name: t('ui.chat.sendSlot.stop') }, { timeout: 8000 }));
    await waitFor(
      () => {
        expect(said(t('chat.announce.stopped'))).toHaveLength(1);
      },
      { timeout: 8000 },
    );
  });

  it('an earlier page the person loads is announced with its count', async () => {
    const older = (chatId: string): Message[] =>
      exchange(chatId, { id: 't0:in', content: 'Earlier words' }, { id: 't0', content: 'Earlier reply', parts: [] });
    await openChatWithMessages((chatId) => exchange(chatId), createChatTestEnv(), older);
    expect(heard).toHaveLength(0);
    await userEvent.click(
      await screen.findByRole('button', { name: t('code.agent.history.loadEarlier') }, { timeout: 8000 }),
    );
    await waitFor(() => {
      expect(said(t('chat.timeline.loadedOlder.other', { count: '2' }))).toHaveLength(1);
    });
  });
});
