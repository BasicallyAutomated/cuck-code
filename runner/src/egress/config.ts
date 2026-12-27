/**
 * The runner's `egress` section (A4b.3), written by the machine's operator, never by a request:
 *
 *   socketDir   an absolute, short folder for the per-sandbox proxy sockets (a Unix socket path is ≤ 107 bytes)
 *   relayImage  the image key (from `images`) the relay runs on; it needs `node` (the toolbox Node image does)
 *   denyHosts   hostnames that are the hub or this machine, refused whatever a policy says; the hubUrl's own host
 *               is always added
 *   routes      the named routes (`<name>.routes.internal` → host:port), the only way a sandbox reaches a service on
 *               the hub or the host; a policy can only USE a route the operator named here
 */
import type { NamedRoute } from './decide.ts';
import { ROUTE_NAME } from './policy.ts';
import { anyObject, exactObject, int, str } from '../strict.ts';

export interface EgressConfig {
  readonly socketDir: string;
  readonly relayImage: string;
  readonly denyHosts: readonly string[];
  readonly routes: Readonly<Record<string, NamedRoute>>;
}

const HOSTNAME = /^(\*\.)?[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?$/;
const ROUTE_HOST = /^[A-Za-z0-9.:[\]-]{1,253}$/;

export function parseEgressConfig(
  value: unknown,
  images: Readonly<Record<string, string>>,
  hubUrl: string,
): EgressConfig {
  const record = exactObject(value, 'egress', ['socketDir', 'relayImage'], ['denyHosts', 'routes']);
  const socketDir = str(record['socketDir'], 'egress.socketDir', /^\/[^\0]+$/, 64);
  const relayImage = str(record['relayImage'], 'egress.relayImage', /^[a-z][a-z0-9-]{0,31}$/, 32);
  if (images[relayImage] === undefined) throw new Error(`egress.relayImage: no image '${relayImage}' in images`);
  const deny = record['denyHosts'] ?? [];
  if (!Array.isArray(deny) || deny.length > 64) throw new Error('egress.denyHosts: at most 64 hostnames');
  const denyHosts = deny.map((entry: unknown, index) =>
    str(typeof entry === 'string' ? entry.toLowerCase() : entry, `egress.denyHosts[${String(index)}]`, HOSTNAME, 253),
  );
  const hubHost = new URL(hubUrl.replace(/^ws/, 'http')).hostname.toLowerCase();
  if (hubHost !== '' && !denyHosts.includes(hubHost)) denyHosts.push(hubHost);
  const routes: Record<string, NamedRoute> = {};
  for (const [name, entry] of Object.entries(anyObject(record['routes'] ?? {}, 'egress.routes'))) {
    const route = exactObject(entry, `egress.routes.${name}`, ['host', 'port']);
    routes[str(name, 'egress.routes key', ROUTE_NAME, 32)] = {
      host: str(route['host'], `egress.routes.${name}.host`, ROUTE_HOST, 253),
      port: int(route['port'], `egress.routes.${name}.port`, 1, 65535),
    };
  }
  return { socketDir, relayImage, denyHosts, routes };
}
