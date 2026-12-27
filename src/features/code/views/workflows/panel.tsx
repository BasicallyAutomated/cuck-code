import { lazy } from 'react';
import type { CodePanel } from '../../panels/registry.ts';

/** The Workflows tab in the side bar (A4g.1–A4g.3): the project's saved workflows, their runs and the libraries. */
export const panel: CodePanel = {
  id: 'workflows',
  slot: 'sidebar',
  order: 55,
  icon: 'routeTasks',
  label: (t) => t('code.workflows.label'),
  available: ({ backend }) => backend.kind === 'server',
  Panel: lazy(() => import('./WorkflowsView.tsx').then((module) => ({ default: module.WorkflowsView }))),
};
