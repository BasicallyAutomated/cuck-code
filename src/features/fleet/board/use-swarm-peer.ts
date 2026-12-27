/** Which linked copy of the app on this network a board machine is (the LAN swarm, L.23), read from /v1/swarm. */
import { useQuery } from '@tanstack/react-query';
import type { SwarmInstance } from '../../../api/contract/index.ts';
import { useServices } from '../../../app/services.ts';
import { fleetSwarmQuery } from '../queries.ts';

/** The linked instance a board machine is, or null. */
export function useSwarmPeer(machineId: string): SwarmInstance | null {
  const { api } = useServices();
  const swarm = useQuery(fleetSwarmQuery(api));
  return swarm.data?.instances.find((instance) => instance.linked && instance.machineId === machineId) ?? null;
}
