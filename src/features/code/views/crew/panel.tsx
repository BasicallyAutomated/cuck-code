/** The crew bar's place in the Code tab: the first section above the agent's transcript (the panel registry). */
import type { CodePanel } from '../../panels/registry.ts';
import { CrewSection } from './CrewSection.tsx';

export const panel: CodePanel = {
  id: 'crew',
  slot: 'agent',
  order: 10,
  icon: 'agent',
  label: (t) => t('code.crew.label'),
  Panel: CrewSection,
};
