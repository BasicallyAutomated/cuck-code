/**
 * What's new in a build without people (capability `code.localMode` off: ../../../src/app/shell/account/account-choice.ts
 * › ACCOUNTS_ON): the device's record alone, as before accounts phase 6. It opens once after an update and is then
 * read on this device; no session or account request is made, and no person's copy is written.
 */
import { QueryClient } from '@tanstack/react-query';
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { STORAGE_KEYS } from '../../../config/storage-keys.ts';
import { HelpHost } from '../../../src/app/help/HelpHost.tsx';
import { changelogQuery } from '../../../src/app/help/queries.ts';
import { WHATS_NEW_IN_ACCOUNT } from '../../../src/app/help/whats-new-account.ts';
import { resetWhatsNewCache } from '../../../src/app/help/whats-new-state.ts';
import { t } from '../../../src/copy/index.ts';
import { readVersioned } from '../../../src/lib/storage.ts';
import { fakeApi } from '../accounts/harness.tsx';
import { createFakeLayoutController, createTestServices, renderRoutes } from '../shell/harness.tsx';

vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, {
    help: { center: true, contextual: true, feedback: true, feedbackScreenshot: true, whatsNew: true },
    code: { enabled: true, localMode: false },
  }),
);

const APP = __APP_VERSION__;
interface Device {
  readonly seen: string | null;
  readonly autoOpened: string | null;
}
const deviceRecord = () =>
  readVersioned(STORAGE_KEYS.whatsNewSeen, { version: 1, fallback: null, validate: (_): _ is Device => true });

const fail = () => Promise.reject(new Error('a build without people asks no account'));

async function open() {
  const { api, spies } = fakeApi({ getSession: fail, getWhatsNewSettings: fail, updateWhatsNewSettings: fail });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await queryClient.query(changelogQuery(api));
  const { router } = renderRoutes([{ path: '/', Component: HelpHost }], {
    services: createTestServices({ api, queryClient }),
    layout: createFakeLayoutController('expanded'),
  });
  return { spies, router };
}

beforeEach(() => {
  localStorage.clear();
  resetWhatsNewCache();
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  resetWhatsNewCache();
});

describe("What's new without people", () => {
  it("keeps the device's record: once after an update, then read here, with no account request", async () => {
    expect(WHATS_NEW_IN_ACCOUNT).toBe(false);
    localStorage.setItem(
      STORAGE_KEYS.whatsNewSeen,
      JSON.stringify({ v: 1, data: { seen: '0.0.0', autoOpened: null } }),
    );
    const first = await open();
    expect(await screen.findByRole('dialog', { name: t('help.whatsNew.title') })).toBeInTheDocument();
    expect(deviceRecord()).toEqual({ seen: '0.0.0', autoOpened: APP });
    await userEvent.keyboard('{Escape}');
    await waitFor(() => {
      expect(first.router.state.location.search).toBe('');
    });
    expect(deviceRecord()).toEqual({ seen: APP, autoOpened: APP });
    cleanup();

    const again = await open();
    expect(again.router.state.location.search).toBe('');
    expect(screen.queryByRole('dialog')).toBeNull();
    for (const spies of [first.spies, again.spies]) {
      expect(spies.getSession).not.toHaveBeenCalled();
      expect(spies.getWhatsNewSettings).not.toHaveBeenCalled();
      expect(spies.updateWhatsNewSettings).not.toHaveBeenCalled();
    }
    expect(localStorage.getItem(STORAGE_KEYS.whatsNewPeople)).toBeNull();
  });

  it('a first start counts the running version as read, on the device', async () => {
    const { spies } = await open();
    await waitFor(() => {
      expect(deviceRecord()).toEqual({ seen: APP, autoOpened: null });
    });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(spies.getWhatsNewSettings).not.toHaveBeenCalled();
  });
});
