/**
 * Off-LAN workers through the hub (link 2.4, capability `hubWorkerTunnel`; ledger A5.38). An AutoHUB agent whose
 * built-in worker cannot reach this app's worker gateway on the network reaches it THROUGH the hub: the worker opens
 * its TLS connection to the gateway exactly as on the LAN (the same certificate pin, the same WebSocket upgrade, the
 * same `auth.connect` signed by its own device key, the same HTTPS transfer routes), but the bytes under that TLS ride
 * a TUNNEL: the agent's own outbound AutoHUB socket (AutoHUB frames 0x96/0x97), the hub's plugin, then this link's
 * stream down and batches up, to a non-listening "tunnel door" in the app that serves the gateway's device routes on
 * it. The hub and the plugin only ever carry ciphertext: they decide WHO may tunnel, never what is said.
 *
 *   down (hub → app, frames of the stream)       up (app → hub, items of a batch)
 *     workerTunnel.open    an agent opened one      workerTunnel.opened  the app's grant for agent → app bytes
 *     workerTunnel.data    agent → app bytes        workerTunnel.data    app → agent bytes
 *     workerTunnel.credit  more room app → agent    workerTunnel.credit  more room agent → app
 *     workerTunnel.end     no more agent → app      workerTunnel.end     no more app → agent
 *     workerTunnel.close   aborted (a reason)       workerTunnel.close   aborted (a reason)
 *
 * Rules both sides keep, each one silent when broken:
 *  - Only the AGENT opens a worker tunnel, and only the hub a page tunnel (2.8, `kind: 'page'`): there is no
 *    app → hub `open`, and workers stay outbound-only.
 *  - Neither side sends any of this unless the handshake agreed `hubWorkerTunnel` (a 2.3 peer sees none of it).
 *  - `open` is answered with `opened` (the app's window) or `close` within APP_LINK_WORKER_TUNNEL_OPEN_MS; no data
 *    flows before `opened`.
 *  - Credit is END TO END: each receiver grants the far sender room (`window` on open/opened, then `credit`). A sender
 *    never sends past its allowance; a receiver closes `protocol` on bytes past it, and on a grant that would leave
 *    more than APP_LINK_WORKER_TUNNEL_MAX_WINDOW granted and not yet received (`WorkerTunnelAllowance`).
 *  - `seq` numbers each direction's data ON THE LINK, 1, 2, …: the hub numbers down data, the app up data; a gap or a
 *    repeat is `protocol`.
 *  - A new stream (`hello`) or the stream dropping closes every tunnel of that install (`link`) on both sides, without
 *    waiting for the other.
 *  - `agentId` on `open` is ADVISORY (limits, logs, display): who the worker is, the app decides from its TLS and
 *    device-key handshake alone, exactly as on the LAN.
 *  - (2.11) A PAGE `open` may carry `viewer`: the hub person the page is for, as the hub vouches for them over this
 *    already-authenticated link (`AppLinkPageViewer`; ./hosted-ui.ts › HOSTED_VIEWER_LINK_VERSION). It is the one
 *    field of an `open` that is not advisory: the app's page door answers as the app person that hub person is mapped
 *    to. A malformed viewer, or a viewer on a worker kind, makes the whole `open` malformed (refused). A 2.10 hub sends
 *    none, and the app answers its pages as before. `agentId` stays advisory on every kind.
 *
 * Self-contained like the rest of ./hub: no imports outside this package, WebCrypto and `btoa`/`atob` only.
 */

/** The most bytes one `workerTunnel.data` carries, decoded (A0.4's shared 64 KiB frame). */
export const APP_LINK_WORKER_TUNNEL_FRAME_BYTES = 64 * 1024;
/** The grant each side starts the other with (on `open` / `opened`). */
export const APP_LINK_WORKER_TUNNEL_INITIAL_WINDOW = 512 * 1024;
/** The most a receiver may have granted and not yet received, at any time. */
export const APP_LINK_WORKER_TUNNEL_MAX_WINDOW = 2 * 1024 * 1024;
/** A receiver re-grants once it consumed at least this much (or a quarter of its window). */
export const APP_LINK_WORKER_TUNNEL_CREDIT_STEP = 64 * 1024;
/** How long an `open` waits for `opened`. */
export const APP_LINK_WORKER_TUNNEL_OPEN_MS = 10_000;
/** A tunnel with no byte either way for this long is closed `idle` (the worker socket pings every 15 s). */
export const APP_LINK_WORKER_TUNNEL_IDLE_MS = 120_000;
/** Open tunnels at once: per agent, per link. */
export const APP_LINK_WORKER_TUNNEL_MAX_PER_AGENT = 8;
export const APP_LINK_WORKER_TUNNEL_MAX_PER_LINK = 512;

/**
 * `socket`: the worker's WebSocket; `transfer`: one HTTPS request of its transfers (both advisory: limits and logs).
 * `page` (2.8, capability `hostedUi`, ./hosted-ui.ts): NOT a worker's. The hub opens it for the app's own web UI shown
 * inside AutoHUB, and it carries plain HTTP/1.1 (the UI's `/v1` calls and its realtime upgrade) to the app's page door.
 * The kind decides which door serves a tunnel, so it is not advisory: the app serves a `page` tunnel only through its
 * page door and never a worker kind there. See `APP_LINK_PAGE_TUNNEL_*` for its rules.
 */
export type AppLinkWorkerTunnelKind = 'socket' | 'transfer' | 'page';
export const APP_LINK_WORKER_TUNNEL_KINDS = [
  'socket',
  'transfer',
  'page',
] as const satisfies readonly AppLinkWorkerTunnelKind[];

/** The kinds an agent's worker opens (2.4): everything but `page`. */
export const isWorkerKind = (kind: AppLinkWorkerTunnelKind): boolean => kind !== 'page';

/**
 * Page tunnels (2.8, `kind: 'page'`), on top of the rules above:
 *  - only the HUB opens one, and only when the handshake agreed `hostedUi` (an app without it refuses `no-route`; an
 *    app whose person switched "Open this app inside AutoHUB" off refuses `not-accepting` and does not offer it);
 *  - `agentId` names the hub person the page is for (advisory: limits and logs); from 2.11 `viewer` is the hub's word
 *    for who that person is (AppLinkPageViewer), which the app maps to one of its own people;
 *  - they have their own pool, APP_LINK_PAGE_TUNNEL_MAX_PER_LINK, apart from the workers' per-agent and per-link counts
 *    (a page needs a handful at once: its HTTP keep-alive connections and its one realtime socket);
 *  - credit, `seq`, `end`, `close`, idle and the link rules are the worker tunnel's, byte for byte.
 */
export const APP_LINK_PAGE_TUNNEL_MAX_PER_LINK = 64;

export const APP_LINK_WORKER_TUNNEL_CLOSE_REASONS = [
  /** The worker side closed it (TLS done, socket closed). */
  'agent',
  /** The app side closed it. */
  'app',
  /** Accept workers is off in the app (also the app's fleet-wide stop). */
  'not-accepting',
  /** No linked install for that pin, the capability not agreed, or the app has no stream here. */
  'no-route',
  /** The install's stream is down. */
  'app-offline',
  /** The agent's AutoHUB socket closed. */
  'agent-offline',
  /** The agent's worker opt-in is off at the hub. */
  'opt-in-off',
  /** The hub's "Stop all workers" is on. */
  'held',
  /** The agent is kept out of that app (its Machines row, Admin › Agents). */
  'kept-out',
  /** A per-agent, per-link or rate limit. */
  'limit',
  /** Order, size, shape or allowance broken. */
  'protocol',
  /** APP_LINK_WORKER_TUNNEL_IDLE_MS without a byte. */
  'idle',
  /** `opened` never came. */
  'timeout',
  /** The link stream changed (a new `hello`) or dropped. */
  'link',
  /** The hub's agent socket buffered past its safety cap. */
  'slow',
  /** A process is stopping. */
  'shutdown',
] as const;
export type AppLinkWorkerTunnelCloseReason = (typeof APP_LINK_WORKER_TUNNEL_CLOSE_REASONS)[number];

/** The longest `viewer.subject` (a hub person id, the agent-id shape), `viewer.name` and `viewer.email` (2.11). */
export const APP_LINK_PAGE_VIEWER_SUBJECT_MAX = 200;
export const APP_LINK_PAGE_VIEWER_NAME_MAX = 200;
export const APP_LINK_PAGE_VIEWER_EMAIL_MAX = 254;

/** 2.11: who a PAGE tunnel is for, as the hub vouches for them (it signed them in; the link is authenticated). */
export interface AppLinkPageViewer {
  /** The hub person's id: `[A-Za-z0-9_.:-]`, 1..APP_LINK_PAGE_VIEWER_SUBJECT_MAX characters. */
  readonly subject: string;
  /** Their name at the hub, trimmed (may be ''): at most APP_LINK_PAGE_VIEWER_NAME_MAX, no control character. */
  readonly name: string;
  /** Their email at the hub (`local@domain`, no space or control character, ≤254); null when it has none, never ''. */
  readonly email: string | null;
}

export interface AppLinkWorkerTunnelOpen {
  readonly type: 'workerTunnel.open';
  readonly tunnelId: string;
  /** The AutoHUB agent whose socket opened it (advisory: the worker's own handshake decides who it is). */
  readonly agentId: string;
  readonly kind: AppLinkWorkerTunnelKind;
  /** The agent's grant for app → agent bytes. */
  readonly window: number;
  /** 2.11, page tunnels only: the hub person the page is for (see the header). Absent from a 2.10 hub. */
  readonly viewer?: AppLinkPageViewer;
}

export interface AppLinkWorkerTunnelOpened {
  readonly type: 'workerTunnel.opened';
  readonly tunnelId: string;
  /** The app's grant for agent → app bytes. */
  readonly window: number;
}

export interface AppLinkWorkerTunnelData {
  readonly type: 'workerTunnel.data';
  readonly tunnelId: string;
  /** 1, 2, … per tunnel and direction (the sender of this hop numbers it). */
  readonly seq: number;
  /** base64, 1..APP_LINK_WORKER_TUNNEL_FRAME_BYTES decoded. */
  readonly data: string;
}

export interface AppLinkWorkerTunnelCredit {
  readonly type: 'workerTunnel.credit';
  readonly tunnelId: string;
  readonly bytes: number;
}

export interface AppLinkWorkerTunnelEnd {
  readonly type: 'workerTunnel.end';
  readonly tunnelId: string;
}

export interface AppLinkWorkerTunnelClose {
  readonly type: 'workerTunnel.close';
  readonly tunnelId: string;
  readonly reason: AppLinkWorkerTunnelCloseReason;
}

/** Down (hub → app, SSE). */
export type AppLinkWorkerTunnelDownFrame =
  | AppLinkWorkerTunnelOpen
  | AppLinkWorkerTunnelData
  | AppLinkWorkerTunnelCredit
  | AppLinkWorkerTunnelEnd
  | AppLinkWorkerTunnelClose;

/** Up (app → hub, batch items). */
export type AppLinkWorkerTunnelUpItem =
  | AppLinkWorkerTunnelOpened
  | AppLinkWorkerTunnelData
  | AppLinkWorkerTunnelCredit
  | AppLinkWorkerTunnelEnd
  | AppLinkWorkerTunnelClose;

const TUNNEL_ID = /^wt_[A-Za-z0-9_-]{22}$/;
const AGENT_ID = /^[\w.:-]{1,128}$/;
const VIEWER_SUBJECT = /^[\w.:-]{1,200}$/;
// C0 and C1 controls and DEL: never part of a name or an address.
// eslint-disable-next-line no-control-regex -- the rule is about control characters: they are what it refuses
const VIEWER_CONTROL = /[\u0000-\u001f\u007f-\u009f]/;
const VIEWER_EMAIL = /^[^\s@]+@[^\s@]+$/;
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;
const REASONS = new Set<string>(APP_LINK_WORKER_TUNNEL_CLOSE_REASONS);
const TYPES = new Set<string>([
  'workerTunnel.open',
  'workerTunnel.opened',
  'workerTunnel.data',
  'workerTunnel.credit',
  'workerTunnel.end',
  'workerTunnel.close',
]);

/** Whether a down frame or up item is one of this file's (the six type strings). */
export const isWorkerTunnelFrameType = (type: unknown): boolean => typeof type === 'string' && TYPES.has(type);

/** Whether `value` is a tunnel id (`wt_` + 22 base64url characters: 128 random bits). */
export const isWorkerTunnelId = (value: unknown): value is string => typeof value === 'string' && TUNNEL_ID.test(value);

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** A grant: a whole number of bytes, 1 … APP_LINK_WORKER_TUNNEL_MAX_WINDOW. */
const isGrant = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= APP_LINK_WORKER_TUNNEL_MAX_WINDOW;

const decodedBytes = (text: string): number => {
  const padding = text.endsWith('==') ? 2 : text.endsWith('=') ? 1 : 0;
  return Math.floor((text.length * 3) / 4) - padding;
};

/** The parts every direction shares (data, credit, end, close), normalized to their known fields; null: malformed. */
function checkCommon(
  value: Readonly<Record<string, unknown>>,
  tunnelId: string,
): AppLinkWorkerTunnelData | AppLinkWorkerTunnelCredit | AppLinkWorkerTunnelEnd | AppLinkWorkerTunnelClose | null {
  switch (value['type']) {
    case 'workerTunnel.data': {
      const { seq, data } = value;
      if (typeof seq !== 'number' || !Number.isSafeInteger(seq) || seq < 1) return null;
      if (typeof data !== 'string' || data.length === 0 || data.length % 4 !== 0 || !BASE64.test(data)) return null;
      const size = decodedBytes(data);
      if (size < 1 || size > APP_LINK_WORKER_TUNNEL_FRAME_BYTES) return null;
      return { type: 'workerTunnel.data', tunnelId, seq, data };
    }
    case 'workerTunnel.credit':
      return isGrant(value['bytes']) ? { type: 'workerTunnel.credit', tunnelId, bytes: value['bytes'] } : null;
    case 'workerTunnel.end':
      return { type: 'workerTunnel.end', tunnelId };
    case 'workerTunnel.close': {
      const reason = value['reason'];
      return typeof reason === 'string' && REASONS.has(reason)
        ? { type: 'workerTunnel.close', tunnelId, reason: reason as AppLinkWorkerTunnelCloseReason }
        : null;
    }
    default:
      return null;
  }
}

/**
 * 2.11: a page `open`'s `viewer`, normalized (its known fields only, the name trimmed); null when it is malformed: not
 * an object; a subject that is not the agent-id shape or is longer than APP_LINK_PAGE_VIEWER_SUBJECT_MAX; a name that
 * is not a string, is longer than APP_LINK_PAGE_VIEWER_NAME_MAX or holds a control character; an email that is neither
 * null nor one `local@domain` of at most APP_LINK_PAGE_VIEWER_EMAIL_MAX characters with no space or control character.
 */
export function checkPageViewer(value: unknown): AppLinkPageViewer | null {
  if (!isRecord(value)) return null;
  const { subject, name, email } = value;
  if (typeof subject !== 'string' || !VIEWER_SUBJECT.test(subject)) return null;
  if (typeof name !== 'string' || name.length > APP_LINK_PAGE_VIEWER_NAME_MAX || VIEWER_CONTROL.test(name)) return null;
  if (email !== null) {
    if (typeof email !== 'string' || email.length > APP_LINK_PAGE_VIEWER_EMAIL_MAX) return null;
    if (VIEWER_CONTROL.test(email) || !VIEWER_EMAIL.test(email)) return null;
  }
  return { subject, name: name.trim(), email };
}

/**
 * The app's check of a down frame: well formed, its known fields only (extra keys are dropped, so a newer minor that
 * adds one still works). Null: drop it, and close that tunnel `protocol` when its id is known. A `viewer` (2.11) is a
 * known field: checked (`checkPageViewer`), and only on a page `open`.
 */
export function checkWorkerTunnelDownFrame(value: unknown): AppLinkWorkerTunnelDownFrame | null {
  if (!isRecord(value) || !isWorkerTunnelId(value['tunnelId'])) return null;
  const tunnelId = value['tunnelId'];
  if (value['type'] === 'workerTunnel.open') {
    const { agentId, kind, window } = value;
    if (typeof agentId !== 'string' || !AGENT_ID.test(agentId)) return null;
    if (kind !== 'socket' && kind !== 'transfer' && kind !== 'page') return null;
    if (!isGrant(window)) return null;
    const open = { type: 'workerTunnel.open', tunnelId, agentId, kind, window } as const;
    if (!('viewer' in value)) return open;
    // A viewer says who a PAGE is for: on a worker's tunnel it is a protocol error, not an extra key to drop.
    const viewer = kind === 'page' ? checkPageViewer(value['viewer']) : null;
    return viewer === null ? null : { ...open, viewer };
  }
  return checkCommon(value, tunnelId);
}

/** The hub's check of an up item, the same way. */
export function checkWorkerTunnelUpItem(value: unknown): AppLinkWorkerTunnelUpItem | null {
  if (!isRecord(value) || !isWorkerTunnelId(value['tunnelId'])) return null;
  const tunnelId = value['tunnelId'];
  if (value['type'] === 'workerTunnel.opened')
    return isGrant(value['window']) ? { type: 'workerTunnel.opened', tunnelId, window: value['window'] } : null;
  return checkCommon(value, tunnelId);
}

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let at = 0; at < bytes.byteLength; at += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  }
  return btoa(binary);
}

/** Bytes as `data` payloads in order, each ≤ APP_LINK_WORKER_TUNNEL_FRAME_BYTES decoded (like `gameServerChunks`). */
export function workerTunnelChunks(bytes: Uint8Array): readonly string[] {
  const chunks: string[] = [];
  for (let at = 0; at < bytes.byteLength; at += APP_LINK_WORKER_TUNNEL_FRAME_BYTES) {
    chunks.push(toBase64(bytes.subarray(at, at + APP_LINK_WORKER_TUNNEL_FRAME_BYTES)));
  }
  return chunks;
}

/** A `data` payload's bytes (checked first with the checkers above). */
export function workerTunnelBytes(data: string): Uint8Array {
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let at = 0; at < binary.length; at += 1) bytes[at] = binary.charCodeAt(at);
  return bytes;
}

/** A fresh tunnel id (the hub chooses them): `wt_` + 128 random bits, base64url. */
export function newWorkerTunnelId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return `wt_${toBase64(bytes).replace(/=+$/, '').replaceAll('+', '-').replaceAll('/', '_')}`;
}

/** The host every hub-only gateway URL ends in (RFC 6761: never resolves). */
export const VIA_HUB_DOMAIN = 'via-hub.invalid';

/** A certificate fingerprint (`AB:CD:…`, hex, any case) as 64 lowercase hex digits; null if it is not one. */
function fingerprintHex(fingerprint: string): string | null {
  const hex = fingerprint.replace(/[:\s]/g, '').toLowerCase();
  return /^[0-9a-f]{64}$/.test(hex) ? hex : null;
}

/**
 * The hub-only gateway URL for a certificate: `https://<the first 16 lowercase hex of its fingerprint>.via-hub.invalid`.
 * It is the worker identity's key and the HTTP `Host` only; nothing ever resolves or dials it. Throws on a value that
 * is not a SHA-256 fingerprint.
 */
export function viaHubUrl(fingerprint: string): string {
  const hex = fingerprintHex(fingerprint);
  if (hex === null) throw new TypeError('viaHubUrl: not a SHA-256 fingerprint');
  return `https://${hex.slice(0, 16)}.${VIA_HUB_DOMAIN}`;
}

/** Whether `url` is a hub-only gateway URL (of `fingerprint`, when one is given). */
export function isViaHubUrl(url: string, fingerprint?: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:' || !/^[0-9a-f]{16}\.via-hub\.invalid$/.test(parsed.hostname)) return false;
  if (parsed.port !== '' || parsed.username !== '' || parsed.password !== '') return false;
  if (parsed.pathname !== '/' || parsed.search !== '' || parsed.hash !== '') return false;
  if (fingerprint === undefined) return true;
  return fingerprintHex(fingerprint) !== null && parsed.origin === viaHubUrl(fingerprint);
}

/**
 * One direction's allowance, as its RECEIVER (or the hub between them) tracks it: what the far sender may still send.
 * `spend` refuses bytes past it; `credit` refuses a grant that would leave more than APP_LINK_WORKER_TUNNEL_MAX_WINDOW
 * outstanding. Either refusal is `protocol`.
 */
export class WorkerTunnelAllowance {
  #remaining: number;

  constructor(initial: number) {
    this.#remaining = initial;
  }

  /** What the sender may still send. */
  get remaining(): number {
    return this.#remaining;
  }

  /** `bytes` arrived: false when they were past the allowance (nothing is counted then). */
  spend(bytes: number): boolean {
    if (bytes < 0 || bytes > this.#remaining) return false;
    this.#remaining -= bytes;
    return true;
  }

  /** A grant of `bytes` more: false when it would leave more than the window outstanding (nothing is counted then). */
  credit(bytes: number): boolean {
    if (!isGrant(bytes) || this.#remaining + bytes > APP_LINK_WORKER_TUNNEL_MAX_WINDOW) return false;
    this.#remaining += bytes;
    return true;
  }
}
