/**
 * The dependency watch over the API (A5.12; DESIGN.md › Harness ideas › Working unattended 13): one automation per
 * project, run on the project's schedule (A5.5). It reads the lockfile, asks the advisory and release feeds, and opens
 * ONE upgrade branch for the changes. The branch is offered only after it passes the project's definition of done; a
 * failing one is held with the reason. The server is server/features/dependency-watch.
 */
import type { Id, IsoTimestamp } from './common.ts';
import { defineApi, endpoint, type RequestOptions } from './define.ts';

export interface CodeDependencyChange {
  readonly name: string;
  readonly from: string;
  readonly to: string;
  readonly reason: 'advisory' | 'release';
  readonly advisories: readonly string[];
}

export interface CodeDependencyOffer {
  readonly id: Id;
  readonly projectId: Id;
  readonly branch: string;
  /** `offered`: it passed the definition of done; `held`: it did not (`message` says why). */
  readonly state: 'offered' | 'held';
  readonly changes: readonly CodeDependencyChange[];
  readonly message: string | null;
  readonly definitionVersion: number | null;
  readonly createdAt: IsoTimestamp;
}

export interface CodeDependencyWatch {
  readonly projectId: Id;
  /** The watch's schedule (null: the watch is off). */
  readonly scheduleId: Id | null;
  readonly cron: string | null;
  readonly lastRunAt: IsoTimestamp | null;
  /** The newest first. */
  readonly offers: readonly CodeDependencyOffer[];
}

export interface SetCodeDependencyWatchRequest {
  readonly on: boolean;
  /** Five cron fields (default: 06:00 UTC every day). */
  readonly cron?: string;
}

export const dependencyWatchApi = defineApi({
  endpoints: {
    getCodeDependencyWatch: endpoint
      .get('/v1/code/projects/:projectId/dependency-watch')
      .returns<CodeDependencyWatch>(),
    setCodeDependencyWatch: endpoint
      .put('/v1/code/projects/:projectId/dependency-watch')
      .body<SetCodeDependencyWatchRequest>()
      .returns<CodeDependencyWatch>(),
    runCodeDependencyWatch: endpoint
      .post('/v1/code/projects/:projectId/dependency-watch/run')
      .returns<CodeDependencyWatch>(),
    // @gen:endpoints
  },
  client: ({ request }) => ({
    getCodeDependencyWatch: (projectId: Id, options?: RequestOptions) =>
      request('getCodeDependencyWatch', { path: { projectId } }, options),
    setCodeDependencyWatch: (projectId: Id, body: SetCodeDependencyWatchRequest, options?: RequestOptions) =>
      request('setCodeDependencyWatch', { path: { projectId }, body }, options),
    /** Checks now (the same run the schedule makes). */
    runCodeDependencyWatch: (projectId: Id, options?: RequestOptions) =>
      request('runCodeDependencyWatch', { path: { projectId } }, options),
    // @gen:client
  }),
});
