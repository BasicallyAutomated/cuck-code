/**
 * Off state of the mascot switches (config/capabilities.ts): with `mascot.intro: 'off'` even `?intro` plays nothing
 * (no sequence, no splash), and with `mascot.moments` off the not-found page draws its static
 * illustration, no watcher.
 */
import { cleanup, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildRoutes } from '../../../src/app/router.tsx';
import { t } from '../../../src/copy/index.ts';
import { createTestServices, createFakeLayoutController, renderRoutes } from './harness.tsx';

vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, {
    mascot: { intro: 'off', moments: false },
  }),
);

afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
});

describe('mascot switched off', () => {
  it('plays no intro and draws no watcher on the not-found page', async () => {
    window.history.replaceState(null, '', '/?intro');
    const { container } = renderRoutes(buildRoutes(false), {
      services: createTestServices(),
      layout: createFakeLayoutController('expanded'),
      initialEntries: ['/no-such-page'],
    });
    await screen.findByRole('heading', { level: 1, name: t('shell.notFound.title') });
    expect(container.querySelector('[data-ui="intro-sequence"]')).toBeNull();
    expect(container.querySelector('[data-ui="intro-splash"]')).toBeNull();
    expect(container.querySelector('[data-ui="watcher"]')).toBeNull();
    expect(container.querySelector('[data-ui="illustration"]')).not.toBeNull();
  });
});
