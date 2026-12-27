import type { CodePanel } from '../../panels/registry.ts';
import { PlanPanel } from './PlanPanel.tsx';

/** The plan above the agent's transcript (the registry's `agent` slot): draws nothing until there is a plan. */
export const panel: CodePanel = {
  id: 'plan',
  slot: 'agent',
  order: 20,
  icon: 'routeTasks',
  label: (t) => t('code.plan.title'),
  Panel: PlanPanel,
};
