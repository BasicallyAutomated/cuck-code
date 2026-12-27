import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { RowList } from './RowList.tsx';

afterEach(cleanup);

describe('RowList', () => {
  it('is a named list', () => {
    render(
      <RowList label={t('gallery.agents.sample.rows')}>
        <li>a</li>
        <li>b</li>
      </RowList>,
    );
    expect(screen.getByRole('list', { name: t('gallery.agents.sample.rows') })).toBeInTheDocument();
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
  });

  it('shows the empty line instead of the list while empty', () => {
    render(<RowList label={t('gallery.agents.sample.rows')} isEmpty empty={t('gallery.agents.sample.empty')} />);
    expect(screen.queryByRole('list')).toBeNull();
    expect(screen.getByText(t('gallery.agents.sample.empty'))).toBeInTheDocument();
  });
});
