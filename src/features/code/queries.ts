/**
 * The Code tab's server state: the projects (shared with the manifest's `prefetch`, so keep this file light: no
 * React, no copy) and the query keys of one open workspace. A workspace's keys start with its project and its
 * backend kind, so the server's sandbox and a local folder never share a cached tree or file.
 */
import { queryOptions } from '@tanstack/react-query';
import type { CodeSearchQuery } from '../../api/contract/index.ts';
import type { ApiClient } from '../../api/index.ts';
import {
  allCodeProjects,
  CODE_PROJECTS_QUERY_KEY,
  CODE_QUERY_KEY,
  PROJECTLESS_CHATS_QUERY_KEY,
} from '../../app/code/projects.ts';

// The projects list is shared with what outlives this tab (the Claude Code connection dialog): src/app/code/projects.ts.
export {
  allCodeProjects,
  CODE_PROJECTS_QUERY_KEY,
  CODE_QUERY_KEY,
  PROJECTS_LIMIT,
  projectsQuery,
} from '../../app/code/projects.ts';

/**
 * An admin's "Everyone's projects" (`listCodeProjects` with `scope=all`, accounts phase 3c): every project of every
 * person and organisation, every page. Under the projects key, so whatever reads the projects again reads it too.
 */
export const EVERYONES_PROJECTS_QUERY_KEY = [...CODE_PROJECTS_QUERY_KEY, 'everyone'] as const;
export function everyonesProjectsQuery(api: ApiClient) {
  return queryOptions({
    queryKey: EVERYONES_PROJECTS_QUERY_KEY,
    queryFn: ({ signal }) => allCodeProjects(api, signal, 'all'),
  });
}

/** The person's projectless chats (the Chats list on the project picker), newest first. */
export const CHATS_QUERY_KEY = PROJECTLESS_CHATS_QUERY_KEY;
export function chatsQuery(api: ApiClient) {
  return queryOptions({
    queryKey: CHATS_QUERY_KEY,
    queryFn: ({ signal }) => api.listProjectlessChats({ signal }),
  });
}

/** The person's pinned sessions across projects (the Pinned section on the project picker), the newest pin first. */
export const PINNED_SESSIONS_QUERY_KEY = [...CODE_QUERY_KEY, 'pinned'] as const;
export function pinnedSessionsQuery(api: ApiClient) {
  return queryOptions({
    queryKey: PINNED_SESSIONS_QUERY_KEY,
    queryFn: ({ signal }) => api.listPinnedCodeSessions({ signal }),
  });
}

/** The Scratch list on the project picker (P.20): prefetched with the projects, so the tab opens populated. */
export function scratchProjectsQuery(api: ApiClient) {
  return queryOptions({
    queryKey: [...CODE_QUERY_KEY, 'scratch-projects'] as const,
    queryFn: ({ signal }) => api.listScratchProjects({ signal }),
  });
}

export function projectQuery(api: ApiClient, projectId: string) {
  return queryOptions({
    queryKey: [...CODE_QUERY_KEY, 'project', projectId] as const,
    queryFn: ({ signal }) => api.getCodeProject(projectId, { signal }),
  });
}

/** The root of one workspace's keys (`invalidateQueries` on it refreshes everything the workspace shows). */
export const workspaceKey = (projectId: string, kind: 'server' | 'local') =>
  [...CODE_QUERY_KEY, 'workspace', projectId, kind] as const;

export const workspaceKeys = (projectId: string, kind: 'server' | 'local') => {
  const root = workspaceKey(projectId, kind);
  return {
    root,
    tree: (path: string) => [...root, 'tree', path] as const,
    files: (q: string) => [...root, 'files', q] as const,
    git: [...root, 'git'] as const,
    status: [...root, 'git', 'status'] as const,
    diff: (path: string | null) => [...root, 'git', 'diff', path ?? ''] as const,
    branches: [...root, 'git', 'branches'] as const,
    search: (query: CodeSearchQuery) => [...root, 'search', query] as const,
  };
};
