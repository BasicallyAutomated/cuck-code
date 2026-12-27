import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { PrintHeader } from './PrintHeader.tsx';

afterEach(cleanup);

describe('PrintHeader', () => {
  it('shows the title as the h1 with its eyebrow and facts', () => {
    render(
      <PrintHeader
        eyebrow={t('exporting.print.eyebrow.conversation')}
        title="Trip plan"
        meta={[t('gallery.export.sample.exported'), t('gallery.export.sample.count')]}
      />,
    );
    expect(screen.getByRole('heading', { level: 1, name: 'Trip plan' })).toBeInTheDocument();
    expect(screen.getByText(t('exporting.print.eyebrow.conversation'))).toBeInTheDocument();
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
  });

  it('leaves the facts out when there are none, and takes a lower heading level', () => {
    render(<PrintHeader title="Trip plan" headingLevel={2} />);
    expect(screen.queryByRole('list')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'Trip plan' })).toBeInTheDocument();
  });
});
