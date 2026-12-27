import { lazy } from 'react';
import type { CodePanel } from '../../panels/registry.ts';

/** The Shared files tab in the side bar (A4g.9): files agents edit together, their claims and checks. Lazy chunk. */
export const panel: CodePanel = {
  id: 'shared-files',
  slot: 'sidebar',
  order: 47,
  icon: 'routePeople',
  label: (t) => t('coEditing.label'),
  available: ({ backend }) => backend.kind === 'server',
  Panel: lazy(() => import('./SharedFilesView.tsx').then((module) => ({ default: module.SharedFilesView }))),
};
