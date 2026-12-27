/**
 * Report on a flagged reply's notice, on a chat on sessions (one chat 17d; `moderation.outputSafety` and
 * `moderation.report`): the withheld notice (and the warning, the cover) carries the Chat tab's Report, which opens the
 * report dialog for that reply, as its More menu's Report does.
 *
 * Negative control: after one chat 17b the one chat's FlaggedReply gave the gate no actions, so the withheld notice had
 * no Report (tests/e2e/shell/moderation.spec.ts noted it as a gap).
 */
import { cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { disposeChatTestEnvs, stubJsdomScrollerHeight } from '../../chat/harness.tsx';
import { openChatWithReply } from './one-chat-reply.tsx';

vi.mock('../../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../../setup/capabilities.ts')).withSwitches(importOriginal, {
    code: { enabled: true },
    moderation: { outputSafety: true, report: true },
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

describe('Report on a flagged reply on a chat on sessions', () => {
  it('the withheld notice’s Report opens the report dialog for the reply', async () => {
    await openChatWithReply([], {
      content: '',
      parts: [],
      safety: { level: 'high', categories: [], action: 'withhold' },
    });
    expect(await screen.findByText(t('ui.safety.withheld.title'), {}, { timeout: 8000 })).toBeTruthy();
    const notice = document.querySelector('[data-ui="withheld-notice"]');
    const report = [...(notice?.querySelectorAll('button') ?? [])].find(
      (button) => button.textContent === t('moderation.report.action'),
    );
    expect(report).toBeDefined();
    fireEvent.click(report as HTMLButtonElement);
    expect(await screen.findByRole('dialog', { name: t('moderation.report.reply') }, { timeout: 8000 })).toBeTruthy();
  });
});
