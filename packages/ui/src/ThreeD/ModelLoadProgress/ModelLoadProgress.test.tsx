import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { ModelLoadProgress } from './ModelLoadProgress.tsx';

afterEach(cleanup);

describe('ModelLoadProgress', () => {
  it('shows the bytes while they are known', () => {
    render(<ModelLoadProgress stage="download" loaded={1_000_000} total={4_000_000} />);
    const bar = screen.getByRole('progressbar', { name: t('ui.threeD.progress.download') });
    expect(bar).toHaveAttribute('aria-valuenow', '1000000');
    expect(bar).toHaveAttribute('aria-valuetext', t('ui.threeD.progress.bytes', { loaded: '1 MB', total: '4 MB' }));
  });

  it('is indeterminate without a size, and names the prepare stage', () => {
    const { rerender } = render(<ModelLoadProgress stage="download" />);
    expect(screen.getByRole('progressbar', { name: t('ui.threeD.progress.download') })).not.toHaveAttribute(
      'aria-valuenow',
    );
    rerender(<ModelLoadProgress stage="prepare" loaded={5} total={10} />);
    expect(screen.getByRole('progressbar', { name: t('ui.threeD.progress.prepare') })).not.toHaveAttribute(
      'aria-valuenow',
    );
  });
});
