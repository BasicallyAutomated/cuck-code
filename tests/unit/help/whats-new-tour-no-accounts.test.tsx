/**
 * What's new and the first-run tour in a build without people (capability `code.localMode` off): What's new knows at
 * once that the device has unread notes, while whose tours are due waits for the session. It waits for that too, so
 * the tour still comes first and What's new opens after it (./whats-new-tour.test.tsx has the build with people).
 */
import { QueryClient } from '@tanstack/react-query';
import { cleanup, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { STORAGE_KEYS } from '../../../config/storage-keys.ts';
import type { Session } from '../../../src/api/contract/index.ts';
import { HelpHost } from '../../../src/app/help/HelpHost.tsx';
import { changelogQuery } from '../../../src/app/help/queries.ts';
import { resetWhatsNewCache } from '../../../src/app/help/whats-new-state.ts';
import { TourHost } from '../../../src/app/tours/TourHost.tsx';
import { t } from '../../../src/copy/index.ts';
import { storageRemove } from '../../../src/lib/storage.ts';
import { Button, TourAnchor } from '@cuckcode/ui';
import { fakeApi } from '../accounts/harness.tsx';
import { createFakeLayoutController, createTestServices, renderRoutes } from '../shell/harness.tsx';

vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, {
    help: { center: true, contextual: true, feedback: true, feedbackScreenshot: true, whatsNew: true },
    tours: { enabled: true },
    flags: { remote: false },
    code: { enabled: true, localMode: false },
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

const session: Session = {
  user: { id: 'person-robin', displayName: 'Robin Ashby', email: 'robin@example.com', emailVerified: true },
  expiresAt: '2026-12-31T00:00:00.000Z',
};

function Page() {
  return (
    <>
      <h1>{t('shell.routes.chat')}</h1>
      <TourAnchor id="shell.nav">
        <Button>{t('shell.routes.chat')}</Button>
      </TourAnchor>
      <TourHost />
      <HelpHost />
    </>
  );
}

const WHATS_NEW = t('help.whatsNew.title');
const TOUR = t('platform.tours.shell.nav.title');

describe("What's new and the first-run tour, without people", () => {
  it("waits for whose tours are due: the tour first, then What's new", async () => {
    // The device read the notes up to a version before this one: they are new, and known at once.
    localStorage.setItem(
      STORAGE_KEYS.whatsNewSeen,
      JSON.stringify({ v: 1, data: { seen: '0.0.0', autoOpened: null } }),
    );
    resetWhatsNewCache();
    // The session (whose tours) answers a moment later.
    const { api } = fakeApi({
      getSession: () =>
        new Promise<Session>((resolve) => {
          setTimeout(() => {
            resolve(session);
          }, 200);
        }),
    });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await queryClient.query(changelogQuery(api));
    renderRoutes([{ path: '/', handle: { pageId: 'chat', titleKey: 'shell.routes.chat' }, Component: Page }], {
      services: createTestServices({ api, queryClient }),
      layout: createFakeLayoutController('compact'),
      initialEntries: ['/?tours'],
    });

    expect(await screen.findByRole('dialog', { name: TOUR }, { timeout: 3_000 })).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: WHATS_NEW })).toBeNull();

    await userEvent.keyboard('{Escape}');
    expect(await screen.findByRole('dialog', { name: WHATS_NEW })).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: TOUR })).toBeNull();
  });
});
