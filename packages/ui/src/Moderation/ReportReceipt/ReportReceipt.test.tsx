import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { ReportReceipt } from './ReportReceipt.tsx';

afterEach(cleanup);

describe('ReportReceipt', () => {
  it('the title, what happens next in order, and the actions', () => {
    render(
      <ReportReceipt
        title={t('gallery.moderation.reportDialog.receiptTitle')}
        description={t('gallery.moderation.reportDialog.receiptDescription')}
        steps={[
          t('gallery.moderation.reportDialog.receiptSteps.review'),
          t('gallery.moderation.reportDialog.receiptSteps.notify'),
        ]}
        actions={[{ id: 'reports', label: t('gallery.moderation.reportDialog.yourReports'), onSelect: vi.fn() }]}
      />,
    );
    expect(screen.getByText(t('gallery.moderation.reportDialog.receiptTitle'))).toBeInTheDocument();
    const steps = screen.getAllByRole('listitem');
    expect(steps.map((step) => step.textContent)).toEqual([
      t('gallery.moderation.reportDialog.receiptSteps.review'),
      t('gallery.moderation.reportDialog.receiptSteps.notify'),
    ]);
    expect(screen.getByRole('button', { name: t('gallery.moderation.reportDialog.yourReports') })).toBeInTheDocument();
  });
});
