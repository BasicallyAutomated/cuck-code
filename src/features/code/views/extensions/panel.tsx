import { lazy } from 'react';
import type { CodePanel } from '../../panels/registry.ts';

/**
 * The Extensions tab in the side bar (A5.1, A5.2, A5.6): the project's skills, hooks and tool library. Its own chunk,
 * loaded when the tab first opens. On the server's sandbox only: hooks and kept tools run there, and local mode has
 * no shared library.
 */
export const panel: CodePanel = {
  id: 'extensions',
  slot: 'sidebar',
  order: 48,
  icon: 'tool',
  label: (t) => t('code.extensions.label'),
  available: ({ backend }) => backend.kind === 'server',
  Panel: lazy(() => import('./ExtensionsPanel.tsx').then((module) => ({ default: module.ExtensionsPanel }))),
};
