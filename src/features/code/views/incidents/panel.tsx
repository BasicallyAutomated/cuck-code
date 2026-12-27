import { lazy } from 'react';
import type { CodePanel } from '../../panels/registry.ts';

/** The Incidents tab in the side bar (A4b.9): deploys that broke something, with one-click rollback. Lazy chunk. */
export const panel: CodePanel = {
  id: 'incidents',
  slot: 'sidebar',
  order: 48,
  icon: 'warning',
  label: (t) => t('code.incidents.label'),
  available: ({ backend }) => backend.kind === 'server',
  Panel: lazy(() => import('./IncidentsView.tsx').then((module) => ({ default: module.IncidentsView }))),
};
