/**
 * The composer under a plan (capability `billing`): on a plan whose messages are spent (the mock's Free plan),
 * the hard stop shows above the field and Send stays off; Attach stays, renamed, because the plan has no files in
 * chat. On the default plan (Plus): no notice, Attach as usual.
 * Since one chat step 17 (owner-approved test update) this is the new chat's composer, the one the Chat tab keeps.
 */
import { cleanup, fireEvent, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { createChatTestEnv, disposeChatTestEnvs, settle, stubJsdomScrollerHeight } from '../../chat/harness.tsx';
import { openNewChat, screen } from './conversation.tsx';

vi.mock('../../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../../setup/capabilities.ts')).withSwitches(importOriginal, {
    billing: { enabled: true, limits: true },
    chat: { attachments: true, richComposer: false },
    messaging: { enabled: false },
  }),
);

stubJsdomScrollerHeight();

afterEach(() => {
  cleanup();
  disposeChatTestEnvs();
});

describe('composer and the plan', () => {
  it('a spent meter: the hard stop with Upgrade, Send off; Attach opens the plans instead', async () => {
    const env = createChatTestEnv();
    await env.services.api.changePlan({ planId: 'plan-free', interval: null });
    openNewChat(env);
    await screen.findByRole('textbox', { name: t('chat.composer.label') });
    const notice = await waitFor(() => {
      const found = document.querySelector<HTMLElement>('[data-ui="limit-notice"]');
      if (found === null) throw new Error('no notice yet');
      return found;
    });
    expect(notice).toHaveAttribute('data-level', 'reached');
    expect(notice).toHaveTextContent(t('billing.limit.reached.title', { meter: t('billing.meters.messages') }));
    fireEvent.change(screen.getByRole('textbox', { name: t('chat.composer.label') }), { target: { value: 'Hi' } });
    expect(screen.getByRole('button', { name: t('ui.chat.sendSlot.send') })).toHaveAttribute('aria-disabled', 'true');
    // The Add menu stays, its one item named for the plan (it opens the plans, not the picker).
    fireEvent.click(screen.getByRole('button', { name: t('chat.composer.add') }));
    expect(await screen.findByRole('menuitem', { name: t('chat.attachLocked') })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: t('chat.composer.addFiles') })).toBeNull();
  });

  it('the default plan: no notice, Add offers files as usual', async () => {
    const env = createChatTestEnv();
    openNewChat(env);
    await screen.findByRole('textbox', { name: t('chat.composer.label') });
    await settle(10);
    expect(document.querySelector('[data-ui="limit-notice"]')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: t('chat.composer.add') }));
    expect(await screen.findByRole('menuitem', { name: t('chat.composer.addFiles') })).toBeInTheDocument();
  });
});
