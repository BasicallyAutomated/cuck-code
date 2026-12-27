import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t, type CopyText } from '../../../../../src/copy/index.ts';
import { ColumnMapper } from './ColumnMapper.tsx';

afterEach(cleanup);

const c = (text: string): CopyText => text as CopyText;

describe('ColumnMapper', () => {
  it('offers the file’s columns per field and previews the mapped ones only', () => {
    render(
      <ColumnMapper
        label={c('Columns')}
        columns={['Posted', 'Description', 'Amount']}
        fields={[
          { id: 'date', label: c('Date'), required: true },
          { id: 'payee', label: c('Payee') },
          { id: 'amount', label: c('Amount') },
        ]}
        mapping={{ date: 0, payee: null, amount: 2 }}
        onChange={vi.fn()}
        previewRows={[['2026-10-14', 'LUNA CAFE', '-14.80']]}
        previewLabel={c('Preview')}
        formatPreview={(field, cell) => (field === 'amount' ? `${cell} USD` : cell)}
      />,
    );
    expect(screen.getByRole('group', { name: 'Columns' })).toBeInTheDocument();
    const table = screen.getByRole('table');
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((cell) => cell.textContent),
    ).toEqual(['Date', 'Amount']);
    expect(within(table).getByText('-14.80 USD')).toBeInTheDocument();
    expect(within(table).queryByText('LUNA CAFE')).not.toBeInTheDocument();
    expect(t('ui.finance.mapper.columnNamed', { number: '1', name: 'Posted' })).toContain('Posted');
  });

  it('shows no preview until a field is mapped', () => {
    render(
      <ColumnMapper
        label={c('Columns')}
        columns={['A']}
        fields={[{ id: 'date', label: c('Date') }]}
        mapping={{ date: null }}
        onChange={vi.fn()}
        previewRows={[['x']]}
        previewLabel={c('Preview')}
      />,
    );
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });
});
