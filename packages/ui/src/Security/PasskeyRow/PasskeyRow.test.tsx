import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import type { PasskeyItem } from '../../types.ts';
import { PasskeyRow } from './PasskeyRow.tsx';

afterEach(cleanup);

const PASSKEY: PasskeyItem = {
  id: 'p1',
  name: 'MacBook Pro',
  authenticator: 'iCloud Keychain',
  synced: true,
  createdAt: '2026-08-21T15:00:00.000Z',
  lastUsedAt: null,
};

describe('PasskeyRow', () => {
  it('names Rename and Remove after the passkey, and says it is synced and never used', async () => {
    const rename = vi.fn();
    const remove = vi.fn();
    render(
      <ul>
        <PasskeyRow passkey={PASSKEY} onRename={rename} onRemove={remove} />
      </ul>,
    );
    expect(screen.getByText(t('ui.passkeyRow.synced'))).toBeInTheDocument();
    expect(screen.getByText('iCloud Keychain')).toBeInTheDocument();
    expect(screen.getByText(t('ui.passkeyRow.neverUsed'))).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: t('ui.passkeyRow.rename', { name: 'MacBook Pro' }) }));
    await userEvent.click(screen.getByRole('button', { name: t('ui.passkeyRow.remove', { name: 'MacBook Pro' }) }));
    expect(rename).toHaveBeenCalledWith('p1');
    expect(remove).toHaveBeenCalledWith('p1');
  });
});
