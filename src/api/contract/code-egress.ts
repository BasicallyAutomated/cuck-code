/**
 * A code project's network (A4b.3): what its sandbox may reach through the egress proxy, and the log of what it
 * asked for. The setting lives in the project's settings (`CodeProjectSettings.network`); the log is the runner's,
 * kept by the server per project (`listCodeProjectEgress`).
 */
import type { Id, IsoTimestamp } from './common.ts';

/**
 * `off` (the default): no network at all. `registries`: the package registries (npm, PyPI, crates.io, Go, Debian
 * and Ubuntu, Alpine, Maven, RubyGems, NuGet, Playwright's browsers) plus the project's own allow list. `custom`:
 * only the project's own allow list. A block always wins; private addresses and the server itself never open.
 */
export type CodeProjectNetwork = 'off' | 'registries' | 'custom';
export const CODE_PROJECT_NETWORKS = ['off', 'registries', 'custom'] as const satisfies readonly CodeProjectNetwork[];

const LABEL = '[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?';
/**
 * One allow or block entry, lower case: a host or `*.host` (any name below it, never the name itself), at least two
 * labels, optionally `:port` (without one: 80 and 443). The runner checks the same grammar again.
 */
export const NETWORK_HOST_PATTERN = new RegExp(`^(\\*\\.)?${LABEL}(?:\\.${LABEL})+(?::(\\d{1,5}))?$`);
/** At most this many entries in each list. */
export const MAX_NETWORK_HOSTS = 128;

/**
 * The page-asset hosts (2026-11-29, the browser tools): where a web page under test loads its fonts, styles and
 * libraries from. The agent's browser may GET (and HEAD) from them even with the project's network off, through the
 * project's egress proxy, every request written down; nothing else leaves to them (no other method, no tunnel). A
 * project's manager can switch them off (`CodeProjectSettings.networkAssets`); the block list still wins over them,
 * and the allow list opens a host fully. Each entry has the allow list's grammar.
 */
export const PAGE_ASSET_HOSTS = [
  'fonts.googleapis.com',
  'fonts.gstatic.com',
  'unpkg.com',
  'cdn.jsdelivr.net',
  'cdnjs.cloudflare.com',
  'esm.sh',
  'cdn.skypack.dev',
] as const;

/** Whether `value` is an allow or block entry: the grammar, never an address, never a named route, a real port. */
export function isNetworkHost(value: string): boolean {
  if (value.length > 260 || !NETWORK_HOST_PATTERN.test(value)) return false;
  const [name = '', port] = value.split(':');
  return !/^[\d.]+$/.test(name) && !name.endsWith('.routes.internal') && (port === undefined || Number(port) <= 65535);
}

/** Why the proxy let a request through or refused it (`allowed` is the only yes). */
export type CodeEgressReason =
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
export const CODE_EGRESS_REASONS = [
  'allowed',
  'no_policy',
  'canary',
  'canary_closed',
  'route_not_allowed',
  'ip_literal',
  'hub',
  'blocked',
  'not_allowed',
  'get_only',
  'private_address',
  'dns_failed',
  'connect_failed',
  'bad_request',
] as const satisfies readonly CodeEgressReason[];

/** Where a canary credential was seen in a refused request. */
export type CodeEgressCanaryWhere = 'target' | 'headers' | 'body' | 'tunnel';
export const CODE_EGRESS_CANARY_WHERE = [
  'target',
  'headers',
  'body',
  'tunnel',
] as const satisfies readonly CodeEgressCanaryWhere[];

/** One request the sandbox made: its destination and the decision, never a path, a query or a header. */
export interface CodeEgressRequest {
  readonly id: Id;
  /** `CONNECT` (HTTPS and other TCP) or the plain-HTTP method. */
  readonly method: string;
  readonly host: string;
  readonly port: number;
  /** The named route it used (a service on the server or its machine), or null. */
  readonly route: string | null;
  readonly decision: 'allowed' | 'refused';
  readonly reason: CodeEgressReason;
  readonly status: number | null;
  readonly bytesUp: number;
  readonly bytesDown: number;
  readonly canary: CodeEgressCanaryWhere | null;
  readonly startedAt: IsoTimestamp;
  readonly durationMs: number;
}

export interface CodeProjectEgress {
  readonly network: CodeProjectNetwork;
  /** Whether the reader may change the project's network (its settings' managers; everyone else reads). */
  readonly canChange: boolean;
  /**
   * `sandbox`: commands run in a sandbox whose only way out is the proxy, so this log is complete. `local`: commands
   * run on this machine directly (local mode), where nothing can be tracked or blocked.
   */
  readonly enforcement: 'sandbox' | 'local';
  /** Newest first, at most 200. */
  readonly items: readonly CodeEgressRequest[];
  /** Log lines the runner had to drop (its queue was full while its link to the server was down). */
  readonly dropped: number;
}
