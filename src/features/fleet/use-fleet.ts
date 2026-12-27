/**
 * The fleet page's server state: one TanStack query over /v1/fleet (`api.getFleet`, ./queries.ts), without its
 * `generatedAt` (./memo.ts), so a poll that changed nothing re-renders nothing. Off (`enabled` false) for someone who
 * is not one of this app's admins: the engine refuses them the board (accounts phase 5), so it is never asked.
 */
import { useQuery } from '@tanstack/react-query';
import { useServices } from '../../app/services.ts';
import { boardOf } from './memo.ts';
import { fleetQuery } from './queries.ts';

export { FLEET_QUERY_KEY } from './queries.ts';

export function useFleet(enabled = true) {
  const { api } = useServices();
  return useQuery({ ...fleetQuery(api), select: boardOf, enabled });
}
