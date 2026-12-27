/**
 * Which connections a machine's details set the level of, and how each reaches the machine (./MachineAccess.tsx).
 * Pure: no React, no copy. The page and the tests share it.
 */
import type { MachineAccessLevel, MachineDevice, MachineEntry } from '../../../api/contract/index.ts';

/** How a connection reaches the machine, as the label words it: over SSH, by its AutoHUB agent, by a paired worker. */
export type ConnectionVia = 'ssh' | 'agent' | 'worker';

export function connectionVia(machine: MachineEntry): ConnectionVia {
  if (machine.ssh !== undefined) return 'ssh';
  if (machine.hub !== undefined) return 'agent';
  return 'worker';
}

/**
 * The connections whose level the person may set in `machine`'s details: `machine` first, then the machine's other
 * connections (the device's routes, in its order), each only when the person manages it and the server sends its
 * ceiling.
 */
export function accessConnections(
  machine: MachineEntry,
  devices: readonly MachineDevice[],
  entries: readonly MachineEntry[],
): readonly (MachineEntry & { readonly ceiling: MachineAccessLevel })[] {
  const device = machine.deviceId === undefined ? undefined : devices.find((d) => d.id === machine.deviceId);
  const others = (device?.routes ?? [])
    .filter((machineId) => machineId !== machine.id)
    .map((machineId) => entries.find((entry) => entry.id === machineId))
    .filter((entry): entry is MachineEntry => entry !== undefined);
  return [machine, ...others].filter(
    (entry): entry is MachineEntry & { readonly ceiling: MachineAccessLevel } =>
      entry.canManage && entry.ceiling !== undefined,
  );
}
