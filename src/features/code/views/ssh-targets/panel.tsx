import { lazy } from 'react';
import type { CodePanel } from '../../panels/registry.ts';

/**
 * The Network tab in the Code tab's side bar (A6.1, A6.2): the project's SSH targets — devices without an agent,
 * reached through a paired machine — with their leases and the kill switch. Server-hosted projects only
 * (targets need paired machines and the project's secrets). Lazy chunk.
 */
export const panel: CodePanel = {
  id: 'ssh-targets',
  slot: 'sidebar',
  order: 46,
  icon: 'server',
  label: (t) => t('sshTargets.label'),
  available: ({ backend }) => backend.kind === 'server',
  Panel: lazy(() => import('./SshTargetsView.tsx').then((module) => ({ default: module.SshTargetsView }))),
};
