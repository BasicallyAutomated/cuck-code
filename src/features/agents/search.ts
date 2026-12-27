/**
 * The agents feature's palette search sources (manifest `search`): the person's memory notes and the knowledge bases,
 * each while its workbench module shows at all (config/workbench.ts). They live in the feature, not the shell, so
 * `pnpm feature:remove agents` takes them with the modules they open.
 */
import { WORKBENCH } from '../../../config/workbench.ts';
import type { ApiClient } from '../../api/index.ts';
import type { FeatureSearchSource, SearchResult } from '../../app/features/manifest.ts';
import { paths } from '../../app/route-paths.ts';

/** How many memory notes and knowledge bases a source lists. */
const ITEMS_LISTED = 6;

const fold = (text: string): string =>
  text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLocaleLowerCase();

/** The person's memory notes whose text holds the query (the server filters: `q`); they open in their module. */
export async function searchMemories(
  query: string,
  signal: AbortSignal,
  api: ApiClient,
): Promise<readonly SearchResult[]> {
  const page = await api.listSharedMemories({ scope: 'mine', q: query, limit: ITEMS_LISTED }, { signal });
  return page.memories.map((memory) => ({
    id: memory.id,
    title: memory.text.length > 80 ? `${memory.text.slice(0, 79)}…` : memory.text,
    icon: 'routeAgents',
    action: { kind: 'navigate', to: paths.route('memory') },
  }));
}

/** Knowledge bases whose name or description holds every word (the list is small: filtered here). */
export async function searchKnowledgeBases(
  query: string,
  signal: AbortSignal,
  api: ApiClient,
): Promise<readonly SearchResult[]> {
  const words = fold(query).split(/\s+/u).filter(Boolean);
  const { knowledgeBases } = await api.listKnowledgeBases({ signal });
  return knowledgeBases
    .filter((base) => words.every((word) => fold(`${base.name} ${base.description}`).includes(word)))
    .slice(0, ITEMS_LISTED)
    .map((base) => ({
      id: base.id,
      title: base.name,
      ...(base.description === '' ? {} : { hint: base.description }),
      icon: 'routeAgents',
      action: { kind: 'navigate', to: paths.route('knowledge') },
    }));
}

/** Memory notes and knowledge bases, where their module shows at all (the palette found conversations only). */
export const AGENT_SEARCH: readonly FeatureSearchSource[] = [
  ...(WORKBENCH.memory === 'off'
    ? []
    : [{ id: 'agents.memories', titleKey: 'shell.palette.sources.memories', search: searchMemories } as const]),
  ...(WORKBENCH.knowledge === 'off'
    ? []
    : [
        {
          id: 'agents.knowledgeBases',
          titleKey: 'shell.palette.sources.knowledgeBases',
          search: searchKnowledgeBases,
        } as const,
      ]),
];
