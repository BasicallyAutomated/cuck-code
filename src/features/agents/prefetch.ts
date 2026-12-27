/** Each view's primary query, for the manifest's `prefetch` (and a tab hovered inside the page). Light: no React. */
import type { PrefetchContext } from '../../app/features/manifest.ts';
import type { AgentViewId } from './params.ts';
import {
  assistantsQuery,
  connectorsQuery,
  knowledgeBasesQuery,
  personalizationQuery,
  promptsQuery,
  runsQuery,
  spacesQuery,
  toolsQuery,
} from './queries.ts';

export function prefetchView({ queryClient, api }: PrefetchContext, view: AgentViewId | undefined): Promise<unknown> {
  switch (view) {
    case 'runs':
      return queryClient.query(runsQuery(api));
    case 'assistants':
      return queryClient.query(assistantsQuery(api));
    case 'spaces':
      return queryClient.query(spacesQuery(api));
    case 'knowledge':
      return queryClient.query(knowledgeBasesQuery(api));
    case 'prompts':
      return queryClient.query(promptsQuery(api));
    case 'memory':
      return queryClient.query(personalizationQuery(api));
    case 'connectors':
      return queryClient.query(connectorsQuery(api));
    case 'tools':
      return queryClient.query(toolsQuery(api));
    case undefined:
      return Promise.resolve(null);
  }
}
