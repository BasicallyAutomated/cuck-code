import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import type { LoginEventItem } from '../../types.ts';
import { loginMethodLabel } from '../device.ts';
import { LoginEventRow } from './LoginEventRow.tsx';

afterEach(cleanup);

const BLOCKED: LoginEventItem = {
  id: 'e1',
  at: '2026-09-28T15:00:00.000Z',
  result: 'blocked',
  method: 'password',
  secondFactor: null,
  device: { kind: 'desktop', os: 'Linux', client: 'Firefox 139' },
  app: 'web',
  location: { city: 'São Paulo', country: 'Brazil' },
  current: false,
};

describe('LoginEventRow', () => {
  it('says how it ended and how, with "This wasn’t me" described by the result', async () => {
    const report = vi.fn();
    render(
      <ul>
        <LoginEventRow event={BLOCKED} onReport={report} />
      </ul>,
    );
    expect(screen.getByText(t('ui.loginEvent.result.blocked'))).toBeInTheDocument();
    expect(screen.getByText(t('ui.loginEvent.method.password'))).toBeInTheDocument();
    expect(screen.getByText(t('ui.deviceRow.title', { client: 'Firefox 139', os: 'Linux' }))).toBeInTheDocument();
    const button = screen.getByRole('button', { name: t('ui.loginEvent.report') });
    expect(button).toHaveAccessibleDescription(t('ui.loginEvent.result.blocked'));
    await userEvent.click(button);
    expect(report).toHaveBeenCalledWith('e1');
  });

  it('marks the current sign-in and offers no report on it', () => {
    render(
      <ul>
        <LoginEventRow event={{ ...BLOCKED, result: 'success', current: true }} onReport={vi.fn()} />
      </ul>,
    );
    expect(screen.getByText(t('ui.loginEvent.current'))).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('names the second step with the method', () => {
    expect(loginMethodLabel({ method: 'password', secondFactor: 'totp' })).toBe(
      t('ui.loginEvent.secondFactor.totp', { method: t('ui.loginEvent.method.password') }),
    );
  });
});
