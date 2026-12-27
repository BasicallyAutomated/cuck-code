/**
 * Search sources the shell contributes itself, next to the features' own (manifest `search`). Each names the
 * feature whose data it reads and is used only while that feature is enabled.
 *
 * Conversations — the example source: it reads the conversation list through the API client (the same
 * `listConversations` the chat sidebar pages through), never the chat feature's code, so the palette works the
 * same with chat's UI replaced or removed. It filters the most recent page on the client; a server with a search
 * endpoint should answer the query there instead.
 */
import type { ApiClient } from '../../../api/index.ts';
import type { AppSearchSource } from '../../features/derive.ts';
import type { SearchResult } from '../../features/manifest.ts';
import { paths, type RouteId } from '../../route-paths.ts';

/** How many recent conversations the example source looks through, and how many it lists. */
const CONVERSATIONS_SCANNED = 100;
const CONVERSATIONS_LISTED = 8;

const fold = (text: string): string =>
  text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLocaleLowerCase();

export async function searchConversations(
  query: string,
  signal: AbortSignal,
  api: ApiClient,
): Promise<readonly SearchResult[]> {
  const page = await api.listConversations({ limit: CONVERSATIONS_SCANNED }, { signal });
  const words = fold(query).split(/\s+/u).filter(Boolean);
  // The page is oldest first: the most recent matches lead.
  return page.data
    .toReversed()
    .filter((conversation) => {
      const text = fold(`${conversation.title} ${conversation.preview}`);
      return words.every((word) => text.includes(word));
    })
    .slice(0, CONVERSATIONS_LISTED)
    .map((conversation) => ({
      id: conversation.id,
      title: conversation.title,
      ...(conversation.preview === '' ? {} : { hint: conversation.preview }),
      icon: 'routeChat',
      action: { kind: 'navigate', to: paths.conversation(conversation.id) },
    }));
}

export const SHELL_SEARCH_SOURCES: readonly AppSearchSource[] = [
  {
    id: 'shell.conversations',
    featureId: 'chat',
    titleKey: 'shell.palette.sources.conversations',
    search: searchConversations,
  },
];

/** The sources to ask: the enabled features' own, then the shell's for enabled features. */
export function searchSourcesFor(
  enabled: readonly RouteId[],
  featureSources: readonly AppSearchSource[],
  shellSources: readonly AppSearchSource[] = SHELL_SEARCH_SOURCES,
): readonly AppSearchSource[] {
  return [...featureSources, ...shellSources.filter((source) => enabled.includes(source.featureId))];
}

export interface SourceResults {
  readonly source: AppSearchSource;
  readonly results: readonly SearchResult[];
}

/**
 * Asks every source at once and keeps what each found (a failed or aborted source is left out: one slow or
 * broken source never hides the others).
 */
export async function runSearch(
  sources: readonly AppSearchSource[],
  query: string,
  signal: AbortSignal,
  api: ApiClient,
): Promise<readonly SourceResults[]> {
  const settled = await Promise.allSettled(sources.map((source) => source.search(query, signal, api)));
  return settled.flatMap((outcome, index) => {
    const source = sources[index];
    return outcome.status === 'fulfilled' && source !== undefined ? [{ source, results: outcome.value }] : [];
  });
}
