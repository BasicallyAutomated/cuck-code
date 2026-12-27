/**
 * The Code tab home's server state (src/api/contract/code-home.ts): the person's folders of projects (project groups),
 * each project card's activity, and the pins of every kind. Light: no React, no copy.
 *
 * The pins list falls back to the older pinned-sessions endpoint when the server does not have `listCodePins` yet (an
 * app server older than this client: the hub build can talk to one), so its session pins still show.
 */
import { queryOptions } from '@tanstack/react-query';
import type { CodePin, CodePinList, ListPinnedCodeSessionsResult } from '../../../../api/contract/index.ts';
import type { ApiClient } from '../../../../api/index.ts';
import { CODE_QUERY_KEY } from '../../../../app/code/projects.ts';
import { toApiErrorBody } from '../../../../app/shell/index.ts';

/** The person's folders, by name. */
export const PROJECT_GROUPS_QUERY_KEY = [...CODE_QUERY_KEY, 'project-groups'] as const;
export function projectGroupsQuery(api: ApiClient) {
  return queryOptions({
    queryKey: PROJECT_GROUPS_QUERY_KEY,
    queryFn: ({ signal }) => api.listCodeProjectGroups({ signal }),
  });
}

/** How often the cards' running and waiting counts are read again while the home is open. */
export const ACTIVITY_REFRESH_MS = 30_000;

export const PROJECT_ACTIVITY_QUERY_KEY = [...CODE_QUERY_KEY, 'project-activity'] as const;
export function projectActivityQuery(api: ApiClient) {
  return queryOptions({
    queryKey: PROJECT_ACTIVITY_QUERY_KEY,
    queryFn: ({ signal }) => api.listCodeProjectActivity({ signal }),
    refetchInterval: ACTIVITY_REFRESH_MS,
  });
}

/** Session pins from the older endpoint, as pins (the newest pin first, as it lists them). */
export function pinsFromSessions(result: ListPinnedCodeSessionsResult): CodePinList {
  return {
    pins: result.sessions.map(({ session, projectName }): CodePin => ({
      kind: 'session',
      pinnedAt: session.pinnedAt ?? session.updatedAt,
      session,
      projectName,
    })),
  };
}

/** Every pin of the person, the newest first. */
export const PINS_QUERY_KEY = [...CODE_QUERY_KEY, 'pins'] as const;
export function pinsQuery(api: ApiClient) {
  return queryOptions({
    queryKey: PINS_QUERY_KEY,
    queryFn: async ({ signal }): Promise<CodePinList> => {
      try {
        return await api.listCodePins({ signal });
      } catch (error) {
        if (toApiErrorBody(error).code !== 'not_found') throw error;
        return pinsFromSessions(await api.listPinnedCodeSessions({ signal }));
      }
    },
  });
}
