/**
 * The approvals center, end to end against the MockBackend: the untrusted-model dry run (the inbox agent's three
 * drafted replies) approved as drafted, approved with an edit and rejected with a comment, with the keys and the
 * buttons; the agent then sees each outcome in its conversation. Also J / K walking the list.
 */
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { approvalPath } from '../../../../src/features/approvals/params.ts';
import { APPROVALS_DRY_RUN } from '../../../../src/mocks/approvals.mock.ts';
import { renderCenter } from './harness.tsx';

// jsdom has no layout: the queue row scrolls the open request into view.
Element.prototype.scrollIntoView = vi.fn();

const detail = () => screen.findByRole('region', { name: t('approvals.detail.label') });
const approveButton = (region: HTMLElement) =>
  within(region).findByRole('button', { name: t('ui.approval.action.approve') });

describe('the approvals center', () => {
  it('plays the dry run: approve one, edit one, reject one with a comment; the agent hears back', async () => {
    const user = userEvent.setup();
    const { api, router } = renderCenter(approvalPath('appr-dry-1'));

    // 1. A approves the open draft as drafted.
    await approveButton(await detail());
    await user.keyboard('a');
    await waitFor(async () => {
      expect((await api.getApproval('appr-dry-1')).status).toBe('approved');
    });

    // 2. Edit the second draft's message, then approve it.
    await act(() => router.navigate(approvalPath('appr-dry-2')));
    let region = await detail();
    await waitFor(() => {
      expect(within(region).getByRole('textbox', { name: /Message/ })).toHaveValue(APPROVALS_DRY_RUN.drafts[1].body);
    });
    const message = within(region).getByRole('textbox', { name: /Message/ });
    await user.clear(message);
    await user.type(message, 'Hi Sam, thanks: paid by Friday.');
    await user.click(await approveButton(region));
    await waitFor(async () => {
      const decided = await api.getApproval('appr-dry-2');
      expect(decided.status).toBe('approved');
      expect(decided.decision?.editedArgs?.['body']).toBe('Hi Sam, thanks: paid by Friday.');
    });

    // 3. C goes to the comment box; R rejects the third draft with that comment.
    await act(() => router.navigate(approvalPath('appr-dry-3')));
    region = await detail();
    await approveButton(region);
    await user.keyboard('c');
    const box = await waitFor(() => {
      const focused = document.activeElement;
      expect(focused?.tagName).toBe('TEXTAREA');
      return focused as HTMLTextAreaElement;
    });
    await user.type(box, 'Too eager: say I will check my calendar.');
    act(() => {
      box.blur();
    });
    await user.keyboard('r');
    await waitFor(async () => {
      const decided = await api.getApproval('appr-dry-3');
      expect(decided.status).toBe('rejected');
      expect(decided.decision?.comment).toBe('Too eager: say I will check my calendar.');
    });

    // The agent's answer: what it learned from each decision.
    await waitFor(async () => {
      const page = await api.listMessages(APPROVALS_DRY_RUN.conversationId, { limit: 50 });
      const outcome = page.data.find((entry) => entry.content.startsWith(APPROVALS_DRY_RUN.outcomeIntro));
      expect(outcome?.content).toContain('Too eager: say I will check my calendar.');
    });
  });

  it('walks the list with J and K', async () => {
    const user = userEvent.setup();
    const { router } = renderCenter();
    await screen.findByRole('list', { name: t('approvals.list.label') });
    await user.keyboard('j');
    await waitFor(() => {
      expect(router.state.location.pathname).not.toBe('/approvals');
    });
    const first = router.state.location.pathname;
    await user.keyboard('j');
    await waitFor(() => {
      expect(router.state.location.pathname).not.toBe(first);
    });
    await user.keyboard('k');
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(first);
    });
  });
});
