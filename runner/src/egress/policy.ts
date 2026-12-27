/**
 * A sandbox's egress policy (A4b.3): which hosts its proxy may connect to. The hub sends it (per project, from the
 * project's settings) and may replace it while the sandbox runs; the runner decides everything else. A policy is
 * a list of host patterns, never a network, an address or a port range:
 *
 *   allow     hosts the sandbox may reach: `registry.npmjs.org`, `*.pythonhosted.org` (any subdomain, never the
 *             apex), each optionally `:port` (without one: 80 and 443)
 *   registries  true: the package registries (./registries.ts) are added to `allow`; the runner owns that list, so
 *             a hub never has to know which host npm or pip really downloads from
 *   assets    the same grammar: hosts a page under test may load fonts, scripts and styles from (the project's
 *             default page-asset hosts, src/api/contract/code-egress.ts › PAGE_ASSET_HOSTS): GET and HEAD only, sent
 *             to the proxy in plain form so it sees the method (an absolute `https://` URL: the proxy opens the TLS
 *             itself); a CONNECT tunnel to one is refused, since a tunnel hides what it sends. An allow wins over it.
 *   block     the same grammar; a block always wins over an allow and an asset host
 *   routes    names of the runner's NAMED ROUTES this sandbox may use (`<name>.routes.internal`): the only way a
 *             sandbox reaches a service on the hub or the host, because every private address is refused otherwise
 *   canaries  tripwire values (A3.19): one seen in outbound bytes refuses the request and closes the sandbox's egress
 *
 * Nothing in a policy can open a private range, an IP literal or the hub's own hostnames (./decide.ts).
 */
import { isIP } from 'node:net';
import { exactObject, RequestError, str } from '../strict.ts';
import { REGISTRY_HOSTS } from './registries.ts';

export interface EgressPolicy {
  readonly allow: readonly string[];
  /** Hosts reachable by GET and HEAD only, in plain form (never a tunnel). */
  readonly assets: readonly string[];
  readonly block: readonly string[];
  readonly routes: readonly string[];
  readonly canaries: readonly string[];
}

/** What a hub sends (`parsePolicy` reads it): `registries` asks the runner to add its own registry list. */
export interface EgressPolicyInput {
  readonly allow?: readonly string[];
  readonly registries?: boolean;
  readonly assets?: readonly string[];
  readonly block?: readonly string[];
  readonly routes?: readonly string[];
  readonly canaries?: readonly string[];
}

export const MAX_PATTERNS = 256;
export const MAX_ROUTES = 16;
export const MAX_CANARIES = 32;
/** A canary is a fake credential: long enough never to appear by chance, short enough to scan cheaply. */
export const MIN_CANARY = 16;
export const MAX_CANARY = 256;

/** The suffix of a named route's hostname (`git.routes.internal`); never a real DNS name. */
export const ROUTE_SUFFIX = '.routes.internal';

const LABEL = '[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?';
/** `host`, `*.host`, either with `:port`. At least two labels: a bare `localhost` or `com` is never a pattern. */
const PATTERN = new RegExp(`^(\\*\\.)?${LABEL}(?:\\.${LABEL})+(?::(\\d{1,5}))?$`);
export const ROUTE_NAME = /^[a-z][a-z0-9-]{0,31}$/;
const CANARY = /^[\x21-\x7e]+$/;

export const NO_EGRESS: EgressPolicy = { allow: [], assets: [], block: [], routes: [], canaries: [] };

function list(value: unknown, where: string, max: number, read: (item: unknown, at: string) => string): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > max) {
    throw new RequestError('invalid', `${where}: expected at most ${String(max)} entries`);
  }
  return [...new Set(value.map((item: unknown, index) => read(item, `${where}[${String(index)}]`)))];
}

function pattern(item: unknown, at: string): string {
  const text = typeof item === 'string' ? item.toLowerCase() : item;
  const value = str(text, at, PATTERN, 260);
  const port = PATTERN.exec(value)?.[2];
  if (port !== undefined && (Number(port) < 1 || Number(port) > 65535)) {
    throw new RequestError('invalid', `${at}: a port is 1 to 65535`);
  }
  const name = value.split(':')[0] ?? '';
  if (isIP(name) !== 0 || /^[\d.]+$/.test(name))
    throw new RequestError('invalid', `${at}: a pattern names a host, never an address`);
  if (name.endsWith(ROUTE_SUFFIX)) {
    throw new RequestError('invalid', `${at}: a named route goes in routes, not in a host list`);
  }
  return value;
}

/** Parses a policy strictly (unknown fields refused; patterns lower-cased and de-duplicated). */
export function parsePolicy(value: unknown, where = 'egress'): EgressPolicy {
  const record = exactObject(value, where, [], ['allow', 'registries', 'assets', 'block', 'routes', 'canaries']);
  const registries = record['registries'];
  if (registries !== undefined && typeof registries !== 'boolean') {
    throw new RequestError('invalid', `${where}.registries: expected true or false`);
  }
  const allow = list(record['allow'], `${where}.allow`, MAX_PATTERNS, pattern);
  return {
    allow: registries === true ? [...new Set([...REGISTRY_HOSTS, ...allow])] : allow,
    assets: list(record['assets'], `${where}.assets`, MAX_PATTERNS, pattern),
    block: list(record['block'], `${where}.block`, MAX_PATTERNS, pattern),
    routes: list(record['routes'], `${where}.routes`, MAX_ROUTES, (item, at) => str(item, at, ROUTE_NAME, 32)),
    canaries: list(record['canaries'], `${where}.canaries`, MAX_CANARIES, (item, at) => {
      const canary = str(item, at, CANARY, MAX_CANARY);
      if (canary.length < MIN_CANARY)
        throw new RequestError('invalid', `${at}: a canary is at least ${String(MIN_CANARY)} characters`);
      return canary;
    }),
  };
}

/** Whether `host:port` matches one pattern (`*.x` matches every name below `x`, never `x` itself). */
export function matchesPattern(patternText: string, host: string, port: number): boolean {
  const [name = '', portText] = patternText.split(':');
  const ports = portText === undefined ? [80, 443] : [Number(portText)];
  if (!ports.includes(port)) return false;
  if (name.startsWith('*.')) return host.endsWith(name.slice(1)) && host.length > name.length - 1;
  return host === name;
}

export function matchesAny(patterns: readonly string[], host: string, port: number): boolean {
  return patterns.some((entry) => matchesPattern(entry, host, port));
}
