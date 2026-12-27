/**
 * A reply's sources on a chat on sessions (one chat 17d: an imported chat keeps its `citation` parts on its turn,
 * server/features/sessions/chat-import.ts): the reply lists them under its words (chat-ui SourceList, "1 source"), and
 * its numbered markers read them. With `chat.citations` off, no list.
 *
 * Negative control: after one chat step 17 the shared reply drawing passed citation parts over (no "1 source").
 */
import { cleanup, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { MessagePart } from '../../../../src/api/contract/index.ts';
import { t } from '../../../../src/copy/index.ts';
import { disposeChatTestEnvs, stubJsdomScrollerHeight } from '../../chat/harness.tsx';
import { openChatWithReply } from './one-chat-reply.tsx';

vi.mock('../../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../../setup/capabilities.ts')).withSwitches(importOriginal, {
    code: { enabled: true },
    chat: { citations: true },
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

const SOURCE: MessagePart = {
  type: 'citation',
  id: 'src-1',
  title: 'Lighthouses of the North Sea',
  url: 'https://example.org/lighthouses',
};

describe('a reply’s sources on a chat on sessions', () => {
  it('are listed under the reply', async () => {
    await openChatWithReply([SOURCE]);
    expect(
      await screen.findByText(t('ui.sourceList.count.one', { count: '1' }), { exact: false }, { timeout: 8000 }),
    ).toBeTruthy();
  });
});
