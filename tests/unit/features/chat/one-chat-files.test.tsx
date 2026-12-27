/**
 * The files a message carries, on a chat on sessions (one chat 17d; session turns carry them since step 14a: the
 * person's words' `attachment` parts): they are drawn under the person's words, as the Chat tab drew them (the file
 * tiles; a picture opens in the viewer). With `chat.attachments` off, none is drawn.
 *
 * Negative control: after one chat step 17 the one chat's rows drew the words only (every imported chat's files hidden).
 */
import { cleanup, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Attachment } from '../../../../src/api/contract/index.ts';
import { disposeChatTestEnvs, stubJsdomScrollerHeight } from '../../chat/harness.tsx';
import { exchange, openChatWithMessages } from './one-chat-history.tsx';

vi.mock('../../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../../setup/capabilities.ts')).withSwitches(importOriginal, {
    code: { enabled: true },
    chat: { attachments: true },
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

const NOTES: Attachment = {
  id: 'att-notes',
  name: 'trip-notes.txt',
  mimeType: 'text/plain',
  sizeBytes: 1200,
  url: null,
  createdAt: '2026-12-10T08:00:00.000Z',
};

describe('the files a message carries, on a chat on sessions', () => {
  it('are drawn under the person’s words', async () => {
    await openChatWithMessages((chatId) =>
      exchange(chatId, {
        content: 'Plan the trip from these',
        parts: [
          { type: 'text', text: 'Plan the trip from these' },
          { type: 'attachment', attachment: NOTES },
        ],
      }),
    );
    expect(await screen.findByText('Plan the trip from these', {}, { timeout: 8000 })).toBeTruthy();
    expect(await screen.findByText('trip-notes.txt')).toBeTruthy();
  });
});
