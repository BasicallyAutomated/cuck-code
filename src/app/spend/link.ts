/**
 * Where links to the Spending tab go: the `spend` workbench module wherever config/workbench.ts places it (its own
 * tab by default), with its params (`{ limit: <id> }` opens a limit's editor); null while it does not ship.
 */
import { moduleAddress } from '../workbench/addresses.ts';
import { APP_WORKBENCH } from '../workbench/hosts.ts';
import type { PlacedModule } from '../workbench/placement.ts';

/** The Spending module's address, or null. `workbench` is the test seam (default: this build's placed modules). */
export function spendPath(
  params: Readonly<Record<string, string>> = {},
  workbench: readonly PlacedModule[] = APP_WORKBENCH,
): string | null {
  const spend = workbench.find((placed) => placed.module.id === 'spend');
  return spend === undefined ? null : moduleAddress(spend, params);
}
