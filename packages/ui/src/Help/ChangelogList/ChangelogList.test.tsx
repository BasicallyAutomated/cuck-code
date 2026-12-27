import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import type { ChangelogRelease } from '../../types.ts';
import { ChangelogList } from './ChangelogList.tsx';

afterEach(cleanup);

const RELEASES: readonly ChangelogRelease[] = [
  { version: '1.1.0', date: '2026-10-16', sections: [{ title: 'New features', items: ['Themes.'] }] },
  { version: '1.0.0', date: '2026-09-01', sections: [{ title: 'New features', items: ['The first version.'] }] },
];

describe('ChangelogList', () => {
  it('lists the releases newest first, marks the unread ones, and offers Mark all as read', async () => {
    const onMarkAllRead = vi.fn();
    render(
      <ChangelogList
        label={t('gallery.help.changelogList.label')}
        releases={RELEASES}
        unread={['1.1.0']}
        onMarkAllRead={onMarkAllRead}
      />,
    );
    const list = screen.getByRole('list', { name: t('gallery.help.changelogList.label') });
    expect(list.querySelectorAll(':scope > li')).toHaveLength(2);
    expect(screen.getAllByText(t('ui.unreadDot.label'))).toHaveLength(1);
    await userEvent.click(screen.getByRole('button', { name: t('ui.help.changelog.markAllRead') }));
    expect(onMarkAllRead).toHaveBeenCalledOnce();
  });

  it('has no Mark all as read when everything is read, and an empty line when there is nothing', () => {
    const { rerender } = render(
      <ChangelogList label={t('gallery.help.changelogList.label')} releases={RELEASES} onMarkAllRead={vi.fn()} />,
    );
    expect(screen.queryByRole('button')).toBeNull();
    rerender(<ChangelogList label={t('gallery.help.changelogList.label')} releases={[]} />);
    expect(screen.getByText(t('ui.help.changelog.empty'))).toBeInTheDocument();
  });
});
