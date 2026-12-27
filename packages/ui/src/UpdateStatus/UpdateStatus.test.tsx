import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { UpdateStatus } from './UpdateStatus.tsx';

afterEach(cleanup);

describe('UpdateStatus', () => {
  it('says where the update stands in a live region, and offers a check', async () => {
    const onCheck = vi.fn();
    render(
      <UpdateStatus state={{ kind: 'upToDate', currentVersion: '2.4.0' }} onCheck={onCheck} onRestart={vi.fn()} />,
    );
    expect(screen.getByRole('status')).toHaveTextContent(t('ui.updateStatus.upToDate', { version: '2.4.0' }));
    await userEvent.click(screen.getByRole('button', { name: t('ui.updateStatus.check') }));
    expect(onCheck).toHaveBeenCalledOnce();
  });

  it('offers no check without onCheck', () => {
    render(<UpdateStatus state={{ kind: 'failed' }} onRestart={vi.fn()} />);
    expect(screen.getByRole('status')).toHaveTextContent(t('ui.updateStatus.failed'));
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('shows download progress (indeterminate while the size is unknown)', () => {
    const { rerender } = render(
      <UpdateStatus
        state={{ kind: 'downloading', version: '2.5.0', loadedBytes: 25, totalBytes: 100 }}
        onCheck={vi.fn()}
        onRestart={vi.fn()}
      />,
    );
    expect(screen.getByRole('progressbar', { name: t('ui.updateStatus.progress') })).toHaveAttribute(
      'aria-valuenow',
      '25',
    );
    expect(screen.queryByRole('button')).toBeNull();
    rerender(
      <UpdateStatus
        state={{ kind: 'downloading', version: '2.5.0', loadedBytes: 25, totalBytes: null }}
        onRestart={vi.fn()}
      />,
    );
    expect(screen.getByRole('progressbar')).not.toHaveAttribute('aria-valuenow');
  });

  it('offers the restart once the update is ready', async () => {
    const onRestart = vi.fn();
    render(<UpdateStatus state={{ kind: 'ready', version: '2.5.0' }} onCheck={vi.fn()} onRestart={onRestart} />);
    expect(screen.getByRole('status')).toHaveTextContent(t('ui.updateStatus.ready', { version: '2.5.0' }));
    await userEvent.click(screen.getByRole('button', { name: t('ui.updateStatus.restart') }));
    expect(onRestart).toHaveBeenCalledOnce();
  });

  it('has nothing to offer where updates are not set up', () => {
    render(<UpdateStatus state={{ kind: 'unavailable' }} onCheck={vi.fn()} onRestart={vi.fn()} />);
    expect(screen.getByRole('status')).toHaveTextContent(t('ui.updateStatus.unavailable'));
    expect(screen.queryByRole('button')).toBeNull();
  });
});
