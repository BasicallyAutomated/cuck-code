import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t, type CopyText } from '../../../../../src/copy/index.ts';
import type { NotificationChannelSpec, NotificationKindGroup } from '../../types.ts';
import { NotificationMatrix } from './NotificationMatrix.tsx';

afterEach(cleanup);

/** Test data stands in for catalog text. */
const c = (text: string): CopyText => text as CopyText;

const CHANNELS: readonly NotificationChannelSpec[] = [
  { id: 'inApp', label: c('In app') },
  { id: 'push', label: c('Push'), unavailable: true },
  { id: 'email', label: c('Email') },
];

const GROUPS: readonly NotificationKindGroup[] = [
  {
    id: 'chat',
    label: c('Conversations'),
    kinds: [
      {
        id: 'mention',
        label: c('Mentions'),
        description: c('Someone wrote @you'),
        channels: { inApp: true, push: true, email: false },
        locked: ['inApp'],
      },
    ],
  },
];

describe('NotificationMatrix', () => {
  it('a named table: kinds as row headers (grouped), channels as columns, one toggle per cell', () => {
    render(
      <NotificationMatrix
        label={c('Notification preferences')}
        channels={CHANNELS}
        groups={GROUPS}
        onToggle={vi.fn()}
      />,
    );
    expect(screen.getByRole('region', { name: 'Notification preferences' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: t('ui.reach.matrix.kind') })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Email' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Conversations' })).toBeInTheDocument();
    const row = screen.getByRole('row', { name: /Mentions/ });
    expect(within(row).getByRole('rowheader')).toHaveTextContent('Someone wrote @you');
    expect(within(row).getAllByRole('checkbox')).toHaveLength(3);
  });

  it('a toggle reports the kind and channel; locked and unavailable cells cannot change', async () => {
    const onToggle = vi.fn();
    render(
      <NotificationMatrix
        label={c('Notification preferences')}
        channels={CHANNELS}
        groups={GROUPS}
        onToggle={onToggle}
      />,
    );
    const toggle = (channel: string) =>
      screen.getByRole('checkbox', {
        name: new RegExp(`^${t('ui.reach.matrix.toggle', { channel, kind: 'Mentions' })}`),
      });
    await userEvent.click(toggle('Email'));
    expect(onToggle).toHaveBeenCalledWith('mention', 'email', true);
    expect(toggle('In app')).toBeDisabled();
    expect(toggle('Push')).toBeDisabled();
    expect(toggle('Push')).not.toBeChecked();
  });

  it('disabled: every cell read-only', () => {
    render(
      <NotificationMatrix
        label={c('Notification preferences')}
        channels={CHANNELS}
        groups={GROUPS}
        onToggle={vi.fn()}
        disabled
      />,
    );
    for (const box of screen.getAllByRole('checkbox')) expect(box).toBeDisabled();
  });
});
