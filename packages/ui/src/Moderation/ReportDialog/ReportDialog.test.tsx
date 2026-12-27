import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import type { ReportDialogProps } from '../../types.ts';
import * as store from '../../Announcer/store.ts';
import { ReportDialog } from './ReportDialog.tsx';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const REASONS = () => [
  { id: 'spam', label: t('gallery.moderation.samples.spam') },
  { id: 'other', label: t('gallery.moderation.samples.other') },
];

function dialog(props: Partial<ReportDialogProps> = {}) {
  const submit = vi.fn();
  const view = render(
    <ReportDialog
      open
      onOpenChange={vi.fn()}
      title={t('gallery.moderation.reportDialog.title')}
      reasons={REASONS()}
      detailsRequiredFor={['other']}
      detailsMax={20}
      blockLabel={t('gallery.moderation.reportDialog.block')}
      onSubmit={submit}
      {...props}
    />,
  );
  return { submit, ...view };
}

const report = () => screen.getByRole('button', { name: t('ui.moderation.submit') });

describe('ReportDialog', () => {
  it('asks for a reason first, then hands back the reason, the trimmed details and "also block"', async () => {
    const user = userEvent.setup();
    const { submit } = dialog();
    await user.click(report());
    expect(submit).not.toHaveBeenCalled();
    expect(screen.getAllByText(t('ui.moderation.reasonRequired')).length).toBeGreaterThan(0);
    await user.click(screen.getByRole('radio', { name: t('gallery.moderation.samples.spam') }));
    await user.type(screen.getByRole('textbox', { name: t('ui.moderation.detailsLabel') }), '  Ads ');
    await user.click(screen.getByRole('checkbox', { name: t('gallery.moderation.reportDialog.block') }));
    await user.click(report());
    expect(submit).toHaveBeenCalledWith({ reason: 'spam', details: 'Ads', alsoBlock: true });
  });

  it('requires details for the reasons that need them, and keeps them under the limit', async () => {
    const user = userEvent.setup();
    const { submit } = dialog();
    await user.click(screen.getByRole('radio', { name: t('gallery.moderation.samples.other') }));
    await user.click(report());
    expect(screen.getAllByText(t('ui.moderation.detailsRequired')).length).toBeGreaterThan(0);
    await user.type(screen.getByRole('textbox', { name: t('ui.moderation.detailsLabel') }), 'x'.repeat(25));
    await user.click(report());
    expect(screen.getAllByText(t('ui.moderation.detailsTooLong', { max: '20' })).length).toBeGreaterThan(0);
    expect(submit).not.toHaveBeenCalled();
  });

  it('no block label, no checkbox; a failed submit says why', () => {
    render(
      <ReportDialog
        open
        onOpenChange={vi.fn()}
        title={t('gallery.moderation.reportDialog.title')}
        reasons={REASONS()}
        onSubmit={vi.fn()}
        error={t('errors.code.unavailable')}
      />,
    );
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.getByRole('alert')).toHaveTextContent(t('errors.code.unavailable'));
  });

  it('the receipt replaces the form: announced, focus on Done, which closes', async () => {
    const announce = vi.spyOn(store, 'announce');
    const close = vi.fn();
    const receipt = {
      title: t('gallery.moderation.reportDialog.receiptTitle'),
      steps: [t('gallery.moderation.reportDialog.receiptSteps.review')],
    };
    const { rerender } = dialog({ onOpenChange: close });
    // The receipt arrives after the submit, while the dialog is open.
    rerender(
      <ReportDialog
        open
        onOpenChange={close}
        title={t('gallery.moderation.reportDialog.title')}
        reasons={REASONS()}
        onSubmit={vi.fn()}
        receipt={receipt}
      />,
    );
    expect(screen.queryByRole('radio')).toBeNull();
    expect(screen.getByText(t('gallery.moderation.reportDialog.receiptSteps.review'))).toBeInTheDocument();
    expect(announce).toHaveBeenCalledWith(t('gallery.moderation.reportDialog.receiptTitle'));
    const done = screen.getByRole('button', { name: t('ui.moderation.done') });
    await waitFor(() => {
      expect(done).toHaveFocus();
    });
    await userEvent.click(done);
    expect(close).toHaveBeenCalledWith(false);
  });
});
