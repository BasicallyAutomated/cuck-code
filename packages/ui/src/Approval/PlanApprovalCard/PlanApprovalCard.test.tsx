import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { APPROVAL_SAMPLE_NOW, approvalSample } from '../../../../../src/mocks/approvals.mock.ts';
import { PlanApprovalCard } from './PlanApprovalCard.tsx';

afterEach(cleanup);

const now = () => APPROVAL_SAMPLE_NOW;
const START = 'Start research';

describe('PlanApprovalCard', () => {
  it('starts with the plan as edited: a step changed, one moved, one added, a question answered', async () => {
    const user = userEvent.setup();
    const onDecision = vi.fn();
    render(<PlanApprovalCard request={approvalSample('appr-plan-1')} onDecision={onDecision} now={now} />);
    const first = screen.getByRole('textbox', { name: t('ui.approval.plan.step', { n: 1 }) });
    await user.clear(first);
    await user.type(first, 'List the EU regions of the three largest providers');
    await user.click(screen.getByRole('button', { name: t('ui.approval.plan.moveDown', { n: 1 }) }));
    await user.click(screen.getByRole('button', { name: t('ui.approval.plan.addStep') }));
    await user.type(screen.getByRole('textbox', { name: /workload size/ }), 'medium');
    await user.click(screen.getByRole('button', { name: START }));
    const draft = onDecision.mock.calls[0]?.[0] as { editedArgs: { steps: string[]; answers: string[] } };
    expect(draft.editedArgs.steps[1]).toBe('List the EU regions of the three largest providers');
    expect(draft.editedArgs.steps).toHaveLength(5);
    expect(draft.editedArgs.steps[4]).toBe(t('ui.approval.plan.newStep'));
    expect(draft.editedArgs.answers).toEqual(['medium']);
  });

  it('refuses a plan with a blank step', async () => {
    const user = userEvent.setup();
    const onDecision = vi.fn();
    render(<PlanApprovalCard request={approvalSample('appr-plan-1')} onDecision={onDecision} now={now} />);
    await user.clear(screen.getByRole('textbox', { name: t('ui.approval.plan.step', { n: 2 }) }));
    await user.click(screen.getByRole('button', { name: START }));
    expect(onDecision).not.toHaveBeenCalled();
    expect(screen.getByText(t('ui.approval.plan.empty'))).toBeInTheDocument();
  });

  it('shows the plan read-only without a handler', () => {
    render(<PlanApprovalCard request={approvalSample('appr-plan-1')} now={now} />);
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.getByText('Write a summary with a table and citations')).toBeInTheDocument();
  });
});
