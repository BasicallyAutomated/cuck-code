/**
 * The proxy's decision for one destination, before any connection (A4b.3). The order is fixed and each step can
 * only refuse; the last allows:
 *
 *   1. no policy for this sandbox, or its egress closed by a canary          → refused
 *   2. `<name>.routes.internal`: a named route the policy lists and the runner configured → that route's target
 *      (the ONE way to a private address: the hub's or the host's service the operator named)
 *   3. an IP literal                                                          → refused (a policy names hosts)
 *   4. the hub's own hostnames (the runner's hubUrl, its configured denyHosts) → refused, whatever the policy says
 *   5. the policy's block list                                                → refused (a block wins)
 *   6. on the policy's allow list                                             → resolve, any method
 *   7. on the policy's asset list (a page's fonts and libraries, PAGE_ASSET_HOSTS): GET or HEAD in plain form →
 *      resolve; anything else, a CONNECT tunnel included (it hides what it sends)  → refused (`get_only`)
 *   8. otherwise                                                              → refused (not on the allow list)
 *
 *   Steps 6 and 7 then: resolve, and connect only if EVERY address is public (./addresses: no RFC 1918, loopback,
 *      link-local, CGNAT, ULA or special-purpose range), to the address that was checked (no second lookup)
 */
import { isIP } from 'node:net';
import { matchesAny, ROUTE_SUFFIX, type EgressPolicy } from './policy.ts';

export type EgressReason =
  | 'allowed'
  | 'no_policy'
  | 'canary'
  | 'canary_closed'
  | 'route_not_allowed'
  | 'ip_literal'
  | 'hub'
  | 'blocked'
  | 'not_allowed'
  | 'get_only'
  | 'private_address'
  | 'dns_failed'
  | 'connect_failed'
  | 'bad_request';

/** Every reason but `allowed`: what a refusal can say. */
export type Refusal = Exclude<EgressReason, 'allowed'>;

export interface NamedRoute {
  readonly host: string;
  readonly port: number;
}

export interface EgressSettings {
  /** Hostnames that are the hub or this host, always refused (lower case; `*.x` patterns allowed). */
  readonly denyHosts: readonly string[];
  readonly routes: Readonly<Record<string, NamedRoute>>;
}

export type Decision =
  | { readonly kind: 'route'; readonly route: string; readonly target: NamedRoute }
  | { readonly kind: 'resolve' }
  | { readonly kind: 'refuse'; readonly reason: Refusal };

/** The only methods an asset host is reached with: reads that carry no body. */
export const ASSET_METHODS: ReadonlySet<string> = new Set(['GET', 'HEAD']);

const HOST = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/;

/** A denyHosts entry matches the name and every name below it (`hub.example` refuses `git.hub.example` too). */
function denied(settings: EgressSettings, host: string): boolean {
  return settings.denyHosts.some((entry) => {
    const name = entry.startsWith('*.') ? entry.slice(2) : entry;
    return host === name || host.endsWith(`.${name}`);
  });
}

export function decide(
  policy: EgressPolicy | null,
  closed: boolean,
  settings: EgressSettings,
  host: string,
  port: number,
  /** `CONNECT` for a tunnel, else the plain request's method (an asset host takes GET and HEAD only). */
  method = 'CONNECT',
): Decision {
  if (policy === null) return { kind: 'refuse', reason: 'no_policy' };
  if (closed) return { kind: 'refuse', reason: 'canary_closed' };
  if (host.endsWith(ROUTE_SUFFIX)) {
    const name = host.slice(0, -ROUTE_SUFFIX.length);
    const target = settings.routes[name];
    if (target === undefined || !policy.routes.includes(name)) return { kind: 'refuse', reason: 'route_not_allowed' };
    return { kind: 'route', route: name, target };
  }
  const bare = host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host;
  if (isIP(bare) !== 0) return { kind: 'refuse', reason: 'ip_literal' };
  if (!HOST.test(host) || port < 1 || port > 65535) return { kind: 'refuse', reason: 'bad_request' };
  if (denied(settings, host)) return { kind: 'refuse', reason: 'hub' };
  if (matchesAny(policy.block, host, port)) return { kind: 'refuse', reason: 'blocked' };
  if (matchesAny(policy.allow, host, port)) return { kind: 'resolve' };
  if (matchesAny(policy.assets, host, port))
    return ASSET_METHODS.has(method.toUpperCase()) ? { kind: 'resolve' } : { kind: 'refuse', reason: 'get_only' };
  return { kind: 'refuse', reason: 'not_allowed' };
}
