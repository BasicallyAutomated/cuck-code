/**
 * Hub-linked workers (2026-11-21;
 * the app's half of AutoHUB's). Capability `hubWorkers` (both sides offer it;
 * without it the hub sends none of this and keeps the old paste-a-code flow). An app offers it only once it answers
 * every op below (server/features/app-link/runner.ts › APP_LINK_OFFERED).
 *
 * Every AutoHUB agent carries the tool host as a BUILT-IN worker (no CLI). It dials this app's worker gateway on its
 * own outbound connection and only TAKES work there: nothing on the agent reaches the app any other way, and every
 * message, commit and tool result it sends back is untrusted input to the app. The hub does the pairing for it, over
 * the link it already holds (signed by the install's device key: nothing new for the person), as request frames
 * answered by `reply` items like every other op:
 *
 *   workers.pairingCode   a SINGLE-USE pairing code for ONE agent; the hub pushes it to that agent (AutoHUB frame 0x90)
 *   workers.status        per agent: not_paired | pairing | connected | offline | refused (with why)
 *   workers.stop          this hub's own workers stop taking work, every running lease on them ends
 *   workers.resume        undoes workers.stop
 *
 * workers.pairingCode — semantics the app guarantees:
 *  - the code has the ordinary pairing shape (8 characters of PAIRING_CODE_ALPHABET), is made by a CSPRNG, kept ONLY as
 *    its SHA-256 (machine_pairing_codes, server/features/machines/migrations/0010), is never logged or put in an event
 *    or audit row, lives APP_LINK_HUB_WORKER_CODE_TTL_MS (≤ 15 minutes) and is consumed by ONE conditional update;
 *  - it is BOUND to `autohubDeviceId`: at most one live code per agent (minting again ends the older code), and the
 *    machine it pairs is that agent's;
 *  - a worker pairing with it is ACCEPTED AT ONCE (no manual Accept: `worker_enabled` true); a NEW machine starts at
 *    `sandbox` when the worker places sandboxes, else at the agent's offered `maxLevel` (Sandbox when no offer says);
 *    pairing never LOWERS a level, nor moves one a person set in the app; owned by the person the app belongs to
 *    (who linked the hub), named after `hostname`, with `autohubDeviceId` and `pairedVia: 'hub'` recorded
 *    (src/api/contract/machines.ts › MachineEntry);
 *  - ONE machine per `autohubDeviceId`: the machine already holding it is reused, else the agent's L.20 entry (the
 *    `hub-<hash>` row of the `hubMachines` agent with that `agentId`), else a new row. Re-pairing puts the new device key
 *    on that row and the OLD KEY STOPS WORKING at once (its open socket is closed; nothing signed by it verifies);
 *  - refused (reply `ok: false`): `not-accepting` (Accept workers is off, or this hub stopped its workers),
 *    `gateway-down` (the worker gateway has no address to give), `rate_limited` (more than
 *    APP_LINK_HUB_WORKER_MAX_LIVE_CODES live hub codes), `invalid`.
 *  The answer names where to dial: `serverUrl` (the worker gateway's `https://<address>:<port>`, ../../../../src/api/
 *  contract/machines.ts › WorkerGateway.url) and `fingerprint`, the gateway certificate's SHA-256 the worker PINS at
 *  pairing (`AB:CD:…`; AutoHUB frame 0x90's `pin`). An agent that cannot reach that address stays `offline`.
 *
 *  2.4 (capability `hubWorkerTunnel`, ./worker-tunnel.ts): the answer also names `routes`, where the worker may dial:
 *  `['lan', 'hub']` while the gateway has an address (`serverUrl` is it: LAN first, the hub's tunnel as the fallback),
 *  and `['hub']` when it has none — then `serverUrl` is `viaHubUrl(fingerprint)` (`https://<16 hex>.via-hub.invalid`,
 *  never dialled) and there is no `gateway-down` refusal. Without the capability the answer is exactly the 2.3 one
 *  (no `routes`; `gateway-down` included): a 2.3 hub's parser refuses any key it does not know.
 *
 * workers.status — per id asked (each once, at most APP_LINK_HUB_WORKER_MAX_STATUS; an id this app never saw is
 * `not_paired`), from the strongest fact down:
 *  - `connected`: the agent's machine has a key and its worker socket is up now (`machineId`, `lastSeen`);
 *  - `pairing`:   a live code is bound to it (and its machine is not connected);
 *  - `refused`:   its machine is revoked (`revoked`), switched off in the app (`disabled`), or its workers are stopped
 *                 (`stopped`); or the last pairing with its code was refused (`key-in-use`, `bad-signature`, …);
 *  - `offline`:   its machine has a key and its socket is down (`lastSeen`);
 *  - `not_paired`: none of the above (`code-expired` when its last code ran out unused).
 *
 * workers.stop / workers.resume — the hub's kill switch for its OWN workers (the app's 2026-12-05; every hub,
 * the first linked included, 2026-12-06): stop ends that hub's live codes and runs the kill switch over every open
 * lease on its agents and their built-in workers (each ends `killed`, its worker session closed, its processes
 * stopped; relayed L.20 agent leases included); its built-in workers' sockets are closed and refused at connect (kept
 * across restarts); while stopped no lease opens on its machines and it gets no code. Another hub's workers, and the
 * app person's own, keep working; the app's "Accept workers" switch is never touched. Resume lifts the stop (its workers
 * reconnect by themselves). Both are idempotent, logged with the hub's actor, and answer `{ stopped, ended }`. In the
 * app a person stops every worker with Accept workers off (Settings › Machines), which no hub turns on or off.
 *
 * Who may: the hub decides (its P.24 gate, its own password step for switching workers on); the app answers its linked
 * hub only, over the signed link. Self-contained like the rest of ./hub: no imports outside this package.
 */

/** The ops this file adds. */
export const APP_LINK_HUB_WORKER_OPS = [
  'workers.pairingCode',
  'workers.status',
  'workers.stop',
  'workers.resume',
] as const;
export type AppLinkHubWorkerOp = (typeof APP_LINK_HUB_WORKER_OPS)[number];

export const isAppLinkHubWorkerOp = (op: string): op is AppLinkHubWorkerOp =>
  (APP_LINK_HUB_WORKER_OPS as readonly string[]).includes(op);

/** How long a hub-minted code lives (the ordinary pairing code's ten minutes; never more than fifteen). */
export const APP_LINK_HUB_WORKER_CODE_TTL_MS = 10 * 60 * 1000;
/** The most live hub-minted codes at once (one per agent; a fleet bigger than this pairs in rounds). */
export const APP_LINK_HUB_WORKER_MAX_LIVE_CODES = 500;
/** The most agents one `workers.status` asks about. */
export const APP_LINK_HUB_WORKER_MAX_STATUS = 500;
/** The longest hostname taken (a machine's name is at most 80 characters). */
export const APP_LINK_HUB_WORKER_MAX_HOSTNAME = 80;

/** An agent id: the rule the link applies to `hubMachines`' `agentId` (./leases.ts). */
const AGENT_ID = /^[\w.:-]{1,128}$/;
/** A pairing code (packages/tool-host/src/wire/worker-auth.ts › PAIRING_CODE_ALPHABET, 8 characters). */
const CODE = /^[0-9A-HJKMNP-TV-Z]{8}$/;
const FINGERPRINT = /^(?:[0-9A-F]{2}:){31}[0-9A-F]{2}$/;
/** Whether `text` holds a control character (C0 or DEL). */
function hasControl(text: string): boolean {
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

/** The agent's platform, as `hubMachines` names it (shown before its worker first connects and reports its own). */
export const APP_LINK_HUB_WORKER_PLATFORMS = ['linux', 'windows', 'macos'] as const;
export type AppLinkHubWorkerPlatform = (typeof APP_LINK_HUB_WORKER_PLATFORMS)[number];

/** What the hub asks (request frames down). */
export type AppLinkHubWorkersRequest =
  | {
      readonly op: 'workers.pairingCode';
      /** The AutoHUB agent's id (its `hubMachines` `agentId`). */
      readonly autohubDeviceId: string;
      /** The agent's hostname: the machine's name (1–80 characters, no control characters). */
      readonly hostname: string;
      readonly os?: AppLinkHubWorkerPlatform;
    }
  | { readonly op: 'workers.status'; readonly autohubDeviceIds: readonly string[] }
  | { readonly op: 'workers.stop' }
  | { readonly op: 'workers.resume' };

/** Where a hub-paired worker may dial (2.4): this app's gateway on the network, or the hub's tunnel. */
export type AppLinkHubWorkerRoute = 'lan' | 'hub';

/** What `workers.pairingCode` answers. The code is shown to nobody: the hub hands it to the agent and forgets it. */
export interface AppLinkHubWorkerPairingCode {
  readonly code: string;
  readonly expiresAt: string;
  /**
   * Where the agent's worker dials: the worker gateway, `https://<address>:<port>`; with `routes: ['hub']` the hub-only
   * URL of the certificate (./worker-tunnel.ts › viaHubUrl), the worker identity's key and HTTP `Host`, never dialled.
   */
  readonly serverUrl: string;
  /** The gateway certificate's SHA-256 (`AB:CD:…`, 32 bytes) the worker pins at pairing. */
  readonly fingerprint: string;
  /** Only when `hubWorkerTunnel` is agreed: where the worker may dial. Absent = ['lan'] (2.3). */
  readonly routes?: readonly AppLinkHubWorkerRoute[];
}

export const APP_LINK_HUB_WORKER_STATES = ['not_paired', 'pairing', 'connected', 'offline', 'refused'] as const;
export type AppLinkHubWorkerState = (typeof APP_LINK_HUB_WORKER_STATES)[number];

/** Why an agent is `refused` (or `not_paired` after `code-expired`). */
export const APP_LINK_HUB_WORKER_REASONS = [
  'stopped',
  'disabled',
  'revoked',
  'code-expired',
  'key-in-use',
  'bad-signature',
  'not-accepting',
] as const;
export type AppLinkHubWorkerReason = (typeof APP_LINK_HUB_WORKER_REASONS)[number];

export interface AppLinkHubWorkerStatus {
  readonly autohubDeviceId: string;
  readonly state: AppLinkHubWorkerState;
  readonly reason?: AppLinkHubWorkerReason;
  /** The app's machine for it, once there is one. */
  readonly machineId?: string;
  /** When its worker was last connected (ISO 8601). */
  readonly lastSeen?: string;
}

/** What `workers.status` answers: one entry per id asked, in the order asked. */
export interface AppLinkHubWorkersStatus {
  /** This hub's workers are stopped: its own `workers.stop`, or Accept workers off in the app. */
  readonly stopped: boolean;
  readonly devices: readonly AppLinkHubWorkerStatus[];
}

/** What `workers.stop` and `workers.resume` answer. */
export interface AppLinkHubWorkersStopped {
  readonly stopped: boolean;
  /** Leases the stop ended (0 for resume). */
  readonly ended: number;
}

/** The reply error codes of these ops (besides the remote's `unsupported` and `invalid`). */
export const APP_LINK_HUB_WORKER_ERRORS = ['not-accepting', 'gateway-down', 'rate_limited'] as const;
export type AppLinkHubWorkerError = (typeof APP_LINK_HUB_WORKER_ERRORS)[number];

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const onlyKeys = (value: Readonly<Record<string, unknown>>, allowed: readonly string[]): boolean =>
  Object.keys(value).every((key) => allowed.includes(key));

export const isAgentId = (value: unknown): value is string => typeof value === 'string' && AGENT_ID.test(value);

const isHostname = (value: unknown): value is string =>
  typeof value === 'string' &&
  value.trim().length > 0 &&
  value.length <= APP_LINK_HUB_WORKER_MAX_HOSTNAME &&
  !hasControl(value);

const isTimestamp = (value: unknown): value is string =>
  typeof value === 'string' && value.length <= 40 && !Number.isNaN(Date.parse(value));

/**
 * The app's check of a hub request naming one of these ops: exactly the fields above, each within its bounds (no
 * extra keys, ids unique in a status request). Null: answer `invalid` and do nothing.
 */
export function parseHubWorkersRequest(value: unknown): AppLinkHubWorkersRequest | null {
  if (!isRecord(value)) return null;
  switch (value['op']) {
    case 'workers.pairingCode': {
      if (!onlyKeys(value, ['op', 'autohubDeviceId', 'hostname', 'os'])) return null;
      const { autohubDeviceId, hostname, os } = value;
      if (!isAgentId(autohubDeviceId) || !isHostname(hostname)) return null;
      if (os !== undefined && !(APP_LINK_HUB_WORKER_PLATFORMS as readonly unknown[]).includes(os)) return null;
      return {
        op: 'workers.pairingCode',
        autohubDeviceId,
        hostname: hostname.trim(),
        ...(os === undefined ? {} : { os: os as AppLinkHubWorkerPlatform }),
      };
    }
    case 'workers.status': {
      if (!onlyKeys(value, ['op', 'autohubDeviceIds'])) return null;
      const ids: unknown = value['autohubDeviceIds'];
      if (!Array.isArray(ids) || ids.length > APP_LINK_HUB_WORKER_MAX_STATUS) return null;
      if (!ids.every(isAgentId) || new Set(ids).size !== ids.length) return null;
      return { op: 'workers.status', autohubDeviceIds: ids };
    }
    case 'workers.stop':
    case 'workers.resume':
      return onlyKeys(value, ['op']) ? { op: value['op'] } : null;
    default:
      return null;
  }
}

/** The hub-only URL of a fingerprint (./worker-tunnel.ts › viaHubUrl: this file imports nothing at runtime). */
const viaHubOf = (fingerprint: string): string =>
  `https://${fingerprint.replaceAll(':', '').toLowerCase().slice(0, 16)}.via-hub.invalid`;

/** `routes` as 2.4 allows it: 1–2 unique members of lan|hub; null otherwise. */
function routesOf(value: unknown): readonly AppLinkHubWorkerRoute[] | null {
  if (!Array.isArray(value) || value.length < 1 || value.length > 2) return null;
  if (!value.every((route) => route === 'lan' || route === 'hub') || new Set(value).size !== value.length) return null;
  return value as AppLinkHubWorkerRoute[];
}

/**
 * The hub's check of a `workers.pairingCode` answer (the app is the person's own, but its answer is still input).
 * `routes` is accepted only with `tunnel: true` (`hubWorkerTunnel` agreed): `['hub']` needs the hub-only URL of that
 * fingerprint, a route list with `lan` anything else.
 */
export function parseHubWorkerPairingCode(
  value: unknown,
  options: { readonly tunnel?: boolean } = {},
): AppLinkHubWorkerPairingCode | null {
  const keys = ['code', 'expiresAt', 'serverUrl', 'fingerprint', ...(options.tunnel === true ? ['routes'] : [])];
  if (!isRecord(value) || !onlyKeys(value, keys)) return null;
  const { code, expiresAt, serverUrl, fingerprint } = value;
  if (typeof code !== 'string' || !CODE.test(code) || !isTimestamp(expiresAt)) return null;
  if (typeof fingerprint !== 'string' || !FINGERPRINT.test(fingerprint)) return null;
  if (typeof serverUrl !== 'string' || serverUrl.length > 300) return null;
  let url: URL;
  try {
    url = new URL(serverUrl);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.username !== '' || url.password !== '') return null;
  if (value['routes'] === undefined) return { code, expiresAt, serverUrl, fingerprint };
  const routes = routesOf(value['routes']);
  if (routes === null) return null;
  const viaHub = url.origin === viaHubOf(fingerprint) && serverUrl === url.origin;
  if (routes.includes('lan') ? url.hostname.endsWith('.via-hub.invalid') : !viaHub) return null;
  return { code, expiresAt, serverUrl, fingerprint, routes };
}

/** The hub's check of a `workers.status` answer: one well-formed entry per id it asked, nothing else. */
export function parseHubWorkersStatus(value: unknown, asked: readonly string[]): AppLinkHubWorkersStatus | null {
  if (!isRecord(value) || !onlyKeys(value, ['stopped', 'devices'])) return null;
  const { stopped, devices } = value;
  if (typeof stopped !== 'boolean' || !Array.isArray(devices) || devices.length !== asked.length) return null;
  const out: AppLinkHubWorkerStatus[] = [];
  for (const [index, entry] of devices.entries()) {
    if (!isRecord(entry) || !onlyKeys(entry, ['autohubDeviceId', 'state', 'reason', 'machineId', 'lastSeen']))
      return null;
    const { autohubDeviceId, state, reason, machineId, lastSeen } = entry;
    if (autohubDeviceId !== asked[index]) return null;
    if (!(APP_LINK_HUB_WORKER_STATES as readonly unknown[]).includes(state)) return null;
    if (reason !== undefined && !(APP_LINK_HUB_WORKER_REASONS as readonly unknown[]).includes(reason)) return null;
    if (machineId !== undefined && (typeof machineId !== 'string' || !/^[\w.:-]{3,60}$/.test(machineId))) return null;
    if (lastSeen !== undefined && !isTimestamp(lastSeen)) return null;
    out.push({
      autohubDeviceId: autohubDeviceId as string,
      state: state as AppLinkHubWorkerState,
      ...(reason === undefined ? {} : { reason: reason as AppLinkHubWorkerReason }),
      ...(machineId === undefined ? {} : { machineId }),
      ...(lastSeen === undefined ? {} : { lastSeen }),
    });
  }
  return { stopped, devices: out };
}
