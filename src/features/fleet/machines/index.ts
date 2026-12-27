/**
 * A paired machine's own part of the Machines page (A3.7): adding a machine (pair with a code, add over SSH), a
 * machine's badges, facts and controls in its details, and a device's working trees. Its catalog
 * (src/copy/en/machines.ts) loads with the fleet tab (src/features/fleet/feature.ts's `copy`).
 */
export { AddMachine } from './AddMachine.tsx';
export { DeviceTrees } from './DeviceTrees.tsx';
export { MachineAccess } from './MachineAccess.tsx';
export { MachineCommandRules } from './MachineCommandRules.tsx';
export { MachineBadges, MachineFacts, MachinePart } from './MachinePart.tsx';
export { MACHINES_QUERY_KEY, useMachines } from './use-machines.ts';
