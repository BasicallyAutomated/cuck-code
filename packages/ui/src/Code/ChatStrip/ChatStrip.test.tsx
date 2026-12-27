import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import type { ChatStripItem } from '../../types.ts';
import { ChatStrip } from './ChatStrip.tsx';

afterEach(cleanup);

const items: readonly ChatStripItem[] = [
  {
    id: 'fix',
    label: t('gallery.codingChrome.chatStrip.fix'),
    to: '#chat-fix',
    context: t('gallery.codingChrome.chatStrip.project'),
    state: 'running',
    description: t('gallery.codingChrome.chatStrip.fixDescription'),
  },
  {
    id: 'trip',
    label: t('gallery.codingChrome.chatStrip.trip'),
    to: '#chat-trip',
    unseen: true,
    description: t('gallery.codingChrome.chatStrip.tripDescription'),
  },
];

describe('ChatStrip', () => {
  it('is a navigation landmark of links, each named by its chat and described by its state', () => {
    render(<ChatStrip label={t('gallery.codingChrome.chatStrip.label')} items={items} currentId="trip" />);
    const nav = screen.getByRole('navigation', { name: t('gallery.codingChrome.chatStrip.label') });
    const links = screen.getAllByRole('link');
    expect(links).toHaveLength(2);
    expect(nav).toContainElement(links[0] ?? null);
    const fix = screen.getByRole('link', { name: t('gallery.codingChrome.chatStrip.fix') });
    expect(fix).toHaveAttribute('href', '#chat-fix');
    expect(fix).toHaveAccessibleDescription(t('gallery.codingChrome.chatStrip.fixDescription'));
    expect(fix).not.toHaveAttribute('aria-current');
    expect(fix).toHaveAttribute('data-state', 'running');
    const trip = screen.getByRole('link', { name: t('gallery.codingChrome.chatStrip.trip') });
    expect(trip).toHaveAttribute('aria-current', 'page');
    expect(trip).toHaveAttribute('data-unseen');
    expect(trip.querySelector('[aria-hidden="true"]')).not.toBeNull();
  });

  it('says which chat was pressed, and offers the control past the row', () => {
    const onOpen = vi.fn();
    const onMore = vi.fn();
    render(
      <ChatStrip
        label={t('gallery.codingChrome.chatStrip.label')}
        items={items}
        onOpen={onOpen}
        more={{ label: t('gallery.codingChrome.chatStrip.more'), onPress: onMore }}
      />,
    );
    fireEvent.click(screen.getByRole('link', { name: t('gallery.codingChrome.chatStrip.trip') }));
    expect(onOpen).toHaveBeenCalledWith('trip');
    fireEvent.click(screen.getByRole('button', { name: t('gallery.codingChrome.chatStrip.more') }));
    expect(onMore).toHaveBeenCalledOnce();
  });
});
