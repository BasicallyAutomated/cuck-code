/**
 * What's new and the first-run tour (gate on 0.2.0, accounts phase 6). A second person on a phone got the tour's card
 * on top of the full-screen What's new: Escape went to the tour, and What's new, open in the URL (`?whatsNew`), came
 * back on every reload until closed with its ✕. What's new now never opens by itself while a tour is due or showing,
 * nor while the app's intro plays: it opens once the tour has ended or been skipped. Escape then closes it like its ✕:
 * it leaves the URL, and a reload brings back neither it nor the tour.
 */
import { QueryClient } from '@tanstack/react-query';
import { act, cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { STORAGE_KEYS } from '../../../config/storage-keys.ts';
import type { Session, WhatsNewSettings, WhatsNewSettingsPatch } from '../../../src/api/contract/index.ts';
import { HelpHost } from '../../../src/app/help/HelpHost.tsx';
import { changelogQuery } from '../../../src/app/help/queries.ts';
import { resetWhatsNewCache } from '../../../src/app/help/whats-new-state.ts';
import { seenTours } from '../../../src/app/tours/seen.ts';
import { TourHost } from '../../../src/app/tours/TourHost.tsx';
import { t } from '../../../src/copy/index.ts';
import { newerVersion } from '../../../src/lib/help-content.ts';
import { storageRemove } from '../../../src/lib/storage.ts';
import { Button, IntroSequence, TourAnchor } from '@cuckcode/ui';
import { fakeApi } from '../accounts/harness.tsx';
import { createFakeLayoutController, createTestServices, renderRoutes } from '../shell/harness.tsx';

vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, {
    help: { center: true, contextual: true, feedback: true, feedbackScreenshot: true, whatsNew: true },
    tours: { enabled: true },
    flags: { remote: false },
    code: { enabled: true, localMode: true },
  }),
);

beforeAll(() => {
  // A tour step scrolls its anchor into view (jsdom has no layout).
  Element.prototype.scrollIntoView = vi.fn();
});

const reset = () => {
  localStorage.clear();
  resetWhatsNewCache();
  storageRemove(STORAGE_KEYS.tours);
};
beforeEach(reset);
afterEach(() => {
  cleanup();
  reset();
});

const BOB = 'person-bob';
const session: Session = {
  user: { id: BOB, displayName: 'Bob Walker', email: 'bob@example.com', emailVerified: true, admin: false },
  expiresAt: '2026-12-31T00:00:00.000Z',
};

/** The device read the notes up to a version before this one; Bob's account has no record yet: the notes are new. */
function beforeTheUpdate(): void {
  localStorage.setItem(STORAGE_KEYS.whatsNewSeen, JSON.stringify({ v: 1, data: { seen: '0.0.0', autoOpened: null } }));
  resetWhatsNewCache();
}

/** Bob's account on the engine, kept across reloads. */
function fakeEngine() {
  let record: WhatsNewSettings = { seenVersion: null, autoOpenedVersion: null };
  return {
    record: () => record,
    api: () =>
      fakeApi({
        getSession: () => Promise.resolve(session),
        getWhatsNewSettings: () => Promise.resolve(record),
        updateWhatsNewSettings: (patch: WhatsNewSettingsPatch) => {
          record = {
            seenVersion: newerVersion(record.seenVersion, patch.seenVersion),
            autoOpenedVersion: newerVersion(record.autoOpenedVersion, patch.autoOpenedVersion),
          };
          return Promise.resolve(record);
        },
      }).api,
  };
}

/** A page of the shell: its title, the tabs' anchor for the first-run tour, the tours and help's overlays. */
function Page({ anchors = true }: { readonly anchors?: boolean }) {
  return (
    <>
      <h1>{t('shell.routes.chat')}</h1>
      {anchors ? (
        <TourAnchor id="shell.nav">
          <Button>{t('shell.routes.chat')}</Button>
        </TourAnchor>
      ) : null}
      <TourHost />
      <HelpHost />
    </>
  );
}

/** The app on a phone at `url` (`?tours`: test builds run tours only with it), the notes loaded. */
async function open(engine: ReturnType<typeof fakeEngine>, url = '/?tours', anchors = true) {
  const api = engine.api();
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  await queryClient.query(changelogQuery(api));
  const page = () => <Page anchors={anchors} />;
  return renderRoutes([{ path: '/', handle: { pageId: 'chat', titleKey: 'shell.routes.chat' }, Component: page }], {
    services: createTestServices({ api, queryClient }),
    layout: createFakeLayoutController('compact'),
    initialEntries: [url],
  });
}

const WHATS_NEW = t('help.whatsNew.title');
const TOUR = t('platform.tours.shell.nav.title');
const whatsNew = () => screen.queryByRole('dialog', { name: WHATS_NEW });
const tour = () => screen.queryByRole('dialog', { name: TOUR });

/**
 * Lets every request, effect and animation frame that could open something run: longer than a tour takes to open on
 * a page with only some of its anchors (TourHost waits for them to hold still for 300 ms, then the Tour picks its
 * steps on the next frame), in steps, so what each step sets off renders.
 */
async function aWhile(): Promise<void> {
  for (let step = 0; step < 5; step += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 250));
    });
  }
}

describe("What's new and the first-run tour", () => {
  it("the tour comes first; What's new opens once the tour is skipped, never under it", async () => {
    beforeTheUpdate();
    const engine = fakeEngine();
    const { router } = await open(engine);
    expect(await screen.findByRole('dialog', { name: TOUR })).toBeInTheDocument();
    await aWhile();
    expect(whatsNew()).toBeNull();
    expect(router.state.location.search).not.toContain('whatsNew');

    await userEvent.keyboard('{Escape}');
    expect(await screen.findByRole('dialog', { name: WHATS_NEW })).toBeInTheDocument();
    expect(tour()).toBeNull();
    expect(seenTours(BOB).has('shell.firstRun')).toBe(true);
  });

  it("one Escape on the What's new that opened by itself closes it for good: a reload brings back neither it nor the tour", async () => {
    beforeTheUpdate();
    const engine = fakeEngine();
    const first = await open(engine);
    // The tour is due either way; a tour showing alone in front is skipped (Escape) to get to What's new.
    await screen.findByRole('dialog', { name: TOUR });
    await aWhile();
    if (whatsNew() === null) await userEvent.keyboard('{Escape}');
    expect(await screen.findByRole('dialog', { name: WHATS_NEW })).toBeInTheDocument();

    // What's new is on screen: one Escape dismisses it.
    await userEvent.keyboard('{Escape}');
    await waitFor(() => {
      expect(whatsNew()).toBeNull();
    });
    expect(tour()).toBeNull();
    await waitFor(() => {
      expect(first.router.state.location.search).not.toContain('whatsNew');
    });
    // Read, in the account: it opened for this version, and is never opened by itself again.
    await waitFor(() => {
      expect(engine.record()).toEqual({ seenVersion: __APP_VERSION__, autoOpenedVersion: __APP_VERSION__ });
    });
    const { pathname, search } = first.router.state.location;
    cleanup();

    // The reload.
    await open(engine, `${pathname}${search}`);
    await aWhile();
    expect(whatsNew()).toBeNull();
    expect(tour()).toBeNull();
  });

  it("a tour that cannot show on this page (none of its anchors) holds What's new back only until the tours give up", async () => {
    beforeTheUpdate();
    await open(fakeEngine(), '/?tours', false);
    await aWhile();
    expect(whatsNew()).toBeNull();
    // TourHost looks for the anchors for 4 seconds.
    expect(await screen.findByRole('dialog', { name: WHATS_NEW }, { timeout: 6_000 })).toBeInTheDocument();
    expect(tour()).toBeNull();
  });

  it("an open What's new keeps a due tour waiting until it is closed", async () => {
    const engine = fakeEngine();
    // Opened from a link (or a reload while it was open): nothing new, but the dialog is in the URL.
    await open(engine, '/?tours&whatsNew');
    expect(await screen.findByRole('dialog', { name: WHATS_NEW })).toBeInTheDocument();
    await aWhile();
    expect(tour()).toBeNull();

    await userEvent.keyboard('{Escape}');
    expect(await screen.findByRole('dialog', { name: TOUR })).toBeInTheDocument();
    expect(whatsNew()).toBeNull();
  });
});

describe("What's new and the app's intro", () => {
  it('waits for the intro to end, then opens', async () => {
    beforeTheUpdate();
    const engine = fakeEngine();
    const api = engine.api();
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    await queryClient.query(changelogQuery(api));
    // No `?tours`: no tour runs in a test build, so only the intro is in the way. Its splash holds (never ready).
    renderRoutes(
      [
        {
          path: '/',
          handle: { pageId: 'chat', titleKey: 'shell.routes.chat' },
          Component: () => (
            <IntroSequence ready={false}>
              <HelpHost />
            </IntroSequence>
          ),
        },
      ],
      {
        services: createTestServices({ api, queryClient }),
        layout: createFakeLayoutController('compact'),
      },
    );
    await waitFor(() => {
      expect(engine.record()).toEqual({ seenVersion: null, autoOpenedVersion: null });
    });
    await aWhile();
    expect(whatsNew()).toBeNull();

    // Any key skips the intro.
    await userEvent.keyboard('{Shift}');
    expect(await screen.findByRole('dialog', { name: WHATS_NEW })).toBeInTheDocument();
  });
});
