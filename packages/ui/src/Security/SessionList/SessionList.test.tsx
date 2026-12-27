import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t, type CopyText } from '../../../../../src/copy/index.ts';
import type { DeviceSessionItem } from '../../types.ts';
import { SessionList } from './SessionList.tsx';

afterEach(cleanup);

const c = (text: string): CopyText => text as CopyText;
const session = (id: string, lastActiveAt: string, current = false): DeviceSessionItem => ({
  id,
  device: { kind: 'desktop', os: id, client: 'Chrome' },
  app: 'web',
  location: null,
  lastActiveAt,
  current,
});

describe('SessionList', () => {
  it('puts this device first, then the most recent, and signs out the others on request', async () => {
    const others = vi.fn();
    render(
      <SessionList
        label={c('Signed-in devices')}
        sessions={[
          session('old', '2026-09-01T00:00:00.000Z'),
          session('this', '2026-09-02T00:00:00.000Z', true),
          session('recent', '2026-09-30T00:00:00.000Z'),
        ]}
        onSignOut={vi.fn()}
        onSignOutOthers={others}
      />,
    );
    const rows = [...screen.getByRole('list', { name: 'Signed-in devices' }).children];
    expect(rows.map((row) => row.textContent)).toEqual([
      expect.stringContaining('this'),
      expect.stringContaining('recent'),
      expect.stringContaining('old'),
    ]);
    await userEvent.click(screen.getByRole('button', { name: t('ui.sessionList.signOutOthers') }));
    expect(others).toHaveBeenCalledOnce();
  });

  it('offers no "all others" when this is the only session', () => {
    render(
      <SessionList
        label={c('Signed-in devices')}
        sessions={[session('this', '2026-09-02T00:00:00.000Z', true)]}
        onSignOutOthers={vi.fn()}
      />,
    );
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});
