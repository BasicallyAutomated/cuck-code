import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import type { DeliveryState } from '@cuckcode/ui/internal/types.ts';
import { formatNames } from '@cuckcode/ui/internal/Chat/format.ts';
import { DeliveryStatus } from './DeliveryStatus.tsx';

afterEach(cleanup);

const people = [
  { id: 'a', name: t('gallery.chatKit.people.robin') },
  { id: 'b', name: t('gallery.chatKit.people.sam') },
  { id: 'c', name: t('gallery.chatKit.people.ada') },
  { id: 'd', name: t('gallery.chatKit.people.kai') },
];

describe('DeliveryStatus', () => {
  it.each<DeliveryState>(['sending', 'sent', 'delivered', 'read', 'failed'])(
    'says %s in words beside an icon',
    (status) => {
      const { container } = render(<DeliveryStatus status={status} />);
      expect(screen.getByText(t(`ui.chat.delivery.${status}`))).toBeVisible();
      expect(container.querySelector('svg[data-ui="icon"]')).toHaveAttribute('aria-hidden', 'true');
    },
  );

  it('read: up to three decorative avatars, "+N", and the readers in words', () => {
    const { container } = render(<DeliveryStatus status="read" readBy={people} />);
    expect(container.querySelectorAll('[role="img"]')).toHaveLength(3);
    expect(screen.getByText(t('ui.chat.delivery.more', { count: '1' }))).toBeInTheDocument();
    expect(
      screen.getByText(t('ui.chat.delivery.readBy', { people: formatNames(people.map((person) => person.name)) })),
    ).toBeInTheDocument();
  });

  it('failed: offers Retry', async () => {
    const onRetry = vi.fn();
    render(<DeliveryStatus status="failed" onRetry={onRetry} />);
    await userEvent.click(screen.getByRole('button', { name: t('ui.chat.delivery.retry') }));
    expect(onRetry).toHaveBeenCalledOnce();
  });
});
