/**
 * The supervisor's chip in the Code tab (A2b.8, A2b.13): a section above the agent's transcript with the project's
 * light (green, amber, red) and, when the organisation's spend tripwire fired, that every agent is paused. The chip
 * and its sheet are their own chunk (./SupervisorSection.tsx loads them lazily).
 */
import type { CodePanel } from '../registry.ts';
import { SupervisorSection } from './SupervisorSection.tsx';

export const panel: CodePanel = {
  id: 'supervisor',
  slot: 'agent',
  order: 5,
  icon: 'agent',
  label: (t) => t('code.supervisor.label'),
  // The supervisor watches the server's agents: a local folder has none.
  available: ({ backend }) => backend.kind === 'server',
  Panel: SupervisorSection,
};
