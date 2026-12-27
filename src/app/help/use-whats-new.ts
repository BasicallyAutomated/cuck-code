/**
 * What's new for the components that show it (capability `help.whatsNew`): the release notes (./queries.ts) and
 * which of them are unread: the person's record in a build with people (./whats-new-account.ts), else the device's
 * (./whats-new-state.ts). The changelog is only fetched once there can be something unread (the app is newer than
 * the last release read) or when asked (`load`: the dialog), so a normal start never loads it.
 */
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { useMemo } from 'react';
import { compareVersions } from '../../lib/help-content.ts';
import { useServices } from '../services.ts';
import { changelogQuery, type Release } from './queries.ts';
import { useWhatsNewStore, type WhatsNewStore } from './whats-new-account.ts';
import { unreadVersions } from './whats-new-state.ts';

export interface WhatsNew extends WhatsNewStore {
  readonly releases: readonly Release[] | undefined;
  /** Unread versions (empty while unknown). */
  readonly unread: readonly string[];
  readonly query: UseQueryResult<readonly Release[]>;
}

const NONE: readonly string[] = [];

export function useWhatsNew({ load = false, appVersion = __APP_VERSION__ } = {}): WhatsNew {
  const { api } = useServices();
  const store = useWhatsNewStore(appVersion);
  const { state } = store;
  const behind = state.seen !== null && compareVersions(appVersion, state.seen) > 0;
  const query = useQuery({ ...changelogQuery(api), enabled: load || behind });
  const releases = query.data;
  const unread = useMemo(
    () =>
      releases === undefined
        ? NONE
        : unreadVersions(
            releases.map((release) => release.version),
            state,
            appVersion,
          ),
    [releases, state, appVersion],
  );
  return { ...store, releases, unread, query };
}
