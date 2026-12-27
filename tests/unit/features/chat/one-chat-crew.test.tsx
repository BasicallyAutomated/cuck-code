/**
 * Crew cards on a chat on sessions (one chat 17d: the Chat tab's crew sheet, A2.7 / A5.63, kept on the one chat): a
 * reply's subagent result card is drawn where it came, and pressing it opens the crew sheet with the chat's own
 * session's crew (`listCodeSubagents` of that session), read only once the card is pressed.
 *
 * Negative control: after one chat step 17 the Chat tab's chats drew nothing for these parts (ChatPage handed its
 * transcript the steer cards only), so neither the card nor its Open was there.
 */
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { SubagentResultPart } from '../../../../src/api/contract/index.ts';
import { t } from '../../../../src/copy/index.ts';
import { createChatTestEnv, disposeChatTestEnvs, stubJsdomScrollerHeight } from '../../chat/harness.tsx';
import { openChatWithReply } from './one-chat-reply.tsx';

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
  vi.restoreAllMocks();
});

const RESULT: SubagentResultPart = {
  type: 'subagent_result',
  id: 'r1',
  subagent: {
    subagentId: 'w1',
    role: 'coder',
    title: 'Parse ISO dates',
    mode: 'acceptEdits',
    modelId: 'qwen3p8-coder',
    modelReason: null,
    status: 'done',
  },
  summary: 'parseIsoDate added.',
  costUsd: 0.009,
  durationMs: null,
};

describe('crew cards on a chat on sessions', () => {
  it('a reply’s subagent result is drawn, and Open shows the chat’s crew (asked for only then)', async () => {
    const env = createChatTestEnv();
    const list = vi.spyOn(env.services.api, 'listCodeSubagents');
    const start = vi.spyOn(env.services.api, 'startProjectlessChat');
    await openChatWithReply([RESULT], {}, env);
    const started = start.mock.results[0];
    if (started?.type !== 'return') throw new Error('a started chat expected');
    const chat = await started.value;
    expect(
      await screen.findByText(t('ui.chat.crew.result.done', { title: 'Parse ISO dates' }), {}, { timeout: 8000 }),
    ).toBeTruthy();
    expect(list).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: t('ui.chat.crew.result.open') }));
    expect(await screen.findByRole('dialog', { name: t('ui.chat.crew.label') })).toBeTruthy();
    await waitFor(() => {
      expect(list).toHaveBeenCalledWith(chat.id, expect.anything());
    });
  });
});
