import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t, type CopyText } from '../../../../../src/copy/index.ts';
import { PasskeyList } from './PasskeyList.tsx';

afterEach(cleanup);

const c = (text: string): CopyText => text as CopyText;

describe('PasskeyList', () => {
  it('says when there are none and offers to add one', async () => {
    const add = vi.fn();
    render(<PasskeyList label={c('Passkeys')} passkeys={[]} onAdd={add} />);
    expect(screen.getByText(t('ui.passkeyList.empty'))).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: t('ui.passkeyList.add') }));
    expect(add).toHaveBeenCalledOnce();
  });

  it('lists the passkeys', () => {
    render(
      <PasskeyList
        label={c('Passkeys')}
        passkeys={[
          {
            id: 'a',
            name: 'Phone',
            authenticator: null,
            synced: false,
            createdAt: '2026-08-21T15:00:00.000Z',
            lastUsedAt: null,
          },
        ]}
      />,
    );
    expect(screen.getByRole('list', { name: 'Passkeys' })).toHaveTextContent('Phone');
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});
