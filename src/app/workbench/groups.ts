/**
 * The Lab's navigation groups — THE list to add, rename or reorder a group. A module names its group
 * (`WorkbenchModule.group`); the Lab shows a group only while at least one module in it is placed in the Lab, in
 * this order, with its modules in config/workbench.ts order. A new group: an entry here and its title in
 * src/copy/en/workbench.ts (`workbench.groups.<id>`).
 *
 * Light on purpose (data only): manifests are part of the entry chunk.
 */
import type { PlainCopyKey } from '../../copy/index.ts';

export interface WorkbenchGroup {
  readonly id: string;
  readonly titleKey: PlainCopyKey;
}

export const WORKBENCH_GROUPS = [
  /** Assistants, prompts, tools and connectors: what the AI is made of. */
  { id: 'build', titleKey: 'workbench.groups.build' },
  /** What the AI knows: knowledge bases, memory. */
  { id: 'knowledge', titleKey: 'workbench.groups.knowledge' },
  /** Model choice, routing and fine-tunes. */
  { id: 'models', titleKey: 'workbench.groups.models' },
  /** Evals, experiments and training runs. */
  { id: 'evaluate', titleKey: 'workbench.groups.evaluate' },
  /** Agents, runs and workflows that chain them. */
  { id: 'orchestrate', titleKey: 'workbench.groups.orchestrate' },
  /** Traces, latency, cost. */
  { id: 'observe', titleKey: 'workbench.groups.observe' },
  /** Policies, permissions, audits of AI use. */
  { id: 'govern', titleKey: 'workbench.groups.govern' },
  /** Dev and e2e builds only: the platform's own controls. */
  { id: 'developer', titleKey: 'workbench.groups.developer' },
] as const satisfies readonly WorkbenchGroup[];

export type WorkbenchGroupId = (typeof WORKBENCH_GROUPS)[number]['id'];

/** Index of a group in WORKBENCH_GROUPS (unknown ids last). */
const groupIndex = (id: string): number => {
  const index = WORKBENCH_GROUPS.findIndex((group) => group.id === id);
  return index === -1 ? WORKBENCH_GROUPS.length : index;
};

/** Modules in the Lab's navigation order: by group, then as listed (config/workbench.ts order). Stable. */
export function inLabOrder<Placed extends { readonly module: { readonly group: WorkbenchGroupId } }>(
  modules: readonly Placed[],
): Placed[] {
  return [...modules].sort((a, b) => groupIndex(a.module.group) - groupIndex(b.module.group));
}
