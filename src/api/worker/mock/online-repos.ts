/**
 * The online repositories panel's mock fragment: serves the variants in src/mocks/online-repos.mock.ts (it holds no
 * data itself) and keeps each change, so the panel reads it back: adding, checking, merging, pushing, removing.
 */
import { codeApi } from '../../contract/code.ts';
import type { OnlineRepo, onlineReposApi } from '../../contract/index.ts';
import { createOnlineReposMocks } from '../../../mocks/online-repos.mock.ts';
import { ApiFailure } from '../../errors.ts';
import type { MockFeature, MockFragment } from './context.ts';

export const createOnlineReposMock: MockFeature<typeof onlineReposApi> = (mock) => {
  const data = mock.data.endpoints;
  const changed = new Map<string, OnlineRepo | null>();
  const added: OnlineRepo[] = [];
  const all = (): readonly OnlineRepo[] =>
    [...data.listOnlineRepos.populated.repos, ...added].flatMap((repo) => {
      const now = changed.get(repo.id);
      return now === null ? [] : [now ?? repo];
    });
  const found = (projectId: string, repoId: string): OnlineRepo => {
    mock.code?.requireProject(projectId);
    const repo = all().find((entry) => entry.id === repoId);
    if (repo === undefined) throw new ApiFailure(data.checkOnlineRepo.error.error);
    return repo;
  };
  const keep = (repo: OnlineRepo): OnlineRepo => {
    changed.set(repo.id, repo);
    return repo;
  };
  return {
    listOnlineRepos: ({ path }, ctx) => {
      const variants = data.listOnlineRepos;
      return mock.query('listOnlineRepos', path.projectId, null, ctx, variants, (mode) => {
        mock.code?.requireProject(path.projectId);
        const base = mode === 'empty' ? variants.empty : variants.populated;
        return { ...base, repos: mode === 'empty' ? added : all() };
      });
    },
    createOnlineRepo: ({ path, body }, ctx) => {
      const variants = data.createOnlineRepo;
      return mock.mutation('createOnlineRepo', null, ctx, variants, () => {
        mock.code?.requireProject(path.projectId);
        const repo: OnlineRepo = { ...variants.success, ...body, id: mock.newId() };
        added.push(repo);
        return repo;
      });
    },
    checkOnlineRepo: ({ path }, ctx) =>
      mock.mutation('checkOnlineRepo', null, ctx, data.checkOnlineRepo, () => {
        const repo = found(path.projectId, path.repoId);
        return keep({
          ...repo,
          checkedAt: mock.iso(),
          incoming: repo.incoming ?? 0,
          outgoing: repo.outgoing ?? 0,
        });
      }),
    mergeOnlineRepo: ({ path }, ctx) =>
      mock.mutation('mergeOnlineRepo', null, ctx, data.mergeOnlineRepo, () => {
        const repo = found(path.projectId, path.repoId);
        if (repo.incoming === 0) return { outcome: 'up-to-date' as const, files: [], repo };
        if (repo.conflicts.length > 0) return { outcome: 'conflicts' as const, files: repo.conflicts, repo };
        const merged = keep({ ...repo, incoming: 0, outgoing: (repo.outgoing ?? 0) + 1, commits: [] });
        return { outcome: 'merged' as const, files: [], repo: merged };
      }),
    pushOnlineRepo: ({ path }, ctx) =>
      mock.mutation('pushOnlineRepo', null, ctx, data.pushOnlineRepo, () =>
        keep({ ...found(path.projectId, path.repoId), outgoing: 0 }),
      ),
    removeOnlineRepo: ({ path }, ctx) =>
      mock.mutation('removeOnlineRepo', null, ctx, data.removeOnlineRepo, () => {
        changed.set(found(path.projectId, path.repoId).id, null);
        return data.removeOnlineRepo.success;
      }),
    // @gen:handlers
  };
};

/** Online repositories' fragment for the mock backend's table (./fragments.ts): loaded on its first request. */
export const onlineReposMockFragment: MockFragment<typeof onlineReposApi> = {
  // Reads the code workspace (an unknown code project answers not_found).
  needs: [codeApi],
  data: createOnlineReposMocks,
  handlers: createOnlineReposMock,
};
