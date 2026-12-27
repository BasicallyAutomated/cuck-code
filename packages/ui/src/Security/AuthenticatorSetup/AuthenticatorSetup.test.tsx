import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { AuthenticatorSetup } from './AuthenticatorSetup.tsx';

afterEach(cleanup);

const SECRET = 'KRSXG5CTMVRXEZLUKRSXG5CTMVRXEZLU';

describe('AuthenticatorSetup', () => {
  it('shows the steps and the QR code, and the key under "Can’t scan it?"', async () => {
    render(
      <AuthenticatorSetup
        uri={`otpauth://totp/App:ada?secret=${SECRET}`}
        secret={SECRET}
        accountName="ada@example.com"
        issuer="App"
      />,
    );
    expect(screen.getByRole('list', { name: t('ui.authenticatorSetup.steps') })).toBeInTheDocument();
    expect(
      screen.getByRole('img', { name: t('ui.authenticatorSetup.qr', { issuer: 'App', account: 'ada@example.com' }) }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: t('ui.authenticatorSetup.key') })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: t('ui.authenticatorSetup.showKey') }));
    expect(screen.getByRole('group', { name: t('ui.authenticatorSetup.key') })).toBeVisible();
    expect(screen.getByText(t('ui.authenticatorSetup.periodValue.other', { count: '30' }))).toBeInTheDocument();
  });
});
