/**
 * `moderation.outputSafety` off on a chat on sessions: `Message.safety` is ignored and a flagged reply shows as it came
 * (no warning, no cover, no Show anyway).
 */
import { cleanup, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { CAPABILITIES } from '../../../../config/capabilities.ts';
import { t } from '../../../../src/copy/index.ts';
import { disposeChatTestEnvs, stubJsdomScrollerHeight } from '../../chat/harness.tsx';
import { openChatWithReply } from './one-chat-reply.tsx';

vi.mock('../../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../../setup/capabilities.ts')).withSwitches(importOriginal, {
    code: { enabled: true },
    moderation: { outputSafety: false },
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

describe('moderation.outputSafety off on a chat on sessions', () => {
  it('pins the switch off', () => {
    expect(CAPABILITIES.moderation.outputSafety).toBe(false);
  });

  it('a flagged reply shows as it came', async () => {
    await openChatWithReply([], { safety: { level: 'medium', categories: ['harassment'], action: 'blur' } });
    expect(await screen.findByText('Here it is.', {}, { timeout: 8000 })).toBeTruthy();
    expect(screen.queryByText(t('ui.safety.blur.notice'))).toBeNull();
    expect(screen.queryByRole('button', { name: t('ui.safety.reveal') })).toBeNull();
  });
});
