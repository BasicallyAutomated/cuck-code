/** The topology view's place in the Code tab (A4.4), registered in ../../panels/lanes.ts; its own chunk. */
import { lazy } from 'react';
import type { CodePanel } from '../../panels/registry.ts';
import { PhoneRuns } from './PhoneRuns.tsx';

const available: CodePanel['available'] = ({ backend }) => backend.kind === 'server';

/** A bottom-panel tab on wide layouts: runs use the server's sandboxes and paired machines (no local folder has one). */
export const panel: CodePanel = {
  id: 'runs',
  slot: 'bottom',
  order: 45,
  icon: 'server',
  label: (t) => t('code.runs.tab'),
  available,
  Panel: lazy(() => import('./TopologyView.tsx').then((module) => ({ default: module.TopologyView }))),
};

/** On a phone (no bottom panel there): a section above the agent's transcript that opens the view as a sheet. */
export const phonePanel: CodePanel = {
  id: 'runs-phone',
  slot: 'agent',
  order: 92,
  icon: 'server',
  label: (t) => t('code.runs.tab'),
  available,
  Panel: PhoneRuns,
};
