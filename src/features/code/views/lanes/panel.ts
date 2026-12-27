/** The lanes view as a Code-tab side-bar panel (A2.21), registered in ../../panels/lanes.ts. */
import { lazy } from 'react';
import type { CodePanel } from '../../panels/registry.ts';

export const panel: CodePanel = {
  id: 'lanes',
  slot: 'sidebar',
  order: 35,
  icon: 'branch',
  label: (t) => t('code.lanes.tab'),
  available: ({ backend, switches }) => backend.kind === 'server' && switches.git,
  Panel: lazy(() => import('./LanesView.tsx').then((module) => ({ default: module.LanesView }))),
};
