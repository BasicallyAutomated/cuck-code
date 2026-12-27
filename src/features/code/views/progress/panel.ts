/** The live progress board as a Code-tab bottom panel (A2b.18), registered in ../../panels/lanes.ts; a lazy chunk. */
import { lazy } from 'react';
import type { CodePanel } from '../../panels/registry.ts';

export const panel: CodePanel = {
  id: 'progress',
  slot: 'bottom',
  order: 47,
  icon: 'plan',
  label: (t) => t('progress.label'),
  available: ({ backend }) => backend.kind === 'server',
  Panel: lazy(() => import('./ProgressView.tsx').then((module) => ({ default: module.ProgressView }))),
};
