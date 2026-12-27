/**
 * A project's online repositories: Git repositories on GitHub, GitLab or any https host that the project takes changes
 * from and sends its own to. A project may name several, so a person's own copy and the original it was made from each
 * have a place: the original's new version is merged into the person's work, and the result goes to their copy.
 *
 * Nothing here moves by itself. Checking fetches and changes no file. A merge that would meet a conflict changes no
 * file either: it answers the files, and the fetched commits stay in the project's repository at `ref`, so a session
 * can do that merge without the network. A push never forces.
 */
import type { Id, IsoTimestamp } from './common.ts';
import { defineApi, endpoint, type RequestOptions } from './define.ts';

export interface OnlineRepoCommit {
  readonly sha: string;
  readonly title: string;
  readonly at: IsoTimestamp;
}

export interface OnlineRepo {
  readonly id: Id;
  readonly name: string;
  readonly url: string;
  /** The branch there that is compared, merged from and pushed to. */
  readonly branch: string;
  /** The project secret that signs in, by name (its value is never read back). Null: a public repository, read only. */
  readonly credentialSecret: string | null;
  /** When it was last fetched; null: never, and then the rest says nothing yet. */
  readonly checkedAt: IsoTimestamp | null;
  /** The fetched branch in the project's own repository (`refs/remotes/…`). */
  readonly ref: string;
  /** Commits there that the project does not have, and the project's that are not there; null before the first check. */
  readonly incoming: number | null;
  readonly outgoing: number | null;
  /** The newest incoming commits, at most 20. */
  readonly commits: readonly OnlineRepoCommit[];
  /** The files a merge would stop on now, at most 200. */
  readonly conflicts: readonly string[];
  /** The two share no history (the project was made from a zip of it, say), so git cannot merge them. */
  readonly unrelated: boolean;
}

/** What GET /v1/code/projects/:projectId/online-repos answers. */
export interface OnlineReposData {
  readonly repos: readonly OnlineRepo[];
  /** The project's current branch; null when it has no repository or no commit yet. */
  readonly branch: string | null;
}

export interface CreateOnlineRepoRequest {
  readonly name: string;
  /** https, with no user name or password in it. */
  readonly url: string;
  readonly branch: string;
  readonly credentialSecret: string | null;
}

/**
 * `merged`: its commits are in the project's branch now. `up-to-date`: there were none. `conflicts`: both sides
 * changed the same lines (`repo.conflicts`). `unsaved`: files the merge changes have uncommitted changes (`files`).
 * Only `merged` changed anything.
 */
export type OnlineRepoMergeOutcome = 'merged' | 'up-to-date' | 'conflicts' | 'unsaved';

export interface OnlineRepoMergeResult {
  readonly outcome: OnlineRepoMergeOutcome;
  readonly files: readonly string[];
  readonly repo: OnlineRepo;
}

export interface OnlineRepoRemoved {
  readonly removed: true;
}

// @gen:types

const BASE = '/v1/code/projects/:projectId/online-repos';

export const onlineReposApi = defineApi({
  endpoints: {
    listOnlineRepos: endpoint.get(BASE).returns<OnlineReposData>(),
    createOnlineRepo: endpoint.post(BASE).body<CreateOnlineRepoRequest>().returns<OnlineRepo>(),
    checkOnlineRepo: endpoint.post(`${BASE}/:repoId/check`).returns<OnlineRepo>(),
    mergeOnlineRepo: endpoint.post(`${BASE}/:repoId/merge`).returns<OnlineRepoMergeResult>(),
    pushOnlineRepo: endpoint.post(`${BASE}/:repoId/push`).returns<OnlineRepo>(),
    removeOnlineRepo: endpoint.delete(`${BASE}/:repoId`).returns<OnlineRepoRemoved>(),
    // @gen:endpoints
  },
  client: ({ request }) => ({
    listOnlineRepos: (projectId: Id, options?: RequestOptions) =>
      request('listOnlineRepos', { path: { projectId } }, options),
    createOnlineRepo: (projectId: Id, body: CreateOnlineRepoRequest, options?: RequestOptions) =>
      request('createOnlineRepo', { path: { projectId }, body }, options),
    checkOnlineRepo: (projectId: Id, repoId: Id, options?: RequestOptions) =>
      request('checkOnlineRepo', { path: { projectId, repoId } }, options),
    mergeOnlineRepo: (projectId: Id, repoId: Id, options?: RequestOptions) =>
      request('mergeOnlineRepo', { path: { projectId, repoId } }, options),
    pushOnlineRepo: (projectId: Id, repoId: Id, options?: RequestOptions) =>
      request('pushOnlineRepo', { path: { projectId, repoId } }, options),
    removeOnlineRepo: (projectId: Id, repoId: Id, options?: RequestOptions) =>
      request('removeOnlineRepo', { path: { projectId, repoId } }, options),
    // @gen:client
  }),
});
