/**
 * What the hosts read: this build's placed modules (APP_FEATURES.workbench), grouped for the Lab's navigation, and
 * the link data for modules a host does not show. Hosts import this; manifests import ./module.ts only (this module
 * reads the derived features, which read the manifests).
 */
import { t, type PlainCopyKey } from '../../copy/index.ts';
import type { WorkbenchNavGroup } from '@cuckcode/ui';
import { APP_FEATURES } from '../features/registry.ts';
import { moduleAddress } from './addresses.ts';
import { WORKBENCH_GROUPS } from './groups.ts';
import type { PlacedWhere } from './module.ts';
import type { PlacedModule } from './placement.ts';

/** This build's placed modules, in config/workbench.ts order. */
export const APP_WORKBENCH: readonly PlacedModule[] = APP_FEATURES.workbench;

/** The Lab's navigation: its modules under their groups, in WORKBENCH_GROUPS order (empty groups left out). */
export function labNavGroups(modules: readonly PlacedModule[], describe = false): WorkbenchNavGroup[] {
  return WORKBENCH_GROUPS.map((group) => ({
    id: group.id,
    title: t(group.titleKey),
    items: modules
      .filter((placed) => placed.module.group === group.id)
      .map((placed) => ({
        id: placed.module.id,
        label: t(placed.module.titleKey),
        to: moduleAddress(placed),
        icon: placed.module.icon,
        ...(describe ? { description: t(placed.module.descriptionKey) } : {}),
      })),
  })).filter((group) => group.items.length > 0);
}

/** Where a module lives, in words (a heading over the links to modules elsewhere). */
const HOST_TITLES: Readonly<Record<PlacedWhere, PlainCopyKey>> = {
  lab: 'workbench.elsewhere.inLab',
  owner: 'workbench.elsewhere.inLab',
  tab: 'workbench.elsewhere.inTab',
  settings: 'workbench.elsewhere.inSettings',
  admin: 'workbench.elsewhere.inAdmin',
};

const HOST_ORDER: readonly PlacedWhere[] = ['lab', 'tab', 'settings', 'admin'];

/** Links to `modules` (an owner's modules shown somewhere else), grouped by where they live, each described. */
export function elsewhereGroups(modules: readonly PlacedModule[]): WorkbenchNavGroup[] {
  return HOST_ORDER.map((where) => ({
    id: where,
    title: t(HOST_TITLES[where]),
    items: modules
      .filter((placed) => placed.placement === where)
      .map((placed) => ({
        id: placed.module.id,
        label: t(placed.module.titleKey),
        to: moduleAddress(placed),
        icon: placed.module.icon,
        description: t(placed.module.descriptionKey),
      })),
  })).filter((group) => group.items.length > 0);
}
