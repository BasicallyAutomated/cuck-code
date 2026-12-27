/** Whether a list row is a LAN swarm peer (L.23) rather than a machine of this app. */
import { useSwarmPeer } from '../board/index.ts';
import type { MachineRow } from './merge.ts';

/**
 * A LAN swarm peer: another copy of the app the board lists (no paired entry), not a worker of this app. It gets no
 * route badge or sentence ("over your network" would describe a worker); its swarm tag and note say what it is.
 */
export function useIsSwarmPeer(row: MachineRow): boolean {
  const peer = useSwarmPeer(row.id);
  return peer !== null && row.entry === null && !row.thisMachine;
}
