import { lazy } from 'react';
import type { CodePanel } from '../../panels/registry.ts';

/**
 * The Resources tab in the Code tab's side bar (backlog database-viewer-and-project-db-linking): the databases and
 * deployments linked to this project, with their notes (what its chats are told), and a link to the Databases tab
 * where they are managed. Lazy chunk.
 */
export const panel: CodePanel = {
  id: 'resources',
  slot: 'sidebar',
  order: 48,
  icon: 'database',
  label: (t) => t('projectResources.label'),
  Panel: lazy(() => import('./ResourcesPanel.tsx').then((module) => ({ default: module.ResourcesPanel }))),
};
