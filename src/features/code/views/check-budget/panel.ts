/** The check budget as a Code-tab bottom panel (A2b.16), registered in ../../panels/lanes.ts; a lazy chunk. */
import { lazy } from 'react';
import type { CodePanel } from '../../panels/registry.ts';

export const panel: CodePanel = {
  id: 'check-budget',
  slot: 'bottom',
  order: 48,
  icon: 'budget',
  label: (t) => t('checkBudget.label'),
  available: ({ backend }) => backend.kind === 'server',
  Panel: lazy(() => import('./CheckBudgetView.tsx').then((module) => ({ default: module.CheckBudgetView }))),
};
