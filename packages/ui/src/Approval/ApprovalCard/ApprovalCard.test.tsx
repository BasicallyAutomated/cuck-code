import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { APPROVAL_SAMPLE_NOW, approvalSample } from '../../../../../src/mocks/approvals.mock.ts';
import type { ApprovalRequest } from '../../../../../src/api/contract/index.ts';
import type { ApprovalDecisionHandler } from '../../types.ts';
import { approvalButtons, toRespondToApproval, useApproval } from '../useApproval.ts';
import { APPROVAL_REGISTRY } from '../registry.ts';
import { APPROVAL_PRESETS, defineApprovalPreset, pickApprovalPreset } from '../presets.ts';
import { formatRemaining } from './format.ts';
import { ApprovalCard } from './parts.ts';

afterEach(cleanup);

const now = () => APPROVAL_SAMPLE_NOW;

/** A team's own layout: the parts in another order, without the preview. */
function Compact({
  request,
  onDecision,
}: {
  readonly request: ApprovalRequest;
  readonly onDecision: ApprovalDecisionHandler;
}) {
  const approval = useApproval({ request, preset: 'confirm', onDecision, now });
  return (
    <ApprovalCard.Frame approval={approval} compact>
      <ApprovalCard.Header approval={approval} hideRequester />
      <ApprovalCard.Actions approval={approval} />
      <ApprovalCard.Comment approval={approval} />
      <ApprovalCard.Status request={request} />
    </ApprovalCard.Frame>
  );
}

describe('ApprovalCard parts', () => {
  it('compose into a card of one’s own over useApproval', async () => {
    const user = userEvent.setup();
    const onDecision = vi.fn();
    const request = approvalSample('appr-cal-1');
    render(<Compact request={request} onDecision={onDecision} />);
    const card = screen.getByRole('group', {
      name: t('ui.approval.cardName', { kind: t('ui.approval.kind.confirm'), title: request.title }),
    });
    expect(within(card).queryByRole('group', { name: t('ui.approval.preview.label') })).toBeNull();
    expect(within(card).queryByText(new RegExp(request.requester.name))).toBeNull();
    await user.click(within(card).getByRole('button', { name: t('ui.approval.action.approve') }));
    expect(onDecision).toHaveBeenCalledOnce();
  });

  it('turn a decision into the respondToApproval body', () => {
    const body = toRespondToApproval({
      approvalId: 'a',
      actionId: 'approve',
      effect: 'approve',
      argsHash: 'h',
      scope: 'once',
      comment: 'ok',
    });
    expect(body).toEqual({ actionId: 'approve', argsHash: 'h', scope: 'once', comment: 'ok' });
  });

  it('offer "always" scopes as buttons only where the preset allows them', () => {
    const request = approvalSample('appr-cmd-1');
    const withScopes = approvalButtons(APPROVAL_REGISTRY, request, APPROVAL_PRESETS.confirm);
    expect(withScopes.map((button) => button.scope)).toContain('session');
    const without = approvalButtons(APPROVAL_REGISTRY, request, defineApprovalPreset('confirm', { scopes: 'never' }));
    expect(without.map((button) => button.scope)).not.toContain('session');
  });

  it('pick a preset from the request', () => {
    expect(pickApprovalPreset(approvalSample('appr-pay-1'))).toBe('payment');
    expect(pickApprovalPreset(approvalSample('appr-file-1'))).toBe('destructive');
    expect(pickApprovalPreset(approvalSample('appr-form-1'))).toBe('review-edit');
    expect(pickApprovalPreset(approvalSample('appr-http-1'))).toBe('confirm');
  });

  it('format the countdown', () => {
    expect(formatRemaining(65_000)).toBe(t('ui.approval.timer.minutes', { minutes: 1, seconds: '05' }));
    expect(formatRemaining(3_900_000)).toBe(t('ui.approval.timer.hours', { hours: 1, minutes: '05' }));
  });
});
