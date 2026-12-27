import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import type { DeviceSessionItem } from '../../types.ts';
import { DeviceRow } from './DeviceRow.tsx';

afterEach(cleanup);

const OTHER: DeviceSessionItem = {
  id: 's2',
  device: { kind: 'mobile', os: 'iOS 18', client: 'Safari 18' },
  app: 'ios',
  location: { city: 'Lisbon', country: 'Portugal' },
  lastActiveAt: '2026-09-29T12:00:00.000Z',
  current: false,
};

describe('DeviceRow', () => {
  it('names the device, the app and the place, with Sign out described by the device', async () => {
    const signOut = vi.fn();
    render(
      <ul>
        <DeviceRow session={OTHER} onSignOut={signOut} />
      </ul>,
    );
    const name = t('ui.deviceRow.title', { client: 'Safari 18', os: 'iOS 18' });
    expect(screen.getByText(name)).toBeInTheDocument();
    expect(screen.getByText(t('ui.deviceRow.app.ios'))).toBeInTheDocument();
    expect(screen.getByText(t('ui.deviceRow.location', { city: 'Lisbon', country: 'Portugal' }))).toBeInTheDocument();
    const button = screen.getByRole('button', { name: t('ui.deviceRow.signOut') });
    expect(button).toHaveAccessibleDescription(name);
    await userEvent.click(button);
    expect(signOut).toHaveBeenCalledWith('s2');
  });

  it('marks this device and never offers to sign it out here', () => {
    render(
      <ul>
        <DeviceRow
          session={{ ...OTHER, current: true, device: { kind: 'unknown', os: null, client: null }, location: null }}
          onSignOut={vi.fn()}
        />
      </ul>,
    );
    expect(screen.getByText(t('ui.deviceRow.current'))).toBeInTheDocument();
    expect(screen.getByText(t('ui.deviceRow.unknown'))).toBeInTheDocument();
    expect(screen.getByText(t('ui.deviceRow.unknownLocation'))).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});
