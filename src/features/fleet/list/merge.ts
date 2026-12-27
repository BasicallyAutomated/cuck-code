/**
 * The ONE Machines list (worker tunnel contract § 11): every machine the person may use, from two reads merged by id —
 * GET /v1/machines (who exists, the caller's level, leases, the owner's controls) and GET /v1/fleet (capacity, jobs,
 * the queue, pressure). The app's own host is the fleet's `hub` entry (HUB_DEVICE_ID = the fleet's HUB_MACHINE_ID);
 * a worker's fleet id is its machine id. A machine with no fleet entry has not reported capacity yet; a fleet entry
 * with no machine entry (an older server, a LAN swarm peer) still shows, with what the board knows.
 *
 * Pure: no React, no copy. The page and the tests share it.
 */
import {
  HUB_DEVICE_ID,
  type FleetData,
  type FleetMachine,
  type MachineConnection,
  type MachineEntry,
  type MachinesData,
} from '../../../api/contract/index.ts';

/** The state chip: Online, Busy (a running job or an open lease), Offline. */
export type RowState = 'online' | 'busy' | 'offline';

/** The fleet's second chip, when one applies. */
export type RowAlert = 'pressure' | 'paused';

export interface MachineRow {
  readonly id: string;
  readonly name: string;
  /** The app's own host (the fleet's `hub` entry). */
  readonly thisMachine: boolean;
  readonly entry: MachineEntry | null;
  readonly fleet: FleetMachine | null;
  /** How it reaches the app now; null: not connected. */
  readonly connection: MachineConnection | null;
  /** How its worker last connected, for an offline worker (null: not known). */
  readonly lastRoute: 'direct' | 'hub' | null;
  /** When it was last seen (null: not known). */
  readonly lastSeenAt: string | null;
  readonly state: RowState;
  readonly alert: RowAlert | null;
}

/** How a machine entry is connected, read from an older server too (no `connection`: from `online` and the fleet). */
export function connectionOf(entry: MachineEntry, fleet: FleetMachine | null): MachineConnection | null {
  if (entry.connection !== undefined) return entry.connection;
  if (!entry.online) return null;
  if (entry.ssh !== undefined) return { route: 'ssh' };
  // An AutoHUB agent an older server lists online: its own worker socket when the board has it, else the hub's relay.
  if (entry.hub !== undefined || entry.pairedVia === 'hub') {
    return { route: fleet?.online === true ? 'direct' : 'hub-relay' };
  }
  return { route: 'direct' };
}

function stateOf(
  connection: MachineConnection | null,
  fleet: FleetMachine | null,
  entry: MachineEntry | null,
): RowState {
  if (connection === null) return 'offline';
  const jobs = fleet?.jobs.length ?? 0;
  const leases = entry?.leases.length ?? 0;
  return jobs > 0 || leases > 0 ? 'busy' : 'online';
}

function alertOf(connection: MachineConnection | null, fleet: FleetMachine | null): RowAlert | null {
  if (connection === null || fleet === null) return null;
  if (fleet.paused) return 'paused';
  return fleet.pressureStep === 'normal' ? null : 'pressure';
}

function row(
  id: string,
  entry: MachineEntry | null,
  fleet: FleetMachine | null,
  hostName: string | null = null,
): MachineRow {
  const thisMachine = hostName !== null || (entry === null && fleet?.isHub === true);
  const connection: MachineConnection | null = thisMachine
    ? { route: 'host' }
    : entry !== null
      ? connectionOf(entry, fleet)
      : fleet?.online === true
        ? { route: 'direct' }
        : null;
  return {
    id,
    name: entry?.name ?? fleet?.label ?? hostName ?? id,
    thisMachine,
    entry,
    fleet,
    connection,
    lastRoute: entry?.lastRoute ?? null,
    lastSeenAt: entry?.lastSeenAt ?? null,
    state: stateOf(connection, fleet, entry),
    alert: alertOf(connection, fleet),
  };
}

/** This machine first, then the connected ones before the rest, then by name. */
function compareRows(a: MachineRow, b: MachineRow): number {
  if (a.thisMachine !== b.thisMachine) return a.thisMachine ? -1 : 1;
  const aOn = a.connection !== null;
  const bOn = b.connection !== null;
  if (aOn !== bOn) return aOn ? -1 : 1;
  return a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
}

export interface MergeOptions {
  /**
   * The host row's name when the board could not be read: this machine is still listed (with no capacity) so its
   * details keep its working trees (devices D8). Without it, no host row stands in.
   */
  readonly hostName?: string;
}

/** Every machine of either read, one row each, in the list's order. Either read may be missing (loading, failed). */
export function mergeMachines(
  machines: MachinesData | undefined,
  fleet: (Omit<FleetData, 'generatedAt'> & { readonly generatedAt?: string }) | undefined,
  options: MergeOptions = {},
): readonly MachineRow[] {
  const boardById = new Map((fleet?.machines ?? []).map((machine) => [machine.id, machine] as const));
  const rows = (machines?.machines ?? []).map((entry) => row(entry.id, entry, boardById.get(entry.id) ?? null));
  const listed = new Set(rows.map((entry) => entry.id));
  for (const machine of fleet?.machines ?? []) {
    if (!listed.has(machine.id)) rows.push(row(machine.id, null, machine));
  }
  if (fleet === undefined && options.hostName !== undefined && !listed.has(HUB_DEVICE_ID)) {
    rows.push(row(HUB_DEVICE_ID, null, null, options.hostName));
  }
  return rows.sort(compareRows);
}
