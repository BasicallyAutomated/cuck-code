/**
 * An open chat on sessions under a plan, and the chat tour's anchors (one chat 17d; the shell gaps lane 17c found):
 *  - `billing`: on a plan whose messages are spent (the mock's Free plan), the hard stop shows above the open chat's
 *    field and Send stays off; Add opens the plans (the plan has no files in chat). On the default plan: no notice.
 *  - the chat tour's anchors (`chat.composer`, `chat.model`) are on the open chat's composer and options too, not only
 *    on New chat's, so the tour finds them in a chat.
 *
 * Negative control: after one chat step 17 only New chat's composer had the limit notice and the anchors.
 */
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { createChatTestEnv, disposeChatTestEnvs, settle, stubJsdomScrollerHeight } from '../../chat/harness.tsx';
import { exchange, openChatWithMessages } from './one-chat-history.tsx';

vi.mock('../../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../../setup/capabilities.ts')).withSwitches(importOriginal, {
    code: { enabled: true },
    billing: { enabled: true, limits: true },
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

const field = () => screen.findByRole('textbox', { name: t('code.chats.composerLabel') }, { timeout: 8000 });

describe('an open chat on sessions under a plan', () => {
  it('a spent meter: the hard stop above the field, Send off; Add opens the plans', async () => {
    const env = createChatTestEnv();
    await env.services.api.changePlan({ planId: 'plan-free', interval: null });
    await openChatWithMessages((chatId) => exchange(chatId), env);
    const box = await field();
    const notice = await waitFor(() => {
      const found = document.querySelector<HTMLElement>('[data-ui="limit-notice"]');
      if (found === null) throw new Error('no notice yet');
      return found;
    });
    expect(notice).toHaveAttribute('data-level', 'reached');
    fireEvent.change(box, { target: { value: 'Hi' } });
    expect(screen.getByRole('button', { name: t('ui.chat.sendSlot.send') })).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(screen.getByRole('button', { name: t('chat.composer.add') }));
    expect(await screen.findByRole('menuitem', { name: t('chat.attachLocked') })).toBeInTheDocument();
  });

  it('the default plan: no notice; the tour finds the composer and the options', async () => {
    await openChatWithMessages((chatId) => exchange(chatId));
    const box = await field();
    await settle(10);
    expect(document.querySelector('[data-ui="limit-notice"]')).toBeNull();
    expect(box.closest('[data-tour-anchor="chat.composer"]')).not.toBeNull();
    const options = screen.getByRole('button', { name: /^Options/ });
    expect(options.closest('[data-tour-anchor="chat.model"]')).not.toBeNull();
  });
});
