import { lazy } from 'react';
import type { CodePanel } from '../../panels/registry.ts';
import { PhoneNetwork } from './PhoneNetwork.tsx';

/**
 * The Internet tab in the side bar (A4b.3; the SSH targets panel is "Network"): what a server-hosted project's sandbox may reach and the log of what it
 * asked for. Local mode runs commands on the person's own machine, where nothing can be tracked: no tab there.
 */
export const panel: CodePanel = {
  id: 'network',
  slot: 'sidebar',
  order: 46,
  icon: 'connector',
  label: (t) => t('code.network.label'),
  available: ({ backend }) => backend.kind === 'server',
  Panel: lazy(() => import('./NetworkView.tsx').then((module) => ({ default: module.NetworkView }))),
};

/** On a phone (no side bar there): a section above the agent's transcript that opens the view as a sheet. */
export const phonePanel: CodePanel = {
  id: 'network-phone',
  slot: 'agent',
  order: 91,
  icon: 'connector',
  label: (t) => t('code.network.label'),
  available: ({ backend }) => backend.kind === 'server',
  Panel: PhoneNetwork,
};
