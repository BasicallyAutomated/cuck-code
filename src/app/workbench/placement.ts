/**
 * Placement resolution — pure, so a test can prove "memory placed X shows in X and nowhere else". The enabled
 * features' manifests contribute modules (`workbench: [...]`); config/workbench.ts (or a test's list) says where each
 * one wants to be; the hosts that ship decide where it can be:
 *
 *  - `'off'`, or a dev-only module outside dev surfaces: not placed (no route, nav, section or command).
 *  - `'lab'` without the Lab shipping, `'admin'` without the admin console: on its owner's page (`'owner'`).
 *  - `'owner'` for a module the Lab owns: the Lab is its owner's page (`'lab'`).
 *
 * The placed list is in config/workbench.ts order: the order inside a Lab group, on an owner's page, in Settings.
 */
import type { WorkbenchModuleId, WorkbenchPlacement } from '../../../config/workbench.ts';
import type { RouteId } from '../route-paths.ts';
import type { PlacedWhere, WorkbenchModule } from './module.ts';

/** Where each module wants to be (config/workbench.ts's WORKBENCH; tests pass their own). */
export type WorkbenchPlacements = Readonly<Partial<Record<WorkbenchModuleId, WorkbenchPlacement>>>;

/** A module, its owner and where it shows in this build. */
export interface PlacedModule {
  readonly module: WorkbenchModule;
  /** The feature that contributes it (its manifest's id). */
  readonly owner: RouteId;
  readonly placement: PlacedWhere;
}

/** The hosts that ship (the Lab and the admin console are features: config/features.ts). */
export interface WorkbenchHosts {
  readonly lab: boolean;
  readonly admin: boolean;
}

/**
 * The Lab's feature id: a module it owns lives on its page, the Lab. A plain string, not a RouteId: the lab feature
 * can be removed (`pnpm feature:remove lab`), and then nothing is placed `'lab'`.
 */
export const LAB_HOST = 'lab' as string;
/** The admin console's feature id (a plain string too: the admin feature can be removed). */
export const ADMIN_HOST = 'admin' as string;

/** Where a module that wants `wanted` shows, given its owner and the hosts that ship; null = nowhere ('off'). */
export function resolvePlacement(
  wanted: WorkbenchPlacement,
  owner: RouteId,
  hosts: WorkbenchHosts,
): PlacedWhere | null {
  switch (wanted) {
    case 'off':
      return null;
    case 'lab':
      return hosts.lab ? 'lab' : 'owner';
    case 'admin':
      return hosts.admin ? 'admin' : owner === LAB_HOST ? 'lab' : 'owner';
    case 'owner':
      return owner === LAB_HOST ? 'lab' : 'owner';
    case 'tab':
    case 'settings':
      return wanted;
  }
}

/** One contributing feature: its id and its modules (the manifest's `workbench`). */
export interface WorkbenchContribution {
  readonly owner: RouteId;
  readonly modules: readonly WorkbenchModule[];
}

export interface PlaceOptions {
  readonly placements: WorkbenchPlacements;
  readonly hosts: WorkbenchHosts;
  /** `__DEV_SURFACES__`: dev-only modules are placed only with it. */
  readonly devSurfaces: boolean;
}

/** Every contributed module that shows, with where; in placement-list order. Throws on a duplicate or unlisted id. */
export function placeModules(
  contributions: readonly WorkbenchContribution[],
  { placements, hosts, devSurfaces }: PlaceOptions,
): PlacedModule[] {
  const order = Object.keys(placements);
  const seen = new Set<string>();
  const placed: PlacedModule[] = [];
  for (const { owner, modules } of contributions) {
    for (const module of modules) {
      if (seen.has(module.id)) throw new Error(`workbench: module ${module.id} is contributed twice`);
      seen.add(module.id);
      const wanted = placements[module.id];
      if (wanted === undefined) throw new Error(`workbench: module ${module.id} has no line in config/workbench.ts`);
      if (module.devOnly === true && !devSurfaces) continue;
      const placement = resolvePlacement(wanted, owner, hosts);
      if (placement !== null) placed.push({ module, owner, placement });
    }
  }
  return placed.sort((a, b) => order.indexOf(a.module.id) - order.indexOf(b.module.id));
}
