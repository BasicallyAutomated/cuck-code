import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { Timeline } from './Timeline.tsx';

afterEach(cleanup);

const AT = '2026-09-30T09:10:00.000Z';

describe('Timeline', () => {
  it('is a named ordered list of events, in the order given, each with a machine-readable time', () => {
    render(
      <Timeline
        label={t('gallery.timeline.label')}
        items={[
          { id: 'a', title: t('gallery.timeline.events.opened'), at: AT, icon: 'user', tone: 'accent' },
          {
            id: 'b',
            title: t('gallery.timeline.events.warning'),
            detail: t('gallery.timeline.events.warningDetail'),
            at: '2026-09-30T09:24:00.000Z',
            tone: 'warning',
          },
        ]}
      />,
    );
    const list = screen.getByRole('list', { name: t('gallery.timeline.label') });
    expect(list.tagName).toBe('OL');
    const events = within(list).getAllByRole('listitem');
    expect(events.map((event) => event.textContent)).toEqual([
      expect.stringContaining(t('gallery.timeline.events.opened')),
      expect.stringContaining(t('gallery.timeline.events.warningDetail')),
    ]);
    expect(events[0]?.querySelector('time')).toHaveAttribute('dateTime', AT);
    // The node (dot or icon disc) only echoes the words.
    expect(events[0]?.querySelector('[aria-hidden="true"] svg')).not.toBeNull();
  });

  it('writes the time in the requested form', () => {
    render(<Timeline timeFormat="time" items={[{ id: 'a', title: t('gallery.timeline.events.live'), at: AT }]} />);
    const time = screen.getByRole('listitem').querySelector('time');
    expect(time?.textContent).toBe(
      new Intl.DateTimeFormat('en', { hour: 'numeric', minute: '2-digit' }).format(new Date(AT)),
    );
  });
});
