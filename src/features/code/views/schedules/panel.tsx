import { lazy } from 'react';
import type { CodePanel } from '../../panels/registry.ts';

/**
 * The Schedules tab in the side bar (A5.5): the project's schedules (a prompt on a cron, held to business hours if
 * asked), the runs they made, and adding or deleting one. Served on both backends (server/features/schedules runs in
 * local mode too). Its own chunk.
 */
export const panel: CodePanel = {
  id: 'schedules',
  slot: 'sidebar',
  order: 49,
  icon: 'calendar',
  label: (t) => t('code.unattended.schedules.label'),
  Panel: lazy(() => import('./SchedulesPanel.tsx').then((module) => ({ default: module.SchedulesPanel }))),
};
