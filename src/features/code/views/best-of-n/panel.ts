/**
 * Best-of-N's attempts as a Code-tab bottom panel (A5.9), registered in ../../panels/lanes.ts; a lazy chunk. Shown on a
 * server-hosted project once `bestOfNServed()` answers true (the endpoints are server/features/best-of-n's).
 */
import { lazy } from 'react';
import type { CodePanel } from '../../panels/registry.ts';
import { bestOfNServed } from './served.ts';

export const panel: CodePanel = {
  id: 'best-of-n',
  slot: 'bottom',
  order: 49,
  icon: 'compare',
  label: (t) => t('bestOfN.label'),
  available: ({ backend }) => bestOfNServed() && backend.kind === 'server',
  Panel: lazy(() => import('./ServedBestOfN.tsx').then((module) => ({ default: module.ServedBestOfN }))),
};
