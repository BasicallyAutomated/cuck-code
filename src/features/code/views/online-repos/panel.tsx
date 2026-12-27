import { lazy } from 'react';
import type { CodePanel } from '../../panels/registry.ts';

/**
 * The Online tab in the Code tab's side bar: the project's repositories on GitHub or any Git host, what is new in
 * each, merging it into the person's own version and pushing back. Server-hosted projects only (it uses the
 * project's secrets and its folder there). Lazy chunk.
 */
export const panel: CodePanel = {
  id: 'online-repos',
  slot: 'sidebar',
  order: 45,
  icon: 'connector',
  label: (t) => t('onlineRepos.label'),
  available: ({ backend }) => backend.kind === 'server',
  Panel: lazy(() => import('./OnlineReposView.tsx').then((module) => ({ default: module.OnlineReposView }))),
};
