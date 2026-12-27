/** The subagent timeline as a Code-tab bottom panel (A2b.11), registered in ../../panels/lanes.ts; a lazy chunk. */
import { lazy } from 'react';
import type { CodePanel } from '../../panels/registry.ts';

export const panel: CodePanel = {
  id: 'timeline',
  slot: 'bottom',
  order: 45,
  icon: 'clock',
  label: (t) => t('code.timeline.tab'),
  available: ({ backend }) => backend.kind === 'server',
  Panel: lazy(() => import('./TimelineView.tsx').then((module) => ({ default: module.TimelineView }))),
};
