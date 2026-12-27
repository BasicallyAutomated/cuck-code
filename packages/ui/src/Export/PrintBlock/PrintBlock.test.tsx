import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { PrintBlock } from './PrintBlock.tsx';

afterEach(cleanup);

describe('PrintBlock', () => {
  it('labels its content and keeps code preformatted', () => {
    const { container } = render(
      <PrintBlock
        label={t('exporting.file.toolResult')}
        meta={t('exporting.file.toolFailed')}
        variant="code"
        tone="danger"
      >
        {t('gallery.export.sample.toolInput')}
      </PrintBlock>,
    );
    expect(screen.getByText(t('exporting.file.toolResult'))).toBeInTheDocument();
    expect(screen.getByText(t('exporting.file.toolFailed'))).toBeInTheDocument();
    expect(container.querySelector('pre')).toHaveTextContent('limit: 5');
  });

  it('lists its items, numbered when ordered', () => {
    render(
      <PrintBlock
        label={t('exporting.file.sources')}
        ordered
        items={[
          { id: 'a', content: t('gallery.export.sample.fileA') },
          { id: 'b', content: t('gallery.export.sample.fileB') },
        ]}
      />,
    );
    const list = screen.getByRole('list');
    expect(list.tagName).toBe('OL');
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
  });
});
