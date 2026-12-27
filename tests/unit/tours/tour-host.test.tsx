/**
 * Tours (capability `tours.enabled` on): a tour runs once per user — on its page, behind `?tours` in dev and test
 * builds — and is remembered when finished or skipped; another user still sees it. The shell's tour comes from
 * SHELL_TOUR and the features' from their manifests (`appTours`).
 */
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { STORAGE_KEYS } from '../../../config/storage-keys.ts';
import type { Session } from '../../../src/api/contract/index.ts';
import { appTours } from '../../../src/app/tours/registry.ts';
import { seenTours } from '../../../src/app/tours/seen.ts';
import { TourHost } from '../../../src/app/tours/TourHost.tsx';
import type { TourDefinition } from '../../../src/app/tours/types.ts';
import { t } from '../../../src/copy/index.ts';
import { storageRemove } from '../../../src/lib/storage.ts';
import { Button, TourAnchor } from '@cuckcode/ui';
import { createFakeApi, createTestServices, renderRoutes } from '../shell/harness.tsx';

vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, {
    tours: { enabled: true },
    flags: { remote: false },
  }),
);

beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => {
  cleanup();
  storageRemove(STORAGE_KEYS.tours);
});

const TOUR: TourDefinition = {
  id: 'test.tour',
  route: 'settings',
  steps: [
    {
      id: 'one',
      anchor: 'test.one',
      titleKey: 'platform.tours.shell.nav.title',
      bodyKey: 'platform.tours.shell.nav.body',
    },
  ],
};

/** The local person (L.11: who the app acts as comes from the session). */
const session = (id: string): Session => ({
  user: { id, displayName: 'Robin Ashby', email: 'robin@example.com', emailVerified: true },
  expiresAt: '2099-01-01T00:00:00.000Z',
});

function renderPage(url: string, user = 'user-001', tours: readonly TourDefinition[] = [TOUR]) {
  const api = createFakeApi({ getSession: () => Promise.resolve(session(user)) });
  return renderRoutes(
    [
      {
        path: '/',
        handle: { pageId: 'settings', titleKey: 'shell.routes.settings' },
        element: (
          <>
            <TourAnchor id="test.one">
              <Button>{t('shell.routes.settings')}</Button>
            </TourAnchor>
            <TourHost tours={tours} />
          </>
        ),
      },
    ],
    { services: createTestServices({ api }), initialEntries: [url] },
  );
}

const title = t('platform.tours.shell.nav.title');

describe('tours', () => {
  it('the app’s tours: the shell’s first, then the features’', () => {
    const ids = appTours().map((tour) => tour.id);
    expect(ids[0]).toBe('shell.firstRun');
  });

  it('runs once per user, behind ?tours on dev surfaces, and is remembered when skipped', async () => {
    const user = userEvent.setup();
    renderPage('/');
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByRole('dialog', { name: title })).toBeNull();
    cleanup();

    renderPage('/?tours');
    expect(await screen.findByRole('dialog', { name: title })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: title })).toBeNull();
    });
    expect(seenTours('user-001').has('test.tour')).toBe(true);
    cleanup();

    renderPage('/?tours');
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByRole('dialog', { name: title })).toBeNull();
    cleanup();

    // Someone else on this device sees it.
    renderPage('/?tours', 'user-002');
    expect(await screen.findByRole('dialog', { name: title })).toBeInTheDocument();
  });

  it('skipping a tour skips the others too (the next one opened at once, overnight 2026-11-19)', async () => {
    const user = userEvent.setup();
    const second: TourDefinition = { ...TOUR, id: 'test.second' };
    renderPage('/?tours', 'user-003', [TOUR, second]);
    expect(await screen.findByRole('dialog', { name: title })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: title })).toBeNull();
    });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(screen.queryByRole('dialog', { name: title })).toBeNull();
    expect(seenTours('user-003').has('test.second')).toBe(true);
  });
});
