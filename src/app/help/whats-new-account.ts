/**
 * What's new, read and unread, follows the person (accounts phase 6, 2026-12-01). In a build with people
 * (../shell/account/account-choice.ts › ACCOUNTS_ON) and with `help.whatsNew` on, the record is the signed-in person's,
 * in their account (GET/PATCH /v1/settings/whats-new: the engine's user_settings row), so each person sees a release's
 * notes once, on whichever device they open first, and a second person of the same device still sees them.
 *  - Until the person and their record are read, nothing is unread and nothing opens by itself (`known: false`).
 *  - The record here (`settledState`): the account's, with this device's copy of theirs where that is newer (changed
 *    while the account could not be read). An account with nothing takes their copy, else what this device held
 *    before (./whats-new-state.ts: the migration); still nothing: the running version counts as read (a first
 *    start). The host writes it up once (`settle`).
 *  - Every change goes to their copy on this device and to the account (the engine keeps the newer version of each
 *    field). The device's own record is no longer written: it stays as it was for the next person's first read.
 *  - When the account can't be read (offline, a backend without it): their copy, else the device's; changes go to
 *    their copy (and are still sent), and up with the next read.
 * A build without people, `help.whatsNew` off, or no one signed in: the device's record alone, as before.
 */
import { useQuery, type QueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';
import { CAPABILITIES } from '../../../config/capabilities.ts';
import type { WhatsNewSettings, WhatsNewSettingsPatch } from '../../api/contract/index.ts';
import { newerVersion } from '../../lib/help-content.ts';
import { useServices } from '../services.ts';
import { ACCOUNTS_ON } from '../shell/account/account-choice.ts';
import { localPersonQuery } from '../shell/account/local-person.ts';
import {
  initializeWhatsNew,
  markAutoOpened,
  markReadUpTo,
  useWhatsNewCopy,
  useWhatsNewState,
  writeWhatsNewCopy,
  type WhatsNewState,
} from './whats-new-state.ts';

export interface WhatsNewStore {
  readonly state: WhatsNewState;
  /** False while the person or their record is still being read: nothing is unread and nothing opens yet. */
  readonly known: boolean;
  /** Marks every release up to `version` as read (never moves backwards). */
  readonly markReadUpTo: (version: string) => void;
  readonly markAutoOpened: (appVersion: string) => void;
  /** Records what this start settled on (the first start, the account's first read); the host calls it. */
  readonly settle: () => void;
}

const NOTHING: WhatsNewState = { seen: null, autoOpened: null };
const ignore = () => undefined;
const UNKNOWN: WhatsNewStore = {
  state: NOTHING,
  known: false,
  markReadUpTo: ignore,
  markAutoOpened: ignore,
  settle: ignore,
};

const same = (a: WhatsNewState, b: WhatsNewState): boolean => a.seen === b.seen && a.autoOpened === b.autoOpened;

/** Each field's newer version. */
export const newerState = (a: WhatsNewState, b: WhatsNewState | null): WhatsNewState =>
  b === null ? a : { seen: newerVersion(a.seen, b.seen), autoOpened: newerVersion(a.autoOpened, b.autoOpened) };

/** The person's record on this device, from their account's, this device's copy of theirs and the device's own. */
export function settledState(
  account: WhatsNewState,
  copy: WhatsNewState | null,
  device: WhatsNewState,
  appVersion: string,
): WhatsNewState {
  const empty = same(account, NOTHING);
  const merged = newerState(empty && copy === null ? device : account, copy);
  return merged.seen === null ? { ...merged, seen: appVersion } : merged;
}

const stateOf = (settings: WhatsNewSettings): WhatsNewState => ({
  seen: settings.seenVersion,
  autoOpened: settings.autoOpenedVersion,
});

const patchOf = (state: WhatsNewState): WhatsNewSettingsPatch => ({
  ...(state.seen === null ? {} : { seenVersion: state.seen }),
  ...(state.autoOpened === null ? {} : { autoOpenedVersion: state.autoOpened }),
});

/** The person's record in the query cache (their id in the key: two people of a device never share it). */
export const whatsNewAccountKey = (personId: string) => ['help', 'whatsNew', 'account', personId] as const;

function useDeviceStore(appVersion: string): WhatsNewStore {
  const state = useWhatsNewState();
  return useMemo(
    () => ({
      state,
      known: true,
      markReadUpTo,
      markAutoOpened,
      settle: () => {
        initializeWhatsNew(appVersion);
      },
    }),
    [state, appVersion],
  );
}

/** What each app (its query client) last wrote up as settled, so one still on its way is not sent twice. */
const settledSent = new WeakMap<QueryClient, string>();

function useAccountStore(appVersion: string): WhatsNewStore {
  const { api, queryClient } = useServices();
  const person = useQuery(localPersonQuery(api));
  const personId = person.data?.id ?? null;
  const account = useQuery({
    queryKey: whatsNewAccountKey(personId ?? ''),
    queryFn: ({ signal }) => api.getWhatsNewSettings({ signal }),
    enabled: personId !== null,
    staleTime: Number.POSITIVE_INFINITY,
  });
  const device = useWhatsNewState();
  const copy = useWhatsNewCopy(personId);
  const deviceStore = useDeviceStore(appVersion);
  const { data, isPending } = account;

  const store = useMemo((): WhatsNewStore | null => {
    if (personId === null || isPending) return null;
    const held = data === undefined ? null : stateOf(data);
    // Unreadable: their copy, else the device's (nothing is settled until the account answers).
    const state = held === null ? (copy ?? device) : settledState(held, copy, device, appVersion);
    const send = (next: WhatsNewState) => {
      api
        .updateWhatsNewSettings(patchOf(next))
        .then((answer) => queryClient.setQueryData(whatsNewAccountKey(personId), answer), ignore);
    };
    const record = (next: WhatsNewState) => {
      if (same(next, state)) return;
      writeWhatsNewCopy(personId, next);
      send(next);
    };
    return {
      state,
      known: true,
      markReadUpTo: (version) => {
        record({ ...state, seen: newerVersion(state.seen, version) });
      },
      markAutoOpened: (version) => {
        record({ ...state, autoOpened: version });
      },
      settle: () => {
        if (held === null) return;
        if (copy === null || !same(copy, state)) writeWhatsNewCopy(personId, state);
        const key = `${personId} ${String(state.seen)} ${String(state.autoOpened)}`;
        if (same(held, state) || settledSent.get(queryClient) === key) return;
        settledSent.set(queryClient, key);
        send(state);
      },
    };
  }, [personId, isPending, data, copy, device, appVersion, api, queryClient]);

  if (person.isPending) return UNKNOWN;
  if (personId === null) return deviceStore;
  return store ?? UNKNOWN;
}

/** Whether this build keeps What's new in the person's account. */
export const WHATS_NEW_IN_ACCOUNT: boolean = ACCOUNTS_ON && CAPABILITIES.help.whatsNew;

/** What's new's record for the components that show it (./use-whats-new.ts). */
export const useWhatsNewStore: (appVersion: string) => WhatsNewStore = WHATS_NEW_IN_ACCOUNT
  ? useAccountStore
  : useDeviceStore;
