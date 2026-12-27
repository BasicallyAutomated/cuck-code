/**
 * The Databases tab's manifest (backlog database-viewer-and-project-db-linking): the organisation's linked databases
 * and deployments, their notes and project links, browsing and querying a database read-only, and the row changes and
 * deployment restarts or stops that wait for a person's approval. Enable, disable or reorder it in config/features.ts.
 */
import { defineFeature } from '../../app/features/manifest.ts';
import { databasesQuery } from './queries.ts';

export const feature = defineFeature({
  id: 'databases',
  // Its catalog (src/copy/en/databases.ts) loads with its code, not at start-up.
  copy: () => import('../../copy/en/databases.ts'),
  routes: [{ id: 'databases', titleKey: 'shell.routes.databases', load: () => import('./route.tsx') }],
  nav: { icon: 'routeDatabases', titleKey: 'shell.routes.databases', navPriority: 5, secondary: true },
  prefetch: ({ queryClient, api }) => queryClient.query(databasesQuery(api)),
});
