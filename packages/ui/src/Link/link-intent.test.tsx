/**
 * In-app links report intent to UiProvider's `linkIntent`: per destination, on their `<a>`, cancelled on unmount. A
 * control that opens a record of the page (a Link or a FileTile with `openIntent`) reports to its own intent instead,
 * keyed by the record.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { FileTile } from '../FileTile/FileTile.tsx';
import { HoverCard } from '../HoverCard/HoverCard.tsx';
import { NavItem } from '../NavItem/NavItem.tsx';
import type { LinkIntent, LinkIntentHandlers } from '../types.ts';
import { UiProvider } from '../UiProvider/UiProvider.tsx';
import { Link } from './Link.tsx';

afterEach(cleanup);

const label = t('gallery.navigation.rail');

function spyIntent() {
  const events: string[] = [];
  const cancels: string[] = [];
  const handlersFor = vi.fn((to: string): LinkIntentHandlers => ({
    onPointerEnter: () => events.push(`enter ${to}`),
    onPointerLeave: () => events.push(`leave ${to}`),
    onPointerDown: () => events.push(`down ${to}`),
    onFocus: () => events.push(`focus ${to}`),
    onTouchStart: () => events.push(`touch ${to}`),
    cancel: () => cancels.push(to),
  }));
  const intent: LinkIntent = { handlersFor };
  return { intent, handlersFor, events, cancels };
}

function inRouter(children: ReactNode, linkIntent?: LinkIntent) {
  const router = createMemoryRouter([{ path: '*', element: children }]);
  return render(
    <UiProvider linkIntent={linkIntent}>
      <RouterProvider router={router} />
    </UiProvider>,
  );
}

describe('link intent', () => {
  it('NavItem, Link and HoverCard forward pointer, focus and touch to the handlers for their destination', () => {
    const { intent, events } = spyIntent();
    inRouter(
      <>
        <NavItem to="/chat" icon="routeChat" label={label} current={false} placement="rail" />
        <Link to="/files">{t('gallery.navigation.tabs')}</Link>
        <HoverCard to="/people" label={t('gallery.navigation.drawer')}>
          {null}
        </HoverCard>
      </>,
      intent,
    );
    const nav = screen.getByRole('link', { name: label });
    fireEvent.pointerEnter(nav);
    fireEvent.pointerLeave(nav);
    fireEvent.focus(nav);
    fireEvent.touchStart(screen.getByRole('link', { name: t('gallery.navigation.tabs') }));
    fireEvent.pointerDown(screen.getByRole('link', { name: t('gallery.navigation.drawer') }));
    expect(events).toEqual(['enter /chat', 'leave /chat', 'focus /chat', 'touch /files', 'down /people']);
  });

  it('makes the handlers once per destination and cancels them on unmount', () => {
    const { intent, handlersFor, cancels } = spyIntent();
    const view = inRouter(<NavItem to="/chat" icon="routeChat" label={label} current placement="tabs" />, intent);
    expect(handlersFor).toHaveBeenCalledTimes(1);
    view.unmount();
    expect(cancels).toEqual(['/chat']);
  });

  it('without a linkIntent, links carry no intent handlers and still navigate', () => {
    inRouter(<NavItem to="/chat" icon="routeChat" label={label} current={false} placement="rail" />);
    const link = screen.getByRole('link', { name: label });
    expect(() => fireEvent.pointerEnter(link)).not.toThrow();
    expect(link).toHaveAttribute('href', '/chat');
  });

  it('a Link or a FileTile with an openIntent reports to it, keyed by the record, not to the linkIntent', () => {
    const page = spyIntent();
    const record = spyIntent();
    inRouter(
      <>
        <Link to="?person=person-1" openIntent={{ intent: record.intent, key: 'person-1' }}>
          {t('gallery.navigation.tabs')}
        </Link>
        <FileTile
          name="report.pdf"
          kind="file"
          onOpen={() => undefined}
          openIntent={{ intent: record.intent, key: 'file-1' }}
        />
        <FileTile name="notes.txt" kind="file" onOpen={() => undefined} />
      </>,
      page.intent,
    );
    fireEvent.focus(screen.getByRole('link', { name: t('gallery.navigation.tabs') }));
    fireEvent.pointerDown(screen.getByRole('button', { name: 'report.pdf' }));
    fireEvent.focus(screen.getByRole('button', { name: 'notes.txt' }));
    expect(record.events).toEqual(['focus person-1', 'down file-1']);
    expect(page.events).toEqual([]);
    // An openIntent without an intent (no prefetcher) reports nothing, not even to the linkIntent.
    cleanup();
    inRouter(
      <Link to="?person=person-1" openIntent={{ intent: undefined, key: 'person-1' }}>
        {t('gallery.navigation.tabs')}
      </Link>,
      page.intent,
    );
    fireEvent.focus(screen.getByRole('link', { name: t('gallery.navigation.tabs') }));
    expect(page.events).toEqual([]);
  });
});
