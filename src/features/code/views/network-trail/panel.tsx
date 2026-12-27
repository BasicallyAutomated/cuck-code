import { lazy } from 'react';
import type { CodePanel } from '../../panels/registry.ts';
import { PhoneDataTrail } from './PhoneDataTrail.tsx';

/**
 * The Data trail tab in the side bar (A4b.5): where a server-hosted project's information went, with times, people
 * and sessions, beside the blocks that apply to it. Local mode has no server trail: no tab there.
 */
export const panel: CodePanel = {
  id: 'data-trail',
  slot: 'sidebar',
  order: 47,
  icon: 'security',
  label: (t) => t('code.dataTrail.label'),
  available: ({ backend }) => backend.kind === 'server',
  Panel: lazy(() => import('./DataTrailView.tsx').then((module) => ({ default: module.DataTrailView }))),
};

/** On a phone (no side bar there): a section above the agent's transcript that opens the view as a sheet. */
export const phonePanel: CodePanel = {
  id: 'data-trail-phone',
  slot: 'agent',
  order: 92,
  icon: 'security',
  label: (t) => t('code.dataTrail.label'),
  available: ({ backend }) => backend.kind === 'server',
  Panel: PhoneDataTrail,
};
