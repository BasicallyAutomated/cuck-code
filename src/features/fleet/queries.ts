/**
 * The fleet page's server state, shared by its hooks (use-fleet.ts, machines/use-machines.ts) and its manifest's `prefetch`
 * (feature.ts), so the key and the request cannot drift apart. Light on purpose (no React, no copy): the manifest
 * is part of the entry chunk.
 */
import { queryOptions } from '@tanstack/react-query';
import type { ApiClient } from '../../api/index.ts';
import { MACHINES_QUERY_KEY } from '../../app/shell/account/admins-only.ts';

/** TanStack Query key owned by the fleet page. */
export const FLEET_QUERY_KEY = ['fleet'] as const;

/**
 * The board is live: while it is open it is read every 10 s. It was 2 s (the sampling rate of a watched machine), and
 * the page re-drew the whole board each time: a job, a pause or a reservation change still shows within a poll.
 */
export const FLEET_REFRESH_MS = 10_000;

/** /v1/fleet: the page's primary query. */
export function fleetQuery(api: ApiClient) {
  return queryOptions({
    queryKey: FLEET_QUERY_KEY,
    queryFn: ({ signal }) => api.getFleet({ signal }),
    refetchInterval: FLEET_REFRESH_MS,
  });
}

/**
 * GET /v1/machines (A3.7), the list's other read: its key is the shell's too (accounts phase 5: whether someone who is
 * not an admin has machines assigned to them, src/app/shell/account/account-access.ts), so the page opens on that answer.
 */
export { MACHINES_QUERY_KEY };

/**
 * Online state and leases change under the panel: read it every 30 s while it is open (a change of its own answers at
 * once; the board above shows a machine going offline within its own poll).
 */
export const MACHINES_REFRESH_MS = 30_000;

export function machinesQuery(api: ApiClient) {
  return queryOptions({
    queryKey: MACHINES_QUERY_KEY,
    queryFn: ({ signal }) => api.listMachines({ signal }),
    refetchInterval: MACHINES_REFRESH_MS,
  });
}

/** The LAN swarm (L.23): which of the board's machines are other copies of the app on this network. */
export const FLEET_SWARM_QUERY_KEY = ['fleet', 'swarm'] as const;

/** /v1/swarm, read as often as beacons come; refused (the old hosted build, not ready) means no machine is a peer. */
export function fleetSwarmQuery(api: ApiClient) {
  return queryOptions({
    queryKey: FLEET_SWARM_QUERY_KEY,
    queryFn: ({ signal }) => api.getSwarm({ signal }),
    // Peers come and go slowly (a beacon is minutes): every 30 s while the board is open.
    refetchInterval: 30_000,
    retry: false,
  });
}
