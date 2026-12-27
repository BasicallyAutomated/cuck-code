/**
 * Approval cards on a chat on sessions (`approvals.inChat`): a reply's `approval_request` part draws the app's one
 * approval card (src/app/approvals/ApprovalRequestView.tsx) where it came in the reply, and deciding it there answers
 * the request (`respondToApproval`). Over the real one-chat surface in the Chat tab's SessionThread.
 *
 * Negative control: after one chat step 17 the Chat tab's chats drew no approval card (the part was passed over).
 */
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { CAPABILITIES } from '../../../../config/capabilities.ts';
import { createChatTestEnv, disposeChatTestEnvs, stubJsdomScrollerHeight } from '../../chat/harness.tsx';
import { openChatWithReply } from './one-chat-reply.tsx';

vi.mock('../../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../../setup/capabilities.ts')).withSwitches(importOriginal, {
    code: { enabled: true },
    approvals: { inChat: true },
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

describe('approval cards on a chat on sessions', () => {
  it('pins the switch on', () => {
    expect(CAPABILITIES.approvals.inChat).toBe(true);
  });

  it('a reply’s approval request shows its card, and Approve answers it', async () => {
    const env = createChatTestEnv();
    // The live record (the mock store’s, still pending), as the reply carries it.
    const request = await env.services.api.getApproval('appr-diff-1');
    await openChatWithReply([{ type: 'approval_request', approval: request }], {}, env);
    const respond = vi.spyOn(env.services.api, 'respondToApproval');
    expect(await screen.findByText(request.title, {}, { timeout: 8000 })).toBeTruthy();
    fireEvent.click(await screen.findByRole('button', { name: /^Approve/ }));
    await waitFor(() => {
      expect(respond).toHaveBeenCalledWith(request.id, expect.objectContaining({ actionId: 'approve' }));
    });
  });
});
