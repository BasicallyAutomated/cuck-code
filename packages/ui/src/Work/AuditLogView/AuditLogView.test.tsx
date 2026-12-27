import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t, type CopyText } from '../../../../../src/copy/index.ts';
import { AuditLogView } from './AuditLogView.tsx';

afterEach(cleanup);

/** Test data stands in for catalog text. */
const c = (text: string): CopyText => text as CopyText;
const AT = '2026-09-30T14:20:00.000Z';

describe('AuditLogView', () => {
  it('shows the rows in the chosen columns and an Export menu', () => {
    render(
      <AuditLogView
        label={c('Audit log')}
        rows={[{ id: 'a', at: AT, actorName: 'Robin', action: c('Changed a role'), target: 'Sam', ipAddress: null }]}
        columns={['actor', 'action', 'target']}
        exportFormats={[{ id: 'csv', label: c('CSV') }]}
        onExport={vi.fn()}
      />,
    );
    const table = screen.getByRole('table', { name: 'Audit log' });
    expect(within(table).getAllByRole('columnheader')).toHaveLength(3);
    expect(within(table).getByRole('rowheader', { name: 'Changed a role' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: new RegExp(t('ui.work.audit.export')) })).toBeInTheDocument();
  });
});
