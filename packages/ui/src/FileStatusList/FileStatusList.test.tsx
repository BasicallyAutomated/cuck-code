import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { FileStatusList } from './FileStatusList.tsx';

afterEach(cleanup);

describe('FileStatusList', () => {
  it('shows each file’s kind, size, status and progress, with a menu named after it', () => {
    render(
      <FileStatusList
        label={t('gallery.agents.sample.files')}
        items={[
          {
            id: 'a',
            name: 'pricing.pdf',
            mimeType: 'application/pdf',
            sizeBytes: 2_480_000,
            detail: t('gallery.agents.sample.passages'),
            actions: [{ id: 'remove', label: t('gallery.agents.sample.remove'), onSelect: vi.fn() }],
          },
          {
            id: 'b',
            name: 'notes.md',
            mimeType: 'text/markdown',
            sizeBytes: 1_200,
            status: { tone: 'accent', label: t('gallery.agents.sample.indexing'), progress: 0.4 },
          },
        ]}
      />,
    );
    expect(screen.getByRole('list', { name: t('gallery.agents.sample.files') }).children).toHaveLength(2);
    expect(screen.getByText(t('ui.attachment.kinds.pdf'))).toBeInTheDocument();
    expect(screen.getByText(t('gallery.agents.sample.passages'))).toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: t('gallery.agents.sample.indexing') })).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: t('ui.fileStatusList.actions', { name: 'pricing.pdf' }) }),
    ).toBeInTheDocument();
  });

  it('shows the empty line', () => {
    render(
      <FileStatusList label={t('gallery.agents.sample.files')} items={[]} empty={t('gallery.agents.sample.empty')} />,
    );
    expect(screen.getByText(t('gallery.agents.sample.empty'))).toBeInTheDocument();
  });
});
