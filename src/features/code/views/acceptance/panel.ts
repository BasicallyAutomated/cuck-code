/** The acceptance list as a Code-tab bottom panel (round two, A5.46), registered in ../../panels/lanes.ts; a lazy chunk. */
import { lazy } from 'react';
import type { CodePanel } from '../../panels/registry.ts';

export const panel: CodePanel = {
  id: 'acceptance',
  slot: 'bottom',
  order: 48,
  icon: 'verified',
  label: (t) => t('acceptance.label'),
  available: ({ backend }) => backend.kind === 'server',
  Panel: lazy(() => import('./AcceptanceView.tsx').then((module) => ({ default: module.AcceptanceView }))),
};
