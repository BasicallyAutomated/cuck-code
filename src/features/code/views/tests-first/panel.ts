/**
 * Tests-first mode's card as a Code-tab side-bar tab (A5.10), registered in ../../panels/lanes.ts; a lazy chunk.
 * Shown once `testsFirstServed()` answers true (the endpoints are server/features/tests-first's), on both backends:
 * the mode runs in local mode too.
 */
import { lazy } from 'react';
import type { CodePanel } from '../../panels/registry.ts';
import { testsFirstServed } from './served.ts';

export const panel: CodePanel = {
  id: 'tests-first',
  slot: 'sidebar',
  order: 47,
  icon: 'archive',
  label: (t) => t('code.testsFirst.label'),
  available: () => testsFirstServed(),
  Panel: lazy(() => import('./ServedTestsFirst.tsx').then((module) => ({ default: module.ServedTestsFirst }))),
};
