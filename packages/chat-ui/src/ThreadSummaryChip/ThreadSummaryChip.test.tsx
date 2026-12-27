import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { formatTimeAgo } from '@cuckcode/ui/internal/Chat/format.ts';
import { ThreadSummaryChip } from './ThreadSummaryChip.tsx';

afterEach(cleanup);

const NOW = new Date('2026-03-14T15:00:00Z');
const FIVE_MINUTES_AGO = '2026-03-14T14:55:00Z';
const people = [
  { id: 'a', name: t('gallery.chatKit.people.robin') },
  { id: 'b', name: t('gallery.chatKit.people.sam') },
  { id: 'c', name: t('gallery.chatKit.people.ada') },
  { id: 'd', name: t('gallery.chatKit.people.kai') },
];

describe('ThreadSummaryChip', () => {
  it('is a button named by the reply count and the last reply time; the avatars are decorative', async () => {
    const onOpen = vi.fn();
    const { container } = render(
      <ThreadSummaryChip
        thread={{ replyCount: 3, lastReplyAt: FIVE_MINUTES_AGO }}
        participants={people}
        onOpen={onOpen}
        now={NOW}
      />,
    );
    const last = t('ui.chat.thread.lastReply', { time: formatTimeAgo(FIVE_MINUTES_AGO, NOW) });
    const button = screen.getByRole('button', {
      name: t('ui.chat.thread.label', { replies: t('ui.chat.thread.replies.other', { count: '3' }), lastReply: last }),
    });
    expect(button).toHaveTextContent(last);
    expect(container.querySelectorAll('[role="img"]')).toHaveLength(3);
    expect(container.querySelector('[aria-hidden="true"] [role="img"]')).not.toBeNull();
    await userEvent.click(button);
    expect(onOpen).toHaveBeenCalledOnce();
  });

  it('counts one reply in the singular', () => {
    render(<ThreadSummaryChip thread={{ replyCount: 1, lastReplyAt: FIVE_MINUTES_AGO }} onOpen={vi.fn()} now={NOW} />);
    expect(screen.getByText(t('ui.chat.thread.replies.one', { count: '1' }))).toBeInTheDocument();
  });

  it('says how long ago in the largest whole unit', () => {
    expect(formatTimeAgo('2026-03-14T14:59:40Z', NOW)).toBe(formatTimeAgo('2026-03-14T15:00:00Z', NOW));
    expect(formatTimeAgo(FIVE_MINUTES_AGO, NOW)).toMatch(/5/);
    expect(formatTimeAgo('2026-03-14T12:00:00Z', NOW)).toMatch(/3/);
    expect(formatTimeAgo('2026-03-10T15:00:00Z', NOW)).toMatch(/4/);
  });
});
