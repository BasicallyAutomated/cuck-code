/**
 * Remote feature flags (capability `flags.remote`; the catalog and defaults: config/flags.ts). The server evaluates
 * every flag for the signed-in user and their workspace (rollouts, allowlists, experiments) and answers the values.
 * A flag the server does not know keeps its default; a name the app does not know is ignored, so either side can
 * add flags first.
 */
import type { Id } from './common.ts';
import { defineApi, endpoint, type RequestOptions } from './define.ts';

export interface FlagValues {
  /** Flag name → on/off for this user. */
  readonly flags: Readonly<Record<string, boolean>>;
  /** Who the values were evaluated for (diagnostics in the Lab; `null` when signed out or without workspaces). */
  readonly subject: { readonly userId: Id | null; readonly workspaceId: Id | null };
}

export const flagsApi = defineApi({
  endpoints: {
    getFlags: endpoint.get('/v1/flags').returns<FlagValues>(),
  },
  client: ({ request }) => ({
    getFlags: (options?: RequestOptions) => request('getFlags', {}, options),
  }),
});
