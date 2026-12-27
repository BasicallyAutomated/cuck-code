/**
 * Where the settings' memory links go: the Memory module (the deep view) wherever config/workbench.ts places it —
 * the Lab, the Agents page, its own tab, the admin console — or nowhere while it does not ship, or while it is itself
 * a settings section (the dialog is already open on it).
 */
import { moduleAddress } from '../../../app/workbench/addresses.ts';
import { APP_WORKBENCH } from '../../../app/workbench/hosts.ts';
import type { PlacedModule } from '../../../app/workbench/placement.ts';

/** The Memory module's address, or null. `workbench` is the test seam (default: this build's placed modules). */
export function manageMemoryPath(workbench: readonly PlacedModule[] = APP_WORKBENCH): string | null {
  const memory = workbench.find((placed) => placed.module.id === 'memory');
  return memory === undefined || memory.placement === 'settings' ? null : moduleAddress(memory);
}
