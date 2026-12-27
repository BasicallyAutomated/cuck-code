/**
 * An old chat the import has not brought into a session yet, beside the Code tab (one chat, step 17): its link says it
 * has not moved yet and that nothing in it is lost, with no composer: the old assistant view and its client queue are
 * gone (decision D2), and after `chat-import --apply` every chat is a session (its old link opens it). The list still
 * shows it, so a person sees it is kept.
 *
 * Negative control: before this step it opened the old assistant view (its timeline and composer, a send queued while
 * a reply ran).
 */
import { cleanup, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { MOCK_CONVERSATION_IDS } from '../../../../src/mocks/chat.mock.ts';
import { createChatTestEnv, disposeChatTestEnvs, stubJsdomScrollerHeight } from '../../chat/harness.tsx';
import { openConversation } from './conversation.tsx';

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

describe('an old chat not moved yet', () => {
  it('says so under its own title, with no composer and no timeline', async () => {
    const env = createChatTestEnv();
    openConversation(env, MOCK_CONVERSATION_IDS.welcome);
    expect(await screen.findByText(t('chat.notMoved.description'))).toBeTruthy();
    expect(screen.getByText(t('chat.notMoved.title'))).toBeTruthy();
    const record = await env.services.api.getConversation(MOCK_CONVERSATION_IDS.welcome);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(record.title);
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(document.querySelector('[role="feed"]')).toBeNull();
  });
});
