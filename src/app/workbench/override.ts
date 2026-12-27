/**
 * Dev and e2e builds only: `?workbench=<module>:<placement>[,<module>:<placement>…]` places modules differently for
 * one page load (`/lab?workbench=prompts:tab`), so the e2e suite proves every placement on the build it runs. It only
 * moves modules the build has: a module config/workbench.ts switched off was folded out and stays off. Production
 * builds never read it (`__DEV_SURFACES__` folds the call away).
 */
import type { WorkbenchModuleId, WorkbenchPlacement } from '../../../config/workbench.ts';
import type { WorkbenchPlacements } from './placement.ts';

/** The search param (dev/e2e builds only). */
export const WORKBENCH_OVERRIDE_PARAM = 'workbench';

const PLACEMENTS: readonly WorkbenchPlacement[] = ['lab', 'owner', 'tab', 'settings', 'admin', 'off'];

const isPlacement = (value: string): value is WorkbenchPlacement => PLACEMENTS.some((placement) => placement === value);

/** `placements` with the overrides in `search` applied; unknown modules and placements are ignored. */
export function applyPlacementOverride(placements: WorkbenchPlacements, search: string): WorkbenchPlacements {
  const raw = new URLSearchParams(search).get(WORKBENCH_OVERRIDE_PARAM);
  if (raw === null || raw === '') return placements;
  const next: Partial<Record<WorkbenchModuleId, WorkbenchPlacement>> = { ...placements };
  for (const pair of raw.split(',')) {
    const [id = '', placement = ''] = pair.split(':');
    if (Object.hasOwn(placements, id) && isPlacement(placement)) next[id as WorkbenchModuleId] = placement;
  }
  return next;
}
