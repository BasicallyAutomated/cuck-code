import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { RowList } from '../RowList/RowList.tsx';
import { ListRow } from './ListRow.tsx';

afterEach(cleanup);

describe('ListRow', () => {
  it('renders a list item with its slots, text, facts and status', () => {
    render(
      <RowList label={t('gallery.agents.sample.rows')}>
        <ListRow
          title="Linear"
          description={t('gallery.agents.sample.linearDescription')}
          meta={[{ id: 'tools', label: t('gallery.agents.sample.tools') }]}
          status={{ tone: 'warning', label: t('gallery.agents.sample.needsAuth') }}
          leading={<span data-testid="lead" />}
          trailing={<span data-testid="trail" />}
        />
      </RowList>,
    );
    const [row] = screen.getAllByRole('listitem');
    if (row === undefined) throw new Error('no row');
    expect(row).toHaveTextContent('Linear');
    expect(row).toHaveTextContent(t('gallery.agents.sample.linearDescription'));
    expect(row).toHaveTextContent(t('gallery.agents.sample.needsAuth'));
    expect(screen.getByTestId('lead')).toBeInTheDocument();
    expect(screen.getByTestId('trail')).toBeInTheDocument();
  });

  it('can be a div outside a list', () => {
    const { container } = render(<ListRow as="div" title="Linear" />);
    expect(container.firstElementChild?.tagName).toBe('DIV');
  });
});
