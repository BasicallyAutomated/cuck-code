import { act, cleanup, render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { resetAnnouncerForTests, subscribeAnnouncements, type Announcement } from '../Announcer/store.ts';
import { Banner } from './Banner.tsx';

afterEach(() => {
  cleanup();
  resetAnnouncerForTests();
});

describe('Banner', () => {
  it('is a region named by its title, with its description and action', async () => {
    const onClick = vi.fn();
    render(
      <Banner
        title={t('gallery.banner.title')}
        description={t('gallery.banner.description')}
        action={{ label: t('gallery.banner.action'), onClick }}
      />,
    );
    const region = screen.getByRole('region', { name: t('gallery.banner.title') });
    expect(region).toHaveTextContent(t('gallery.banner.description'));
    await userEvent.click(screen.getByRole('button', { name: t('gallery.banner.action') }));
    expect(onClick).toHaveBeenCalledOnce();
    expect(screen.queryByRole('button', { name: t('ui.banner.dismiss') })).toBeNull();
  });

  it('offers a second, quieter choice beside the action', async () => {
    const onReload = vi.fn();
    const onOverwrite = vi.fn();
    render(
      <Banner
        title={t('gallery.banner.title')}
        action={{ label: t('gallery.banner.action'), onClick: onReload }}
        secondaryAction={{ label: t('ui.documentEditor.save.retry'), onClick: onOverwrite }}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: t('ui.documentEditor.save.retry') }));
    expect(onOverwrite).toHaveBeenCalledOnce();
    expect(onReload).not.toHaveBeenCalled();
  });

  it('offline preset: catalog copy, warning tone and the offline glyph', () => {
    render(<Banner preset="offline" />);
    const region = screen.getByRole('region', { name: t('ui.banner.offline.title') });
    expect(region).toHaveTextContent(t('ui.banner.offline.description'));
    expect(region).toHaveAttribute('data-preset', 'offline');
  });

  it('announces its title once on arrival when asked, assertively when offline', () => {
    const heard: Announcement[] = [];
    const stop = subscribeAnnouncements((announcement) => heard.push(announcement));
    const { rerender } = render(<Banner preset="offline" announce />);
    rerender(<Banner preset="offline" announce />);
    stop();
    expect(heard.map(({ message, politeness }) => [message, politeness])).toEqual([
      [t('ui.banner.offline.title'), 'assertive'],
    ]);
  });

  it('dismissing moves focus to the page, not <body>', async () => {
    function Page() {
      const [open, setOpen] = useState(true);
      return (
        <main tabIndex={-1}>
          {open ? (
            <Banner
              title={t('gallery.banner.title')}
              onDismiss={() => {
                setOpen(false);
              }}
            />
          ) : null}
        </main>
      );
    }
    render(<Page />);
    const dismiss = screen.getByRole('button', { name: t('ui.banner.dismiss') });
    dismiss.focus();
    await act(async () => {
      await userEvent.keyboard('{Enter}');
    });
    expect(screen.queryByRole('region')).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('main'));
  });
});
