/** "Who wrote it" (A2.30) as a Code-tab side-bar panel, registered in ../../panels/lanes.ts. */
import { lazy } from 'react';
import type { CodePanel } from '../../panels/registry.ts';

export const panel: CodePanel = {
  id: 'blame',
  slot: 'sidebar',
  order: 36,
  icon: 'history',
  label: (t) => t('code.blame.tab'),
  available: ({ backend, switches }) => backend.kind === 'server' && switches.git,
  Panel: lazy(() => import('./BlameView.tsx').then((module) => ({ default: module.BlameView }))),
};
