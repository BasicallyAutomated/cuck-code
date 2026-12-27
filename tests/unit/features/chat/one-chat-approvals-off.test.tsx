/**
 * `approvals.inChat` off on a chat on sessions: a reply's `approval_request` part is passed over (no card, nothing to
 * decide in place, no approval request made), while the reply's words still show.
 */
import { cleanup, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { CAPABILITIES } from '../../../../config/capabilities.ts';
import { approvalSample } from '../../../../src/mocks/approvals.mock.ts';
import { disposeChatTestEnvs, stubJsdomScrollerHeight } from '../../chat/harness.tsx';
import { openChatWithReply } from './one-chat-reply.tsx';

vi.mock('../../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../../setup/capabilities.ts')).withSwitches(importOriginal, {
    code: { enabled: true },
    approvals: { inChat: false },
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

describe('approvals.inChat off on a chat on sessions', () => {
  it('pins the switch off', () => {
    expect(CAPABILITIES.approvals.inChat).toBe(false);
  });

  it('a reply’s approval request draws no card; its words show', async () => {
    const env = await openChatWithReply([{ type: 'approval_request', approval: approvalSample('appr-cmd-1') }]);
    const getApproval = vi.spyOn(env.services.api, 'getApproval');
    expect(await screen.findByText('Here it is.', {}, { timeout: 8000 })).toBeTruthy();
    expect(screen.queryByText('Run the database migration')).toBeNull();
    expect(screen.queryByRole('button', { name: /^Approve/ })).toBeNull();
    expect(getApproval).not.toHaveBeenCalled();
  });
});
