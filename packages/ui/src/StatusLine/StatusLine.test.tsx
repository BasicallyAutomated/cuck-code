import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { StatusLine } from './StatusLine.tsx';

afterEach(cleanup);

describe('StatusLine', () => {
  it('shows the word and its detail, without a bar when there is no progress', () => {
    render(
      <StatusLine
        status={{ tone: 'danger', label: t('gallery.agents.sample.failed') }}
        detail={t('gallery.agents.sample.detail')}
      />,
    );
    expect(screen.getByText(t('gallery.agents.sample.failed'))).toBeInTheDocument();
    expect(screen.getByText(t('gallery.agents.sample.detail'))).toBeInTheDocument();
    expect(screen.queryByRole('progressbar')).toBeNull();
  });

  it('adds a progress bar named by the status', () => {
    render(<StatusLine status={{ tone: 'accent', label: t('gallery.agents.sample.indexing'), progress: 0.4 }} />);
    const bar = screen.getByRole('progressbar', { name: t('gallery.agents.sample.indexing') });
    expect(bar).toHaveAttribute('aria-valuenow', '40');
  });

  it('draws an indeterminate bar for null progress', () => {
    render(<StatusLine status={{ tone: 'neutral', label: t('gallery.agents.sample.queued'), progress: null }} />);
    expect(screen.getByRole('progressbar')).not.toHaveAttribute('aria-valuenow');
  });
});
