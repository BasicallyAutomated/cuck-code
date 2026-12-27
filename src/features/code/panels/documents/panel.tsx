/** The Documents tab in the Code tab's side bar (A2b.2): the project's brief, plan, decision log and handoff. */
import { lazy } from 'react';
import type { CodePanel } from '../registry.ts';

export const panel: CodePanel = {
  id: 'project-documents',
  slot: 'sidebar',
  order: 49,
  icon: 'note',
  label: (t) => t('code.projectDocs.label'),
  available: ({ backend }) => backend.kind === 'server',
  Panel: lazy(async () => ({ default: (await import('./DocumentsView.tsx')).DocumentsView })),
};
