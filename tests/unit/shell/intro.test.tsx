/**
 * The app's intro in the shell (capability `mascot.intro`, pinned on): `?intro` (dev and e2e builds) plays it over
 * the shell (the mark's splash); any key skips it, and the shell is usable under it all along. Without `?intro` the
 * shell renders as it always has (no sequence).
 */
import { cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildRoutes } from '../../../src/app/router.tsx';
import { t } from '../../../src/copy/index.ts';
import { createTestServices, createFakeLayoutController, renderRoutes } from './harness.tsx';

vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, {
    mascot: { intro: 'first-launch', introOnDeepLinks: false, moments: true },
  }),
);

const SHELL_PAGE = '/no-such-page';

afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
});

function setup(search: string) {
  window.history.replaceState(null, '', `/${search}`);
  return renderRoutes(buildRoutes(false), {
    services: createTestServices(),
    layout: createFakeLayoutController('expanded'),
    initialEntries: [SHELL_PAGE],
  });
}

describe('shell intro', () => {
  it('plays with ?intro: the splash over the shell; a key skips it', async () => {
    const { container } = setup('?intro');
    await screen.findByRole('heading', { level: 1, name: t('shell.notFound.title') });
    expect(container.querySelector('[data-ui="intro-sequence"]')).not.toBeNull();
    expect(container.querySelector('[data-ui="intro-splash"]')).not.toBeNull();
    // The nav is there (and usable) under the splash.
    expect(screen.getByRole('navigation', { name: t('shell.primaryNav') })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(container.querySelector('[data-ui="intro-splash"]')).toBeNull();
    // The shell stays mounted under it.
    expect(screen.getByRole('navigation', { name: t('shell.primaryNav') })).toBeInTheDocument();
  });

  it('renders the plain shell without ?intro (dev and e2e builds never play it unasked)', async () => {
    const { container } = setup('');
    await screen.findByRole('heading', { level: 1, name: t('shell.notFound.title') });
    expect(container.querySelector('[data-ui="intro-sequence"]')).toBeNull();
  });
});

describe('brand moments', () => {
  it('the not-found page shows the watcher, looking around once', async () => {
    const { container } = setup('');
    await screen.findByRole('heading', { level: 1, name: t('shell.notFound.title') });
    expect(container.querySelector('svg[data-ui="watcher"]')).toHaveAttribute('data-motion', 'once');
  });
});
