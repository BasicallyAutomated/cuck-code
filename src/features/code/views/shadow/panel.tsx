import { lazy } from 'react';
import type { CodePanel } from '../../panels/registry.ts';

/**
 * The Shadow tab in the side bar (A5.11): each automation with what it would have made against what people did, and
 * the promotion to live. Served on both backends (server/features/shadow). Its own chunk.
 */
export const panel: CodePanel = {
  id: 'shadow',
  slot: 'sidebar',
  order: 51,
  icon: 'compare',
  label: (t) => t('code.unattended.shadow.label'),
  Panel: lazy(() => import('./ShadowPanel.tsx').then((module) => ({ default: module.ShadowPanel }))),
};
