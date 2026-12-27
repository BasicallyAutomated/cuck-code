import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import type { DataExportItem } from '../../types.ts';
import { ExportRequestRow } from './ExportRequestRow.tsx';

afterEach(cleanup);

const READY: DataExportItem = {
  id: 'e1',
  status: 'ready',
  requestedAt: '2026-10-15T09:00:00Z',
  expiresAt: '2026-10-22T09:00:00Z',
  sizeBytes: 48_200_000,
};

describe('ExportRequestRow', () => {
  it('ready: its status in words and Download, described by the row title', async () => {
    const user = userEvent.setup();
    const onDownload = vi.fn();
    render(
      <ul>
        <ExportRequestRow item={READY} onDownload={onDownload} />
      </ul>,
    );
    expect(screen.getByText(t('ui.exportRequest.status.ready'))).toBeInTheDocument();
    const download = screen.getByRole('button', { name: t('ui.exportRequest.download') });
    expect(download).toHaveAccessibleDescription(/2026/);
    await user.click(download);
    expect(onDownload).toHaveBeenCalledWith('e1');
  });

  it('preparing, expired and failed: no Download', () => {
    render(
      <ul>
        <ExportRequestRow
          item={{ ...READY, id: 'p', status: 'preparing', expiresAt: null, sizeBytes: null }}
          onDownload={vi.fn()}
        />
        <ExportRequestRow item={{ ...READY, id: 'x', status: 'expired' }} onDownload={vi.fn()} />
        <ExportRequestRow item={{ ...READY, id: 'f', status: 'failed' }} onDownload={vi.fn()} />
      </ul>,
    );
    expect(screen.queryByRole('button', { name: t('ui.exportRequest.download') })).toBeNull();
    expect(screen.getAllByText(t('ui.exportRequest.status.preparing')).length).toBeGreaterThan(0);
    expect(screen.getAllByText(t('ui.exportRequest.status.expired')).length).toBeGreaterThan(0);
    expect(screen.getAllByText(t('ui.exportRequest.status.failed')).length).toBeGreaterThan(0);
  });
});
