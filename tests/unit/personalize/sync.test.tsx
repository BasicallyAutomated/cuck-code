/**
 * The display choices' account sync (capability `personalize.sync`; src/app/personalize/sync.ts): the newer side wins
 * at start, and every change the person makes is PATCHed.
 */
import { cleanup, render } from '@testing-library/react';
import { act, useEffect } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_PERSONALIZATION } from '../../../config/personalize.ts';
import { STORAGE_KEYS } from '../../../config/storage-keys.ts';
import type { DisplayPreferences, DisplayPreferencesPatch } from '../../../src/api/contract/index.ts';
import { PersonalizeSync } from '../../../src/app/personalize/sync.ts';
import { useThemeServices } from '../../../src/theme/index.ts';
import type { PersonalizeController } from '../../../src/theme/index.ts';
import {
  createFakeApi,
  createFakePlatform,
  createMemoryStorage,
  createTestServices,
  TestProviders,
} from '../shell/harness.tsx';

vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, {
    personalize: { accessibility: true, themes: true, sync: true },
  }),
);

afterEach(cleanup);

let controller: PersonalizeController | null = null;
function Capture() {
  const { personalize } = useThemeServices();
  useEffect(() => {
    controller = personalize;
  }, [personalize]);
  return null;
}

function renderSync(server: DisplayPreferences, stored?: Record<string, unknown>) {
  const update = vi.fn((patch: DisplayPreferencesPatch) =>
    Promise.resolve({ ...server, ...patch, updatedAt: '2026-10-17T12:00:00.000Z' } as DisplayPreferences),
  );
  const storage = createMemoryStorage(
    stored === undefined ? {} : { [STORAGE_KEYS.personalize]: JSON.stringify(stored) },
  );
  const services = createTestServices({
    platform: createFakePlatform({}, storage),
    api: createFakeApi({ getDisplayPreferences: () => Promise.resolve(server), updateDisplayPreferences: update }),
  });
  render(
    <TestProviders services={services}>
      <Capture />
      <PersonalizeSync />
    </TestProviders>,
  );
  return { update };
}

const SERVER: DisplayPreferences = {
  ...DEFAULT_PERSONALIZATION,
  textSize: 'larger',
  updatedAt: '2026-10-10T00:00:00.000Z',
};

describe('personalize sync', () => {
  it("takes the account's record when the device has no newer change", async () => {
    const { update } = renderSync(SERVER);
    await vi.waitFor(() => {
      expect(controller?.get().textSize).toBe('larger');
    });
    expect(update).not.toHaveBeenCalled();
  });

  it("pushes the device's choices when they changed after the account's record", async () => {
    const { update } = renderSync(SERVER, { textSize: 'large', changedAt: '2026-10-16T00:00:00.000Z' });
    await vi.waitFor(() => {
      expect(update).toHaveBeenCalledWith(expect.objectContaining({ textSize: 'large' }));
    });
    expect(controller?.get().textSize).toBe('large');
  });

  it('PATCHes what the person changes', async () => {
    const { update } = renderSync({ ...SERVER, updatedAt: null });
    await vi.waitFor(() => {
      expect(controller).not.toBeNull();
    });
    act(() => {
      controller?.set({ underlineLinks: true });
    });
    await vi.waitFor(() => {
      expect(update).toHaveBeenCalledWith({ underlineLinks: true });
    });
  });
});
