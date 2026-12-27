import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { SharePreview } from './SharePreview.tsx';

afterEach(cleanup);

describe('SharePreview', () => {
  it('title, text and the link as text (never a link to follow)', () => {
    render(<SharePreview title="Timetable" text="Leaves at 8:05" url="https://example.com/t" />);
    expect(screen.getByRole('region', { name: t('ui.reach.share.preview') })).toBeInTheDocument();
    expect(screen.getByText('Timetable')).toBeInTheDocument();
    expect(screen.getByText('Leaves at 8:05')).toBeInTheDocument();
    expect(screen.getByText('https://example.com/t')).toBeInTheDocument();
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('files as a named list, and how many were left out', () => {
    render(
      <SharePreview files={[{ id: 'a', name: 'pier.jpg', mimeType: 'image/jpeg', sizeBytes: 1000 }]} skipped={2} />,
    );
    expect(screen.getByRole('list', { name: t('ui.reach.share.files.one', { count: '1' }) })).toHaveTextContent(
      'pier.jpg',
    );
    expect(screen.getByText(t('ui.reach.share.skipped.other', { count: '2' }))).toBeInTheDocument();
  });
});
