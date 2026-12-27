/**
 * One line of a sandbox's egress log (A4b.3): every request its proxy saw, allowed or refused, written when it
 * ends. It names the destination host and port, never a path, a query or a header (those carry tokens), and a
 * canary trip says WHERE the canary was seen, never its value. The runner sends each entry to the hub (an `egress`
 * frame, ./../dialback.ts), which keeps them (server/features/sandbox-egress).
 */
import type { CanaryWhere } from './canary.ts';
import type { EgressReason } from './decide.ts';

/**
 * Which process asked, when it said (A4b.2): `preview` is a preview's dev server, started by the hub with proxy
 * variables that name it (./relay.ts › proxyEnv). Self-reported by a process inside the sandbox, so it only sorts the
 * project's OWN rows between its surfaces; the policy and the blocks apply the same either way.
 */
export const EGRESS_CLIENTS = ['preview'] as const;
export type EgressClient = (typeof EGRESS_CLIENTS)[number];

export interface EgressLogEntry {
  readonly requestId: string;
  readonly sandboxId: string;
  readonly projectId: string;
  /** `CONNECT` for a tunnel (HTTPS), else the plain-HTTP method. */
  readonly method: string;
  readonly host: string;
  readonly port: number;
  /** The named route used, or null. */
  readonly route: string | null;
  readonly decision: 'allowed' | 'refused';
  readonly reason: EgressReason;
  /** The upstream's HTTP status (plain HTTP), 200 for an opened tunnel, the proxy's own for a refusal. */
  readonly status: number | null;
  readonly bytesUp: number;
  readonly bytesDown: number;
  readonly canary: CanaryWhere | null;
  readonly startedAt: string;
  readonly durationMs: number;
  /** Who in the sandbox asked, when it named itself (absent or null: the sandbox's own commands). */
  readonly client?: EgressClient | null;
}

/** One sentence per refusal, in the 403 the sandbox's tool sees (the hub renders its own copy from `reason`). */
export const REFUSAL_TEXT: Readonly<Record<Exclude<EgressReason, 'allowed'>, string>> = {
  no_policy: 'this sandbox has no egress policy, so nothing leaves it',
  canary: 'a canary credential was in the request; this sandbox’s egress is now closed',
  canary_closed: 'this sandbox’s egress was closed after a canary credential was seen',
  route_not_allowed: 'that named route is not open to this project',
  ip_literal: 'an address was named; the policy names hosts only',
  hub: 'that host is the hub or this machine; reach it through a named route',
  blocked: 'that host is on this project’s block list',
  not_allowed: 'that host is not on this project’s allow list',
  get_only:
    'that host is one of the page-asset hosts, reached only by a plain GET or HEAD (a browser’s font or script ' +
    'load), never a tunnel or another method',
  private_address: 'that host resolves to a private, loopback or link-local address',
  dns_failed: 'that host could not be resolved',
  connect_failed: 'the connection to that host failed',
  bad_request: 'the proxy could not read that request',
};
