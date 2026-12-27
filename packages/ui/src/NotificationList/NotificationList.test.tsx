import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import type { NotificationItemData } from '../types.ts';
import { NotificationList } from './NotificationList.tsx';

afterEach(cleanup);

const ITEMS: readonly NotificationItemData[] = [
  { id: 'n2', title: 'Jordan mentioned you', body: 'Could you look?', at: '2026-10-14T09:00:00Z', unread: true },
  { id: 'n1', title: 'Sam sent the notes', body: 'From Tuesday.', at: '2026-10-13T09:00:00Z', unread: false },
];

const label = t('gallery.notificationList.label');

describe('NotificationList', () => {
  it('is a named list of rows in the given order, the unread one saying so in words', () => {
    render(<NotificationList label={label} items={ITEMS} onOpen={vi.fn()} />);
    const list = screen.getByRole('list', { name: label });
    const rows = within(list).getAllByRole('listitem');
    expect(rows).toHaveLength(2);
    const [unread, read] = within(list).getAllByRole('button');
    expect(unread).toHaveAccessibleName(`${t('ui.notificationList.unread')} Jordan mentioned you`);
    expect(unread).toHaveAccessibleDescription(/^Could you look\? /);
    expect(read).toHaveAccessibleName('Sam sent the notes');
    expect(read?.textContent).not.toContain(t('ui.notificationList.unread'));
    const [first] = rows;
    if (first === undefined) throw new Error('no rows');
    expect(within(first).getByText('Could you look?')).toBeInTheDocument();
    expect(rows[0]?.querySelector('time')).toHaveAttribute('dateTime', ITEMS[0]?.at);
  });

  it('opens a row and marks an unread one read with its own button', async () => {
    const user = userEvent.setup();
    const onOpen = vi.fn();
    const onMarkRead = vi.fn();
    render(<NotificationList label={label} items={ITEMS} onOpen={onOpen} onMarkRead={onMarkRead} />);
    const mark = screen.getByRole('button', {
      name: t('ui.notificationList.markRead', { title: 'Jordan mentioned you' }),
    });
    await user.click(mark);
    expect(onMarkRead).toHaveBeenCalledWith('n2');
    expect(onOpen).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Sam sent the notes' }));
    expect(onOpen).toHaveBeenCalledWith('n1');
    // Read rows offer no "Mark as read".
    expect(
      screen.queryByRole('button', { name: t('ui.notificationList.markRead', { title: 'Sam sent the notes' }) }),
    ).toBeNull();
  });

  it('without onOpen the rows are not buttons', () => {
    render(<NotificationList label={label} items={ITEMS} />);
    expect(screen.queryAllByRole('button')).toHaveLength(0);
  });
});
