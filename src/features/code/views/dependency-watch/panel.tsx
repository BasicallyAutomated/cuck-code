import { lazy } from 'react';
import type { CodePanel } from '../../panels/registry.ts';

/**
 * The Dependencies tab in the side bar (A5.12): the project's dependency watch (on or off, when it runs, check now)
 * and its offers, each an upgrade branch that passed the definition of done or one held back with the reason. Served
 * on both backends (server/features/dependency-watch). Its own chunk.
 */
export const panel: CodePanel = {
  id: 'dependency-watch',
  slot: 'sidebar',
  order: 52,
  icon: 'branch',
  label: (t) => t('code.unattended.deps.label'),
  Panel: lazy(() => import('./DependencyWatchPanel.tsx').then((module) => ({ default: module.DependencyWatchPanel }))),
};
