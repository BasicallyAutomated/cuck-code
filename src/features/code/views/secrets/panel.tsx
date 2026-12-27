/** The Secrets tab in the Code tab's side bar (A3.14): a server-hosted project's secrets, by name. */
import { lazy } from 'react';
import type { CodePanel } from '../../panels/registry.ts';

export const panel: CodePanel = {
  id: 'secrets',
  slot: 'sidebar',
  order: 45,
  icon: 'security',
  label: (t) => t('code.secrets.label'),
  // Local mode runs commands on the person's own machine, with their own environment: no secret store there.
  available: ({ backend }) => backend.kind === 'server',
  // Its own chunk, loaded when the tab is first opened (out of the Code tab's load).
  Panel: lazy(() => import('./SecretsView.tsx').then((module) => ({ default: module.SecretsView }))),
};
