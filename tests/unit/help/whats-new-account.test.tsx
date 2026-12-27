/**
 * What's new follows the person (accounts phase 6, src/app/help/whats-new-account.ts): in a build with people the
 * record is the account's (GET/PATCH /v1/settings/whats-new, here a fake engine that keeps one record per person and the
 * newer version of each field, as server/features/settings does). Each person sees the update's notes once, on
 * whichever device they open first; a second person of the same device still sees them; the device's own record is
 * taken up by an account with nothing yet, and stands in (as the person's copy) when the account can't be read.
 *
 * A "device" is this test's localStorage (what the app wrote there, and the store's cache of it); a second device is a
 * cleared one. The app's version is __APP_VERSION__ and its notes CHANGELOG.md's (the local source), loaded up front so
 * the host decides at once (no notes to wait for).
 */
import { QueryClient } from '@tanstack/react-query';
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { STORAGE_KEYS } from '../../../config/storage-keys.ts';
import type { Session, WhatsNewSettings, WhatsNewSettingsPatch } from '../../../src/api/contract/index.ts';
import { HelpHost } from '../../../src/app/help/HelpHost.tsx';
import { changelogQuery } from '../../../src/app/help/queries.ts';
import { useWhatsNew } from '../../../src/app/help/use-whats-new.ts';
import { settledState } from '../../../src/app/help/whats-new-account.ts';
import { resetWhatsNewCache } from '../../../src/app/help/whats-new-state.ts';
import { t } from '../../../src/copy/index.ts';
import { newerVersion } from '../../../src/lib/help-content.ts';
import { readVersioned } from '../../../src/lib/storage.ts';
import { fakeApi, refusal } from '../accounts/harness.tsx';
import { createFakeLayoutController, createTestServices, renderRoutes } from '../shell/harness.tsx';

vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, {
    help: { center: true, contextual: true, feedback: true, feedbackScreenshot: true, whatsNew: true },
    code: { enabled: true, localMode: true },
  }),
);

const APP = __APP_VERSION__;
const NOTHING: WhatsNewSettings = { seenVersion: null, autoOpenedVersion: null };
const READ: WhatsNewSettings = { seenVersion: APP, autoOpenedVersion: APP };

interface Device {
  readonly seen: string | null;
  readonly autoOpened: string | null;
}
/** A device whose record (from before people) says it last read the notes before this version. */
const BEFORE_THE_UPDATE: Device = { seen: '0.0.0', autoOpened: null };

function deviceSays(record: Device): void {
  localStorage.setItem(STORAGE_KEYS.whatsNewSeen, JSON.stringify({ v: 1, data: record }));
  resetWhatsNewCache();
}
const deviceRecord = () =>
  readVersioned(STORAGE_KEYS.whatsNewSeen, { version: 1, fallback: null, validate: (_): _ is Device => true });
const copies = () =>
  readVersioned(STORAGE_KEYS.whatsNewPeople, { version: 1, fallback: [], validate: (_): _ is unknown[] => true });

/** Another device: nothing of this one's storage. */
function anotherDevice(record: Device): void {
  localStorage.clear();
  deviceSays(record);
}

const sessionOf = (id: string): Session => ({
  user: { id, displayName: id, email: `${id}@example.com`, emailVerified: true, admin: false },
  expiresAt: '2026-12-31T00:00:00.000Z',
});

/** The engine: one record per person, each field keeping its newer version. */
function fakeEngine() {
  const records = new Map<string, WhatsNewSettings>();
  let reachable = true;
  const recordOf = (id: string) => records.get(id) ?? NOTHING;
  return {
    recordOf,
    set reachable(value: boolean) {
      reachable = value;
    },
    seed(id: string, record: WhatsNewSettings) {
      records.set(id, record);
    },
    /** The ApiClient of the app signed in as `id`. */
    as(id: string) {
      return fakeApi({
        getSession: () => Promise.resolve(sessionOf(id)),
        getWhatsNewSettings: () => (reachable ? Promise.resolve(recordOf(id)) : Promise.reject(refusal('unavailable'))),
        updateWhatsNewSettings: (patch: WhatsNewSettingsPatch) => {
          if (!reachable) return Promise.reject(refusal('unavailable'));
          const held = recordOf(id);
          const next = {
            seenVersion: newerVersion(held.seenVersion, patch.seenVersion),
            autoOpenedVersion: newerVersion(held.autoOpenedVersion, patch.autoOpenedVersion),
          };
          records.set(id, next);
          return Promise.resolve(next);
        },
      });
    },
  };
}

/** What the store says (a probe beside the host): unknown until the person's record is read. */
function Probe() {
  const { known, unread } = useWhatsNew();
  return <p>{known ? `known; unread: ${unread.join(',') || 'none'}` : 'unknown'}</p>;
}

/** The app on this device as the engine's `id`: the host and the probe, the notes loaded. */
async function open(engine: ReturnType<typeof fakeEngine>, id: string) {
  const { api, spies } = engine.as(id);
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  await queryClient.query(changelogQuery(api));
  const { router } = renderRoutes(
    [
      {
        path: '/',
        Component: () => (
          <>
            <HelpHost />
            <Probe />
          </>
        ),
      },
    ],
    {
      services: createTestServices({ api, queryClient }),
      layout: createFakeLayoutController('expanded'),
      initialEntries: ['/'],
    },
  );
  await screen.findByText(/^known/);
  return { spies, router };
}

const whatsNew = () => screen.queryByRole('dialog', { name: t('help.whatsNew.title') });

/** It opened by itself: read it, close it (Escape), and leave the app. */
async function seesItOnce(engine: ReturnType<typeof fakeEngine>, id: string): Promise<void> {
  const { router } = await open(engine, id);
  expect(await screen.findByRole('dialog', { name: t('help.whatsNew.title') })).toBeInTheDocument();
  await userEvent.keyboard('{Escape}');
  await waitFor(() => {
    expect(router.state.location.search).toBe('');
  });
  await waitFor(() => {
    expect(engine.recordOf(id)).toEqual(READ);
  });
  cleanup();
}

/** Nothing opened by itself, and nothing is unread. */
async function seesNothing(engine: ReturnType<typeof fakeEngine>, id: string) {
  const opened = await open(engine, id);
  expect(screen.getByText('known; unread: none')).toBeInTheDocument();
  expect(opened.router.state.location.search).toBe('');
  expect(whatsNew()).toBeNull();
  return opened;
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

describe("What's new in the account", () => {
  it('two people on one device: each sees the update once', async () => {
    const engine = fakeEngine();
    deviceSays(BEFORE_THE_UPDATE);

    await seesItOnce(engine, 'ann');
    cleanup();
    await seesNothing(engine, 'ann');
    cleanup();

    // Bea on the same device: hers is her own.
    await seesItOnce(engine, 'bea');
    cleanup();
    await seesNothing(engine, 'bea');
    // The device's own record is left as it was (the next person's first read).
    expect(deviceRecord()).toEqual(BEFORE_THE_UPDATE);
  });

  it('one person on two devices: once, on the first', async () => {
    const engine = fakeEngine();
    deviceSays(BEFORE_THE_UPDATE);
    await seesItOnce(engine, 'ann');

    anotherDevice(BEFORE_THE_UPDATE);
    const { spies } = await seesNothing(engine, 'ann');
    // The account was ahead: nothing to write up.
    expect(spies.updateWhatsNewSettings).not.toHaveBeenCalled();
    expect(engine.recordOf('ann')).toEqual(READ);
  });

  it("the account can't be read: the device's record stands in, the person's copy keeps it, and goes up later", async () => {
    const engine = fakeEngine();
    engine.reachable = false;
    deviceSays(BEFORE_THE_UPDATE);
    const { router } = await open(engine, 'ann');
    expect(await screen.findByRole('dialog', { name: t('help.whatsNew.title') })).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => {
      expect(router.state.location.search).toBe('');
    });
    expect(copies()).toEqual([{ personId: 'ann', seen: APP, autoOpened: APP }]);
    expect(deviceRecord()).toEqual(BEFORE_THE_UPDATE);
    cleanup();

    // Still unreadable: the copy, so not again.
    await seesNothing(engine, 'ann');
    cleanup();

    // Readable again, with nothing in it: the copy goes up, and nothing opens.
    engine.reachable = true;
    await seesNothing(engine, 'ann');
    await waitFor(() => {
      expect(engine.recordOf('ann')).toEqual(READ);
    });
  });

  it('migration: an account with nothing takes up what the device says, seen for this version', async () => {
    const engine = fakeEngine();
    deviceSays({ seen: APP, autoOpened: APP });
    const { spies } = await seesNothing(engine, 'ann');
    await waitFor(() => {
      expect(engine.recordOf('ann')).toEqual(READ);
    });
    expect(spies.updateWhatsNewSettings).toHaveBeenCalledWith({ seenVersion: APP, autoOpenedVersion: APP });
  });

  it("an account with a record is not overwritten by the device's", async () => {
    const engine = fakeEngine();
    engine.seed('ann', READ);
    deviceSays(BEFORE_THE_UPDATE);
    const { spies } = await seesNothing(engine, 'ann');
    expect(spies.updateWhatsNewSettings).not.toHaveBeenCalled();
    expect(engine.recordOf('ann')).toEqual(READ);
  });

  it('a first start with nothing anywhere: the running version counts as read, in the account', async () => {
    const engine = fakeEngine();
    await seesNothing(engine, 'ann');
    await waitFor(() => {
      expect(engine.recordOf('ann')).toEqual({ seenVersion: APP, autoOpenedVersion: null });
    });
    expect(deviceRecord()).toBeNull();
  });

  it('nothing is unread and nothing opens until the record is read', async () => {
    const engine = fakeEngine();
    deviceSays(BEFORE_THE_UPDATE);
    const { api } = engine.as('ann');
    const held = fakeApi({
      getSession: () => api.getSession(),
      getWhatsNewSettings: () => new Promise<WhatsNewSettings>(() => undefined),
    });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await queryClient.query(changelogQuery(held.api));
    const { router } = renderRoutes(
      [
        {
          path: '/',
          Component: () => (
            <>
              <HelpHost />
              <Probe />
            </>
          ),
        },
      ],
      {
        services: createTestServices({ api: held.api, queryClient }),
        layout: createFakeLayoutController('expanded'),
      },
    );
    await waitFor(() => {
      expect(held.spies.getWhatsNewSettings).toHaveBeenCalled();
    });
    expect(screen.getByText('unknown')).toBeInTheDocument();
    expect(router.state.location.search).toBe('');
  });
});

describe('settledState', () => {
  const device = { seen: '1.0.0', autoOpened: null };
  it('the account, with the copy where newer; an empty account takes the copy, else the device; else the app', () => {
    const account = { seen: '1.2.0', autoOpened: '1.1.0' };
    expect(settledState(account, null, device, '1.3.0')).toEqual(account);
    expect(settledState(account, { seen: '1.1.0', autoOpened: '1.3.0' }, device, '1.3.0')).toEqual({
      seen: '1.2.0',
      autoOpened: '1.3.0',
    });
    const empty = { seen: null, autoOpened: null };
    expect(settledState(empty, { seen: '1.1.0', autoOpened: null }, device, '1.3.0')).toEqual({
      seen: '1.1.0',
      autoOpened: null,
    });
    expect(settledState(empty, null, device, '1.3.0')).toEqual(device);
    expect(settledState(empty, null, empty, '1.3.0')).toEqual({ seen: '1.3.0', autoOpened: null });
  });
});
