import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { ApprovalBatchBar } from './ApprovalBatchBar.tsx';

afterEach(cleanup);

describe('ApprovalBatchBar', () => {
  it('approves only the low-risk ones and says the others are left out', async () => {
    const user = userEvent.setup();
    const onApprove = vi.fn();
    render(<ApprovalBatchBar selected={3} approvable={2} onApprove={onApprove} onReject={vi.fn()} onClear={vi.fn()} />);
    expect(screen.getByText(t('ui.approval.batch.selected.other', { count: 3 }))).toBeInTheDocument();
    expect(screen.getByText(t('ui.approval.batch.someLeftOut'))).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: t('ui.approval.batch.approve.other', { count: 2 }) }));
    expect(onApprove).toHaveBeenCalledOnce();
  });

  it('cannot approve when none is low risk, has no Approve without the handler, and hides with nothing selected', () => {
    const { rerender, container } = render(
      <ApprovalBatchBar selected={1} approvable={0} onApprove={vi.fn()} onReject={vi.fn()} onClear={vi.fn()} />,
    );
    expect(screen.getByRole('button', { name: t('ui.approval.batch.approve.other', { count: 0 }) })).toBeDisabled();
    expect(screen.getByText(t('ui.approval.batch.noneApprovable'))).toBeInTheDocument();
    rerender(<ApprovalBatchBar selected={1} approvable={1} onReject={vi.fn()} onClear={vi.fn()} />);
    expect(screen.queryByRole('button', { name: /low-risk/ })).toBeNull();
    rerender(<ApprovalBatchBar selected={0} approvable={0} onReject={vi.fn()} onClear={vi.fn()} />);
    expect(container).toBeEmptyDOMElement();
  });
});
