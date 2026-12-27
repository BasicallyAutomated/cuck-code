/** The Backups tab in the Code tab's side bar (A4b.7): the project's nightly bundles and its restore check. */
import { lazy } from 'react';
import type { CodePanel } from '../../panels/registry.ts';

export const panel: CodePanel = {
  id: 'backups',
  slot: 'sidebar',
  order: 47,
  icon: 'archive',
  label: (t) => t('code.backups.label'),
  available: ({ backend }) => backend.kind === 'server',
  // Its own chunk, loaded when the tab is first opened (out of the Code tab's load).
  Panel: lazy(() => import('./BackupsView.tsx').then((module) => ({ default: module.BackupsView }))),
};
