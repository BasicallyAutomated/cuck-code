import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t, type CopyText } from '../../../../../src/copy/index.ts';
import { NotificationMatrixRow } from './NotificationMatrixRow.tsx';

afterEach(cleanup);

const c = (text: string): CopyText => text as CopyText;

describe('NotificationMatrixRow', () => {
  it('the kind as the row header, a toggle per channel showing its value and saving state', () => {
    // Rendered by a table (the matrix); jsdom only checks the structure.
    render(
      <table>
        <tbody>
          <NotificationMatrixRow
            kind={{
              id: 'reply',
              icon: 'reply',
              label: c('Replies'),
              channels: { inApp: true, email: false },
              pending: ['email'],
            }}
            channels={[
              { id: 'inApp', label: c('In app') },
              { id: 'email', label: c('Email') },
            ]}
            onToggle={vi.fn()}
          />
        </tbody>
      </table>,
    );
    expect(screen.getByRole('rowheader', { name: 'Replies' })).toBeInTheDocument();
    expect(
      screen.getByRole('checkbox', { name: t('ui.reach.matrix.toggle', { channel: 'In app', kind: 'Replies' }) }),
    ).toBeChecked();
    expect(
      screen.getByRole('checkbox', { name: t('ui.reach.matrix.toggle', { channel: 'Email', kind: 'Replies' }) }),
    ).toHaveAttribute('aria-busy', 'true');
  });
});
