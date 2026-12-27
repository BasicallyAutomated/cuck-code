import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { ExportRequestList } from './ExportRequestList.tsx';

afterEach(cleanup);

describe('ExportRequestList', () => {
  it('a named list of rows', () => {
    render(
      <ExportRequestList
        label={t('gallery.privacy.exportRequestList.label')}
        items={[
          { id: 'a', status: 'ready', requestedAt: '2026-10-15T09:00:00Z', expiresAt: null, sizeBytes: 10 },
          { id: 'b', status: 'expired', requestedAt: '2026-09-15T09:00:00Z', expiresAt: null, sizeBytes: 10 },
        ]}
        onDownload={vi.fn()}
        empty={t('gallery.privacy.exportRequestList.empty')}
      />,
    );
    const list = screen.getByRole('list', { name: t('gallery.privacy.exportRequestList.label') });
    expect(list.querySelectorAll(':scope > li')).toHaveLength(2);
  });

  it('empty: the empty line instead', () => {
    render(
      <ExportRequestList
        label={t('gallery.privacy.exportRequestList.label')}
        items={[]}
        onDownload={vi.fn()}
        empty={t('gallery.privacy.exportRequestList.empty')}
      />,
    );
    expect(screen.queryByRole('list')).toBeNull();
    expect(screen.getByText(t('gallery.privacy.exportRequestList.empty'))).toBeInTheDocument();
  });
});
