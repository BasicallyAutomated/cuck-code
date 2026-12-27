/**
 * A project's online repositories (src/api/contract/online-repos.ts, docs/architecture/online-repos.md): GitHub or any
 * https Git host, fetched, merged from and pushed to only when a person says so.
 *
 *   ./service.ts   the connections and what is done with one
 *   ./compare.ts   what the project's repository says about a fetched branch, and the merge
 */
import {
  createOnlineRepoRequestSchema,
  onlineRepoMergeResultSchema,
  onlineRepoRemovedSchema,
  onlineRepoSchema,
  onlineReposDataSchema,
} from '../../../src/api/worker/http/online-repos.ts';
import { signedIn } from '../../core/http/routes.ts';
import { defineModule, type AppServices, type ServerModule } from '../../core/module.ts';
import { OnlineRepos, type RemoteRules } from './service.ts';

/** The module; a test gives rules that let it reach a server on this machine. */
export function createOnlineReposModule(rules: RemoteRules = {}): ServerModule {
  const made = new WeakMap<AppServices, OnlineRepos>();
  const of = (app: AppServices): OnlineRepos => {
    const found = made.get(app) ?? new OnlineRepos(app, rules);
    made.set(app, found);
    return found;
  };
  return defineModule({
    id: 'online-repos',
    migrations: new URL('./migrations/', import.meta.url),
    routes(routes, app) {
      // On the system handle: a fetch takes as long as the other side does, and a request's transaction would hold
      // SQLite's one writer for all of it. Each method checks the person's right to the project first.
      routes.add('listOnlineRepos', { db: 'system', response: onlineReposDataSchema }, ({ path, ctx }) =>
        of(app).list(signedIn(ctx), path.projectId),
      );
      routes.add(
        'createOnlineRepo',
        { db: 'system', body: createOnlineRepoRequestSchema, response: onlineRepoSchema },
        ({ path, body, ctx }) => of(app).create(signedIn(ctx), path.projectId, body),
      );
      routes.add('checkOnlineRepo', { db: 'system', response: onlineRepoSchema }, ({ path, ctx }) =>
        of(app).check(signedIn(ctx), path.projectId, path.repoId),
      );
      routes.add('mergeOnlineRepo', { db: 'system', response: onlineRepoMergeResultSchema }, ({ path, ctx }) =>
        of(app).merge(signedIn(ctx), path.projectId, path.repoId),
      );
      routes.add('pushOnlineRepo', { db: 'system', response: onlineRepoSchema }, ({ path, ctx }) =>
        of(app).push(signedIn(ctx), path.projectId, path.repoId),
      );
      routes.add('removeOnlineRepo', { db: 'system', response: onlineRepoRemovedSchema }, async ({ path, ctx }) => {
        await of(app).remove(signedIn(ctx), path.projectId, path.repoId);
        return { removed: true as const };
      });
    },
  });
}

export const onlineReposModule = createOnlineReposModule();
