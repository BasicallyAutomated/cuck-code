import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { APPROVAL_SAMPLE_NOW, approvalSample } from '../../../../../src/mocks/approvals.mock.ts';
import { ApprovalQueueRow } from './ApprovalQueueRow.tsx';

afterEach(cleanup);
// jsdom has no layout: the active row scrolls itself into view.
Element.prototype.scrollIntoView = vi.fn();

const now = () => APPROVAL_SAMPLE_NOW;

describe('ApprovalQueueRow', () => {
  it('opens from its title, selects from its box, and marks the keyboard cursor', async () => {
    const user = userEvent.setup();
    const onOpen = vi.fn();
    const onSelectedChange = vi.fn();
    const request = approvalSample('appr-pay-1');
    const { container } = render(
      <ul>
        <ApprovalQueueRow request={request} onOpen={onOpen} onSelectedChange={onSelectedChange} active now={now} />
      </ul>,
    );
    expect(container.querySelector('[data-ui="approval-queue-row"]')).toHaveAttribute('aria-current', 'true');
    expect(screen.getByText(t('ui.approval.risk.critical'))).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: request.title }));
    expect(onOpen).toHaveBeenCalledOnce();
    await user.click(screen.getByRole('checkbox', { name: t('ui.approval.queue.select', { title: request.title }) }));
    expect(onSelectedChange).toHaveBeenCalledWith(true);
  });

  it('shows the status word of a decided request, and no box without selection', () => {
    render(
      <ul>
        <ApprovalQueueRow request={approvalSample('appr-hist-2')} onOpen={vi.fn()} now={now} />
      </ul>,
    );
    expect(screen.getByText(t('ui.approval.status.rejected'))).toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).toBeNull();
  });
});
