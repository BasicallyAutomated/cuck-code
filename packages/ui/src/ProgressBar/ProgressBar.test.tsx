import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { ProgressBar } from './ProgressBar.tsx';

afterEach(cleanup);

describe('ProgressBar', () => {
  it('is a progressbar named by its label, with the value and its text', () => {
    render(<ProgressBar label={t('gallery.progressBar.upload')} value={40} />);
    const bar = screen.getByRole('progressbar', { name: t('gallery.progressBar.upload') });
    expect(bar).toHaveAttribute('aria-valuenow', '40');
    expect(bar).toHaveAttribute('aria-valuemax', '100');
    expect(bar).toHaveAttribute('aria-valuetext', '40%');
    expect(screen.getByText('40%')).toHaveAttribute('aria-hidden', 'true');
  });

  it('shows and reads a custom value text against a custom max', () => {
    render(
      <ProgressBar
        label={t('gallery.progressBar.import')}
        value={3}
        max={12}
        valueText={t('gallery.progressBar.files')}
      />,
    );
    const bar = screen.getByRole('progressbar', { name: t('gallery.progressBar.import') });
    expect(bar).toHaveAttribute('aria-valuenow', '3');
    expect(bar).toHaveAttribute('aria-valuemax', '12');
    expect(bar).toHaveAttribute('aria-valuetext', t('gallery.progressBar.files'));
  });

  it('is indeterminate for null: no value, catalog value text, no number on screen', () => {
    render(<ProgressBar label={t('gallery.progressBar.export')} value={null} />);
    const bar = screen.getByRole('progressbar', { name: t('gallery.progressBar.export') });
    expect(bar).not.toHaveAttribute('aria-valuenow');
    expect(bar).toHaveAttribute('aria-valuetext', t('ui.progressBar.indeterminate'));
    expect(bar).toHaveAttribute('data-indeterminate');
    expect(bar).not.toHaveTextContent('%');
  });

  it('keeps its name with a visually hidden label', () => {
    render(<ProgressBar label={t('gallery.progressBar.small')} value={75} hideLabel />);
    expect(screen.getByRole('progressbar', { name: t('gallery.progressBar.small') })).toBeInTheDocument();
  });
});
