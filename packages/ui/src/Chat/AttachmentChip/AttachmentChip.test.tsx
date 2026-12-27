import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { fileDetails, fileKind, formatBytes, formatPercent } from '../format.ts';
import { AttachmentChip } from './AttachmentChip.tsx';

afterEach(cleanup);

const pdf = { name: 'Report.pdf', mimeType: 'application/pdf', sizeBytes: 2_400_000 };

describe('file formatting', () => {
  it('formats sizes with Intl units and kinds from the MIME type', () => {
    expect(formatBytes(512)).toMatch(/512/);
    expect(formatBytes(2_400_000)).toMatch(/2\.4\s?MB/);
    expect(fileKind('image/png')).toBe('image');
    expect(fileKind('application/zip')).toBe('archive');
    expect(fileKind('application/json')).toBe('code');
    expect(fileKind('text/markdown')).toBe('text');
    expect(fileKind('application/octet-stream')).toBe('file');
    expect(fileDetails('application/pdf', 2_400_000)).toBe(
      `${t('ui.attachment.kinds.pdf')}${t('ui.attachment.separator')}${formatBytes(2_400_000)}`,
    );
  });
});

describe('AttachmentChip', () => {
  it('shows the name, kind and size, and removes by a named button', async () => {
    const user = userEvent.setup();
    const onRemove = vi.fn();
    render(<AttachmentChip file={pdf} onRemove={onRemove} />);
    expect(screen.getByText('Report.pdf')).toBeInTheDocument();
    expect(screen.getByText(fileDetails(pdf.mimeType, pdf.sizeBytes))).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: t('ui.attachment.remove', { name: 'Report.pdf' }) }));
    expect(onRemove).toHaveBeenCalledOnce();
  });

  it('shows upload progress as a named progressbar and a percentage', () => {
    render(<AttachmentChip file={pdf} progress={0.45} />);
    const bar = screen.getByRole('progressbar', { name: t('ui.attachment.progress', { name: 'Report.pdf' }) });
    expect(bar).toHaveAttribute('aria-valuenow', '45');
    expect(screen.getByText(t('ui.attachment.uploading', { percent: formatPercent(0.45) }))).toBeInTheDocument();
  });

  it('shows why an upload failed, with Retry', async () => {
    const user = userEvent.setup();
    const onRetry = vi.fn();
    const error = t('ui.attachment.failed');
    render(<AttachmentChip file={pdf} progress={0.3} error={error} onRetry={onRetry} />);
    expect(screen.getByText(error)).toBeInTheDocument();
    expect(screen.queryByRole('progressbar')).toBeNull();
    await user.click(screen.getByRole('button', { name: t('ui.attachment.retry') }));
    expect(onRetry).toHaveBeenCalledOnce();
  });
});
