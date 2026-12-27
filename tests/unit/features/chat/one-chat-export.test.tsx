/**
 * Export on a chat on sessions (one chat 17d; `export.conversations`): the open chat's header has the Chat tab's More
 * menu with "Export…", and its dialog loads the chat from its session (the session's title, every page of its
 * messages, oldest first), as a conversation of the chat store loads its own.
 *
 * Negative control: after one chat step 17 an open chat had no Export (useConversationExport only in the messenger's
 * view), and the export loader read the chat store only (a session's id: not found).
 */
import { cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { loadConversationExport } from '../../../../src/app/export/load.ts';
import { t } from '../../../../src/copy/index.ts';
import { createChatTestEnv, disposeChatTestEnvs, stubJsdomScrollerHeight } from '../../chat/harness.tsx';
import { exchange, openChatWithMessages } from './one-chat-history.tsx';

vi.mock('../../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../../setup/capabilities.ts')).withSwitches(importOriginal, {
    code: { enabled: true },
    export: { conversations: true },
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

describe('export on a chat on sessions', () => {
  it('the header’s More menu has Export, which opens the export dialog', async () => {
    await openChatWithMessages((chatId) => exchange(chatId));
    fireEvent.click(await screen.findByRole('button', { name: t('chat.thread.actions') }, { timeout: 8000 }));
    fireEvent.click(await screen.findByRole('menuitem', { name: t('exporting.action') }));
    expect(
      await screen.findByRole('dialog', { name: t('exporting.dialog.conversationTitle') }, { timeout: 8000 }),
    ).toBeTruthy();
  });

  it('loads the chat from its session: its title and every page of its messages, oldest first', async () => {
    const older = (chatId: string) => exchange(chatId, { id: 't0:in', content: 'First words' }, { id: 't0' });
    const { env, chat } = await openChatWithMessages(
      (chatId) => exchange(chatId, { content: 'Later words' }),
      createChatTestEnv(),
      older,
    );
    const loaded = await loadConversationExport(env.services.api, chat.id);
    expect(loaded.conversation).toMatchObject({ id: chat.id, kind: 'assistant', title: chat.title });
    expect(loaded.messages.map((message) => message.content)).toEqual([
      'First words',
      'Here it is.',
      'Later words',
      'Here it is.',
    ]);
  });
});
