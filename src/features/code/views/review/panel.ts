/** The review view as a Code-tab side-bar panel (A2b.10), registered in ../../panels/lanes.ts; its own lazy chunk. */
import { lazy } from 'react';
import type { CodePanel } from '../../panels/registry.ts';

export const panel: CodePanel = {
  id: 'review',
  slot: 'sidebar',
  order: 37,
  icon: 'branch',
  label: (t) => t('code.review.tab'),
  available: ({ backend, switches }) => backend.kind === 'server' && switches.git,
  Panel: lazy(() => import('./ReviewView.tsx').then((module) => ({ default: module.ReviewView }))),
};
