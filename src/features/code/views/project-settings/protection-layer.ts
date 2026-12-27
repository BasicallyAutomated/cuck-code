/** The supervisor switches' layer and how one switch edits it, apart from the view (./SupervisorProtections.tsx), so that file exports components only. */
import type { SupervisorProtectionKey, SupervisorProtectionValues } from '../../../../api/contract/index.ts';
import { CODE_QUERY_KEY } from '../../queries.ts';

/** The supervisor chip's query (../../panels/supervisor/SupervisorChip.tsx), so they all share one answer. */
export const supervisorKey = (projectId: string) => [...CODE_QUERY_KEY, 'supervisor', projectId] as const;

/** The switches in their two groups, in the order shown: inside the agent's turn, then the supervisor's watch. */
export const PROTECTION_GROUPS = [
  {
    id: 'turn',
    keys: [
      'testProtection',
      'testsFollowRequest',
      'reproFirst',
      'unfinishedWork',
      'uiFollows',
      'loops',
      'thoughtLoops',
    ],
  },
  { id: 'watch', keys: ['stalls', 'unansweredPrompts', 'spend', 'stuckQueue', 'progressCheck'] },
] as const satisfies readonly { readonly id: string; readonly keys: readonly SupervisorProtectionKey[] }[];

/** The project's own layer (or a chat's): only the switches it sets. */
export type ProtectionLayer = Partial<SupervisorProtectionValues>;

/**
 * `layer` with `key` set to `on`, or left out when that is what the layer under it has (`organization`: the
 * organisation's for a project, the project's for a chat; else the default, on).
 */
export function withProtection(
  layer: ProtectionLayer,
  organization: ProtectionLayer,
  key: SupervisorProtectionKey,
  on: boolean,
): ProtectionLayer {
  const { [key]: _own, ...others }: Partial<Record<SupervisorProtectionKey, boolean>> = layer;
  return on === (organization[key] ?? true) ? others : { ...others, [key]: on };
}
