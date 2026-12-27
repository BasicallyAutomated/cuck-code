/**
 * The context meter on a chat on sessions (`chat.usage`, one chat 17d: the Chat tab's meter, kept on the one chat): the
 * options menu opens with how much of the model's context window the chat fills, read from its newest reply's calls
 * (the last model step that answered: what it read and wrote is what the next message starts from) against the window
 * of the model that wrote it. With `chat.usage` off: no meter, and no calls are asked for it.
 *
 * Negative control: after one chat step 17 the session's options menu had no context header (the switch was dead).
 */
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { MessageCall, MessageCalls } from '../../../../src/api/contract/index.ts';
import { t } from '../../../../src/copy/index.ts';
import { createChatTestEnv, disposeChatTestEnvs, stubJsdomScrollerHeight } from '../../chat/harness.tsx';
import { exchange, openChatWithMessages } from './one-chat-history.tsx';

vi.mock('../../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../../setup/capabilities.ts')).withSwitches(importOriginal, {
    code: { enabled: true },
    chat: { usage: true },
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

const call = (over: Partial<MessageCall>): MessageCall => ({
  id: 'c1',
  at: '2026-12-10T08:00:00.000Z',
  role: 'coder',
  subagentId: null,
  engine: null,
  modelId: 'meter-model',
  modelName: 'Meter model',
  accountLabel: null,
  outcome: 'ok',
  reason: null,
  hops: [],
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  costUsd: null,
  costGap: null,
  latencyMs: null,
  attribution: 'exact',
  ...over,
});

const CALLS: MessageCalls = {
  messageId: 't1',
  calls: [
    call({ id: 'c1', role: 'router', modelId: 'router', inputTokens: 900, outputTokens: 10 }),
    call({ id: 'c2', inputTokens: 40_000, outputTokens: 2_000 }),
    // The last step: it read 50,000 tokens (30,000 from the cache) and wrote 10,000: the next message starts at 60,000.
    call({ id: 'c3', inputTokens: 20_000, cacheReadTokens: 30_000, outputTokens: 10_000 }),
  ],
  generatedModelId: 'meter-model',
  generatedModelName: 'Meter model',
  askedModelId: null,
  askedModelName: null,
  mismatch: null,
  approximate: false,
  running: false,
  costUsd: null,
  unpricedCalls: 0,
};

describe('the context meter on a chat on sessions', () => {
  it('heads the options menu with the share of the window the chat fills', async () => {
    const env = createChatTestEnv();
    const api = env.services.api;
    vi.spyOn(api, 'getCodeMessageCalls').mockResolvedValue(CALLS);
    const listed = await api.listModels();
    const base = listed.models[0];
    if (base === undefined) throw new Error('the mock lists no model');
    vi.spyOn(api, 'listModels').mockResolvedValue({
      ...listed,
      models: [...listed.models, { ...base, id: 'meter-model', name: 'Meter model', contextWindow: 200_000 }],
    });
    await openChatWithMessages((chatId) => exchange(chatId), env);
    expect(await screen.findByText('Here it is.', {}, { timeout: 8000 })).toBeTruthy();
    await userEvent.click(await screen.findByRole('button', { name: /^Options/ }));
    await waitFor(() => {
      const header = document.querySelector('[data-ui="composer-menu-context"]');
      expect(header?.textContent).toContain(t('ui.composerMenu.context'));
      expect(header?.textContent).toContain('30');
    });
  });
});
