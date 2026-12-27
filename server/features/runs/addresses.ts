/**
 * Who reaches whom (pure), by the run's network mode (A4.2; src/api/contract/runs.ts › RunNetworkMode). A role with a
 * port is handed to every role started AFTER it, as `<ROLE>_ADDR`, only where it really is reachable:
 *
 *   same loopback unit        `127.0.0.1:<port>` (one sandbox; one machine's Direct roles) — every mode but `isolated`
 *   run network               `<role>:<port>` between two of the server host's sandbox roles (each its own sandbox on
 *                             the run's internal network, the role's name its DNS alias) — `run`
 *   relay                     `<role>:<port>` from a server-host sandbox role to a Direct role on a worker: a peer
 *                             relay on the run network pipes to that role's LAN address only — `run`
 *   LAN                       `<lan address>:<port>` between Direct roles on two machines — `run`, `lan`
 *
 * Anything else is unreachable: the edge is kept, marked, and says why, so a client that cannot find its server is
 * explained rather than silently broken. This is the ONE place reachability is decided; the hosts (./hub-host.ts)
 * build exactly the networks it assumes, and verify-runs' network checks prove each edge both ways.
 */
import type { RunEdge, RunEdgeVia, RunNetworkMode, RunPlacement } from '../../../src/api/contract/runs.ts';
import { addressVariable } from './spec.ts';

export const DEFAULT_NETWORK: RunNetworkMode = 'lan';

export interface PlacedRole {
  readonly name: string;
  readonly placement: RunPlacement;
  readonly unit: string;
  readonly lanHost: string | null;
  readonly port: number | null;
}

export type Reach =
  { readonly address: string; readonly via: RunEdgeVia } | { readonly address: null; readonly why: string };

const unreachable = (why: string): Reach => ({ address: null, why });

/** How `consumer` reaches `provider` under `mode`, or why it cannot. */
export function reach(mode: RunNetworkMode, consumer: PlacedRole, provider: PlacedRole): Reach {
  if (provider.port === null) return unreachable(`${provider.name} has no port.`);
  const port = String(provider.port);
  if (mode === 'isolated') return unreachable('The run is isolated: every role is alone.');
  if (consumer.unit === provider.unit) return { address: `127.0.0.1:${port}`, via: 'loopback' };
  if (mode === 'none') return unreachable('The run’s network is none: only roles in one sandbox or on one machine.');
  const bothDirect = consumer.placement === 'worker-direct' && provider.placement === 'worker-direct';
  if (bothDirect && provider.lanHost !== null) return { address: `${provider.lanHost}:${port}`, via: 'lan' };
  if (bothDirect) return unreachable(`${provider.name}’s machine has no LAN address.`);
  if (mode === 'lan')
    return unreachable('A sandbox reaches nothing outside itself in lan mode; choose the run network.');
  // mode === 'run'
  if (consumer.placement === 'hub-sandbox' && provider.placement === 'hub-sandbox')
    return { address: `${provider.name}:${port}`, via: 'run-network' };
  if (consumer.placement === 'hub-sandbox' && provider.placement === 'worker-direct') {
    return provider.lanHost === null
      ? unreachable(`${provider.name}’s machine has no LAN address for the relay.`)
      : { address: `${provider.name}:${port}`, via: 'relay' };
  }
  if (provider.placement === 'hub-sandbox')
    return unreachable('Nothing outside the server host reaches into its sandboxes: no inbound door.');
  return unreachable('A sandbox on a worker does not join the run network yet.');
}

/** How `consumer` reaches `provider`, or null when it cannot (the run's mode defaults to `lan`). */
export function addressFor(
  consumer: PlacedRole,
  provider: PlacedRole,
  mode: RunNetworkMode = DEFAULT_NETWORK,
): string | null {
  return reach(mode, consumer, provider).address;
}

/** The address a role shows on its card (the widest it can be reached at), or null. */
export function shownAddress(role: PlacedRole, mode: RunNetworkMode = DEFAULT_NETWORK): string | null {
  if (role.port === null || mode === 'isolated') return null;
  if (mode !== 'none' && role.placement === 'worker-direct' && role.lanHost !== null)
    return `${role.lanHost}:${String(role.port)}`;
  if (mode === 'run' && role.placement === 'hub-sandbox') return `${role.name}:${String(role.port)}`;
  return `127.0.0.1:${String(role.port)}`;
}

/** The roles a server-host sandbox reaches through a peer relay (`run` mode): Direct roles with a LAN address. */
export function relayPeers(mode: RunNetworkMode, roles: readonly PlacedRole[]): readonly PlacedRole[] {
  if (mode !== 'run') return [];
  return roles.filter((role) => role.placement === 'worker-direct' && role.port !== null && role.lanHost !== null);
}

/** The variables `consumer` starts with, and one edge per earlier role with a port. */
export function addressesFor(
  consumer: PlacedRole,
  earlier: readonly PlacedRole[],
  mode: RunNetworkMode = DEFAULT_NETWORK,
): { readonly env: Readonly<Record<string, string>>; readonly edges: readonly RunEdge[] } {
  const env: Record<string, string> = {};
  const edges: RunEdge[] = [];
  for (const provider of earlier) {
    if (provider.port === null || provider.name === consumer.name) continue;
    const variable = addressVariable(provider.name);
    const found = reach(mode, consumer, provider);
    if (found.address !== null) env[variable] = found.address;
    edges.push({
      consumer: consumer.name,
      provider: provider.name,
      variable,
      reachable: found.address !== null,
      via: found.address === null ? null : found.via,
      why: found.address === null ? found.why : null,
    });
  }
  return { env, edges };
}
