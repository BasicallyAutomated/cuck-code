import { lazy } from 'react';
import type { CodePanel } from '../registry.ts';

/**
 * The Automations tab in the side bar (A2b.1, A2b.5, A2b.6): the project's triggers, its queued runs (a waiting one
 * says why) and what they made. The old hosted build only: local mode runs no unattended work. Its own chunk.
 */
export const panel: CodePanel = {
  id: 'automations',
  slot: 'sidebar',
  order: 48,
  icon: 'clock',
  label: (t) => t('code.automations.label'),
  available: ({ backend }) => backend.kind === 'server',
  Panel: lazy(() => import('./AutomationsPanel.tsx').then((module) => ({ default: module.AutomationsPanel }))),
};
