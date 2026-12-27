/** The Folder tab in the Code tab's side bar (A1.21–A1.23): the project's layout, writes outside it and stray files. */
import { lazy } from 'react';
import type { CodePanel } from '../../panels/registry.ts';

export const panel: CodePanel = {
  id: 'projectFolders',
  slot: 'sidebar',
  order: 46,
  icon: 'folder',
  available: ({ backend }) => backend.kind === 'server',
  label: (t) => t('projectFolders.label'),
  Panel: lazy(() => import('./ProjectFoldersView.tsx').then((module) => ({ default: module.ProjectFoldersView }))),
};
