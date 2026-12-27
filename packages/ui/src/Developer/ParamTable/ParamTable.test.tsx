import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { ParamTable } from './ParamTable.tsx';

afterEach(cleanup);

const label = t('ui.endpointDetail.parameters');

describe('ParamTable', () => {
  it('one row per parameter: name with required/optional, where it goes, its type and what it does', () => {
    render(
      <ParamTable
        label={label}
        params={[
          { name: 'webhookId', location: 'path', type: 'string', required: true },
          { name: 'limit', location: 'query', type: 'integer', required: false, description: 'How many' },
        ]}
      />,
    );
    const rows = screen.getAllByRole('row');
    expect(rows).toHaveLength(3);
    expect(within(rows[1] as HTMLElement).getByRole('rowheader')).toHaveTextContent(
      `webhookId${t('ui.paramTable.required')}`,
    );
    expect(rows[2]).toHaveTextContent(t('ui.paramTable.locations.query'));
    expect(rows[2]).toHaveTextContent('integer');
    expect(rows[2]).toHaveTextContent('How many');
  });

  it('a line instead of an empty table', () => {
    render(<ParamTable label={label} params={[]} empty={t('ui.endpointDetail.noParameters')} />);
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.getByText(t('ui.endpointDetail.noParameters'))).toBeVisible();
  });
});
