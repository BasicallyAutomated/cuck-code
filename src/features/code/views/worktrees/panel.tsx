import { lazy } from 'react';
import type { CodePanel } from '../../panels/registry.ts';

/**
 * The Working trees panel in the Code tab's side bar (devices D8): the project's canonical repository and every working
 * tree of it on this server and the person's devices, with Wipe, "Wipe all other trees" and the project's local
 * inputs. Server-hosted projects only (a local folder has no tree registry). Lazy chunk.
 */
export const panel: CodePanel = {
  id: 'worktrees',
  slot: 'sidebar',
  order: 36,
  icon: 'branch',
  label: (t) => t('worktrees.tab'),
  available: ({ backend, switches }) => backend.kind === 'server' && switches.git,
  Panel: lazy(() => import('./WorktreesView.tsx').then((module) => ({ default: module.WorktreesView }))),
};
