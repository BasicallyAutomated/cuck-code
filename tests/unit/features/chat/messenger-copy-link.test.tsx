/**
 * A messenger message's More menu keeps "Copy link" (`reach.deepLinks`) now that the chat store's view draws messenger
 * conversations only (one chat, step 17): its rows read the copy function the view provides.
 *
 * Negative control: the first cut of step 17 (19c49dc72) dropped that provider with the old assistant rows, and the
 * item was gone.
 */
import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { MESSENGER_IDS } from '../../../../src/mocks/messaging.mock.ts';
import { createChatTestEnv, disposeChatTestEnvs, settle, stubJsdomScrollerHeight } from '../../chat/harness.tsx';
import { labelled, openConversation, row, waitForMessages } from './conversation.tsx';

vi.mock('../../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../../setup/capabilities.ts')).withSwitches(importOriginal, {
    messaging: { enabled: true },
    reach: { deepLinks: true },
  }),
);

stubJsdomScrollerHeight();
afterEach(() => {
  cleanup();
  disposeChatTestEnvs();
});

describe('a messenger message’s More menu', () => {
  it('offers Copy link', async () => {
    const env = createChatTestEnv();
    openConversation(env, MESSENGER_IDS.alex);
    await waitForMessages(8);
    const target = row(4);
    await act(async () => {
      fireEvent.pointerEnter(target);
      await settle();
    });
    fireEvent.click(labelled(row(4), t('ui.messageActions.more')));
    expect(await screen.findByRole('menuitem', { name: t('reach.link.copy') })).toBeTruthy();
  });
});
