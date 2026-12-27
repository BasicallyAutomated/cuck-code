/**
 * The code projects list, shared by the Code tab (src/features/code/queries.ts re-exports it, and its manifest's
 * `prefetch` reads it) and by what outlives the tab: the Claude Code connection dialog (src/app/mcp-connections)
 * names the projects a connection reaches. The contract (`listCodeProjects`) is the code capability's, so removing
 * the Code tab keeps it. Light on purpose: no React, no copy.
 */
import { queryOptions } from '@tanstack/react-query';
import {
  MAX_PAGE_LIMIT,
  type CodeProject,
  type CursorPage,
  type ListCodeProjectsQuery,
} from '../../api/contract/index.ts';
import type { ApiClient } from '../../api/index.ts';

export const CODE_QUERY_KEY = ['code'] as const;
export const CODE_PROJECTS_QUERY_KEY = [...CODE_QUERY_KEY, 'projects'] as const;
/**
 * The person's projectless chats (`listProjectlessChats`): the Code tab's Chats list and the Chat tab's chats on
 * sessions (one chat, step 15) read and refresh them under this one key.
 */
export const PROJECTLESS_CHATS_QUERY_KEY = [...CODE_QUERY_KEY, 'chats'] as const;

/** One page of the project list: the server's largest. Every list loads every page (`allCodeProjects`). */
export const PROJECTS_LIMIT = MAX_PAGE_LIMIT;

/** A runaway guard only (a cursor that never ends): 100 pages of 100 is far past any person's projects. */
const MAX_PAGES = 100;

/**
 * ALL the person's projects, one page after another (older pages through `prevCursor`), as one page: the project
 * list, its folders and pins never depend on which page a project landed on (2026-12-01: the picker loaded only the
 * newest 50, and after an import of 59 the nine oldest, AutoHUB and Cuck Code among them, vanished from the list and
 * from their folders). Each page keeps the server's order; older pages go before newer ones, as the server orders a
 * page. `scope`: `all` for an admin's "Everyone's projects" (the Code tab's); absent: the current view's.
 */
export async function allCodeProjects(
  api: ApiClient,
  signal?: AbortSignal,
  scope?: ListCodeProjectsQuery['scope'],
): Promise<CursorPage<CodeProject>> {
  const options = signal === undefined ? undefined : { signal };
  const query = scope === undefined ? {} : { scope };
  let page = await api.listCodeProjects({ limit: PROJECTS_LIMIT, ...query }, options);
  let data: readonly CodeProject[] = page.data;
  const seen = new Set<string>();
  for (let pages = 1; page.prevCursor !== null && pages < MAX_PAGES; pages += 1) {
    if (seen.has(page.prevCursor)) break;
    seen.add(page.prevCursor);
    page = await api.listCodeProjects({ limit: PROJECTS_LIMIT, before: page.prevCursor, ...query }, options);
    data = [...page.data, ...data];
  }
  return { data, prevCursor: null, nextCursor: null };
}

export function projectsQuery(api: ApiClient) {
  return queryOptions({
    queryKey: CODE_PROJECTS_QUERY_KEY,
    queryFn: ({ signal }) => allCodeProjects(api, signal),
  });
}
