/**
 * The flagged-reply gate on a chat on sessions (`moderation.outputSafety`): a reply the backend's classifier flagged
 * (`Message.safety`) is held on the one chat's rows (src/app/chat-surface/ChatMessage.tsx): `blur` hides it behind
 * "Show anyway" (and shows it once pressed), `withhold` shows the withheld notice instead, `warn` shows it under the
 * warning. Over the real one-chat surface in the Chat tab's SessionThread.
 *
 * Negative control: after one chat step 17 a flagged reply showed as it came (nothing read `safety`).
 */
import { cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { CAPABILITIES } from '../../../../config/capabilities.ts';
import { t } from '../../../../src/copy/index.ts';
import { disposeChatTestEnvs, stubJsdomScrollerHeight } from '../../chat/harness.tsx';
import { openChatWithReply } from './one-chat-reply.tsx';

vi.mock('../../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../../setup/capabilities.ts')).withSwitches(importOriginal, {
    code: { enabled: true },
    moderation: { outputSafety: true },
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

const reveal = () => screen.findByRole('button', { name: t('ui.safety.reveal') }, { timeout: 8000 });

describe('a flagged reply on a chat on sessions', () => {
  it('pins the switch on', () => {
    expect(CAPABILITIES.moderation.outputSafety).toBe(true);
  });

  it('blur: hidden behind Show anyway, shown once pressed', async () => {
    await openChatWithReply([], { safety: { level: 'medium', categories: ['harassment'], action: 'blur' } });
    expect(await screen.findByText(t('ui.safety.blur.notice'), {}, { timeout: 8000 })).toBeTruthy();
    fireEvent.click(await reveal());
    expect(await screen.findByRole('button', { name: t('ui.safety.hide') })).toBeTruthy();
  });

  it('withhold: the withheld notice in its place', async () => {
    await openChatWithReply([], {
      content: '',
      parts: [],
      safety: { level: 'high', categories: [], action: 'withhold' },
    });
    expect(await screen.findByText(t('ui.safety.withheld.title'), {}, { timeout: 8000 })).toBeTruthy();
  });

  it('warn: the reply under the warning', async () => {
    await openChatWithReply([], { safety: { level: 'low', categories: [], action: 'warn' } });
    expect(await screen.findByText(t('ui.safety.warn.title'), {}, { timeout: 8000 })).toBeTruthy();
    expect(await screen.findByText('Here it is.')).toBeTruthy();
  });
});
