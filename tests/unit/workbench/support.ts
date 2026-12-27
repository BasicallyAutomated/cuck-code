/**
 * Placing modules in a test: every listed module at one placement (or per-module overrides), in config/workbench.ts
 * order, with the hosts and dev surfaces a test picks. Host pages take the result through their `workbench` seam.
 */
import { WORKBENCH, type WorkbenchModuleId, type WorkbenchPlacement } from '../../../config/workbench.ts';
import {
  placeModules,
  type PlacedModule,
  type WorkbenchContribution,
  type WorkbenchHosts,
  type WorkbenchPlacements,
} from '../../../src/app/workbench/placement.ts';

export const BOTH_HOSTS: WorkbenchHosts = { lab: true, admin: true };

/** Every module at `wanted`, except the `overrides`; config/workbench.ts order. */
export function placementsOf(
  wanted: WorkbenchPlacement,
  overrides: Partial<Record<WorkbenchModuleId, WorkbenchPlacement>> = {},
): WorkbenchPlacements {
  return Object.fromEntries((Object.keys(WORKBENCH) as WorkbenchModuleId[]).map((id) => [id, overrides[id] ?? wanted]));
}

/** `contributions` placed at `wanted` (with `overrides`). */
export function placeAll(
  contributions: readonly WorkbenchContribution[],
  wanted: WorkbenchPlacement,
  overrides: Partial<Record<WorkbenchModuleId, WorkbenchPlacement>> = {},
  hosts: WorkbenchHosts = BOTH_HOSTS,
): PlacedModule[] {
  return placeModules(contributions, { placements: placementsOf(wanted, overrides), hosts, devSurfaces: true });
}
