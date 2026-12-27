/**
 * Hub API 2.x, the app link (ledger P.1 as rewritten 2026-11-17, L.19): what the person's LOCAL app and
 * a hub's plugin (AutoHUB's plugin for the app) send each other. One file, imported by both sides, so they cannot
 * drift. Self-contained like the rest of ./hub: no imports outside this package, WebCrypto only (Node 24, browsers).
 *
 * The app dials OUT; the hub never reaches the app. Everything is relative to the hub's plugin base URL
 * (`https://hub.example/api/plugins/acme`), the address the person types in with the code:
 *
 *   pairing      POST  APP_LINK_PATHS.pair        a one-time code (made by the person at the hub, ~10 minutes) and the
 *                                                 app's new Ed25519 PUBLIC key, with a proof that the app holds the
 *                                                 private half. The only unsigned call. Answers the install id.
 *   handshake    POST  APP_LINK_PATHS.handshake   versions and capability sets; refuses another major (a 1.x hub)
 *   stream down  GET   APP_LINK_PATHS.stream      text/event-stream: `hello`, `heartbeat` (below Cloudflare's idle
 *                                                 timeout), `request` (the hub asks the app something), `unlinked`
 *   batches up   POST  APP_LINK_PATHS.batches     signed, SEQUENCED batches: replies to requests, the visible project
 *                                                 set, outbox rows (at-least-once, the hub keeps each row id once)
 *   transfers    POST/PUT  APP_LINK_PATHS.transfer*  anything large, in pieces of at most 8 MiB (AutoHUB's edge
 *                                                 ceilings: 100 MB Cloudflare, 64 MB Caddy, 50 MB multipart)
 *   unlink       POST  APP_LINK_PATHS.unlink      the person unlinks in the app; the hub forgets the install
 *   hub reads    POST  APP_LINK_PATHS.memoryRead, .jobs*   2.1: the owner's hub memory (P.17), the Launch Site jobs
 *                                                 a project may be linked to and the link itself (P.5), ./hub-reads.ts
 *
 * Every call but pairing carries the four APP_LINK_HEADERS: the install id, a timestamp, a nonce and an Ed25519
 * signature over (domain, method, path, timestamp, nonce, install, SHA-256 of the body) (./signing.ts). The hub keeps
 * only the public key. No secret VALUE ever crosses the link: a project secret travels as its reference.
 *
 * 2.1 (P.3, P.4) makes the link a full remote: the hub's requests reach the app's whole Code API (`api.call`), its
 * session and realtime events come up as `events` items (./remote.ts, ./events.ts), and the contract of the fleet
 * agents as the app's machines is fixed (./leases.ts, L.20). A 2.0 hub still links; a 1.x one never does.
 *
 * P.10 (capability `gameServers`, ./game-server.ts): the hub asks the app to serve a Game HUB test run's game server
 * (`testRun.gameServer.*` requests) and carries every player's socket to it (`gameServer.*` frames and items).
 *
 * Hub-linked workers (capability `hubWorkers`, ./hub-workers.ts): the hub asks for single-use pairing codes bound to its
 * agents (`workers.pairingCode`), their worker state (`workers.status`) and a stop of its own workers (`workers.stop`,
 * `workers.resume`).
 *
 * 2.2 (capabilities `turnOptions`, `crewEvents`, `terminalInput`, `routing`): a turn started from the hub carries the
 * model (or `auto`), effort and context the app's own composer would; the crew's live card comes up with the session's
 * events; the hub types into and sizes a terminal it opened (`terminals.input`, `terminals.resize`); and the app routes
 * a main turn over its routing ladder. A 2.1 peer gets none of them (the handshake's intersection).
 *
 * 2.3 (capabilities `hubTools`, `stagedPublish`, ./hub-tools.ts): a session reads AutoHUB through its AI tools and SQL
 * views, PROPOSES changes that wait for the person's Approve, and STAGES a Front Pages publish that waits for the
 * person's Publish. The app asks (`POST /app/hub-tools/*`, `/app/builds { stage: true }`); a decision made at a hub door
 * comes down as `hubTools.decided` / `builds.stagedDecided`. A 2.2 peer gets neither.
 *
 * 2.4 (capability `hubWorkerTunnel`, ./worker-tunnel.ts): an AutoHUB agent's built-in worker that cannot reach this
 * app's worker gateway on the network reaches it THROUGH the hub: its TLS bytes ride `workerTunnel.*` frames down and
 * items up to a tunnel door in the app that serves the gateway's device routes. The hub carries ciphertext only. A
 * `workers.pairingCode` answer then names `routes` (./hub-workers.ts). A 2.3 peer gets none of it.
 *
 * 2.5 (capability `crewWorkers`): parent by request. The crew's card (`code.crew`, `listCodeSubagents`) carries each
 * parent-decided worker's `worker` (the model its parent named and the words it was asked by, its rounds, the
 * escalation that gave it the task with its reason, its tokens) and the list's `workerSpend` (the workers' spend
 * against the parent alone). Additive: the fields ride the same snapshot, null when no worker was named; agreeing it
 * tells the hub the app fills them, so an absent field means an older app, not "no worker".
 *
 * 2.6 (capability `hubCredentials`, ./hub-credentials.ts): the owner's AutoHUB credentials, used by the app's agents by
 * name. The app lists what the owner shared with this install (names, types, masks) and asks for ONE value at the
 * moment of use (`POST /app/credentials/{list,reveal}`), held in memory for that one tool call. A 2.5 peer gets none.
 *
 * 2.8 (capability `hostedUi`, ./hosted-ui.ts): the app's own web UI inside AutoHUB. The hub serves the UI from its
 * plugin package and carries only the UI's `/v1` calls and its realtime socket, as plain HTTP/1.1 over PAGE tunnels:
 * the 2.4 `workerTunnel.*` frames with `kind: 'page'`, opened by the hub only, into the app's page door. A 2.7 peer gets
 * none of it, and an app whose person switched off does not offer it.
 *
 * 2.12 (capability `hubDirectory`, ./hub-directory.ts): the hub's directory down (`directory`): its businesses with the
 * cuck plugin enabled and, in each, the people who may use it, complete in every frame. The app keeps an organisation
 * per business and an account per person from it. A 2.11 peer gets none of it.
 */
import type {
  AppLinkHubMachinesFrame,
  AppLinkLeaseClose,
  AppLinkLeaseFrame,
  AppLinkLeaseOpen,
  AppLinkMachineSettings,
  AppLinkLeaseSshCancel,
  AppLinkLeaseSsh,
  AppLinkLeaseSshOutputFrame,
  AppLinkLeaseSshResultFrame,
  AppLinkLeaseTermDownFrame,
  AppLinkLeaseTermUpItem,
  AppLinkToolHostFrame,
} from './leases.ts';
import type { AppLinkEvent } from './events.ts';
import type { AppLinkGameServerDownFrame, AppLinkGameServerRequest, AppLinkGameServerUpItem } from './game-server.ts';
import type { AppLinkHubDirectoryFrame } from './hub-directory.ts';
import type { AppLinkHubWorkersRequest } from './hub-workers.ts';
import type { AppLinkHubToolsRequest } from './hub-tools.ts';
import type { AppLinkRemoteRequest } from './remote.ts';
import type { AppLinkWorkerTunnelDownFrame, AppLinkWorkerTunnelUpItem } from './worker-tunnel.ts';

/** A version string, `<major>.<minor>`. */
export type AppLinkApiVersionString = `${number}.${number}`;

/** The plugin routes the app calls, relative to the hub's plugin base URL. */
export const APP_LINK_PATHS = {
  pair: '/app/pair',
  handshake: '/app/handshake',
  stream: '/app/stream',
  batches: '/app/batches',
  transfers: '/app/transfers',
  transferPiece: '/app/transfers/:transferId/pieces/:index',
  transferComplete: '/app/transfers/:transferId/complete',
  unlink: '/app/unlink',
  // 2.1, the app asking the hub (./hub-reads.ts): P.17's memory read and P.5's Launch Site picker.
  memoryRead: '/app/memory/read',
  jobs: '/app/jobs',
  jobsLink: '/app/jobs/link',
  jobsOf: '/app/jobs/of',
  jobsUnlink: '/app/jobs/unlink',
  /** P.5: a finished `file` transfer placed in the linked job's files. */
  jobsFiles: '/app/jobs/files',
  /** P.6/P.7: how a handed-off piece of work ended (./work.ts). */
  workDone: '/app/work/done',
} as const;

/** The request-signature headers (./signing.ts). */
export const APP_LINK_HEADERS = {
  install: 'x-app-link-install',
  timestamp: 'x-app-link-timestamp',
  nonce: 'x-app-link-nonce',
  signature: 'x-app-link-signature',
} as const;

/** What each side may offer; the link uses what both offer (the handshake's intersection). */
export const APP_LINK_CAPABILITIES = [
  /** The app's projects the person did not hide, listed and kept fresh. */
  'projects',
  /** Sessions started and watched from the hub (L.4 onwards). */
  'sessions',
  /** The app's machines (with AutoHUB: the fleet agents, L.20). */
  'machines',
  /** Project files read through the link. */
  'files',
  /** Outbox rows up: spend, insight, audit, attention. */
  'rows',
  /** Chunked transfers. */
  'transfers',
  /** Shared memory recalled across the link, each side filtering to what the person may see (P.17). */
  'memory',
  /** 2.1: `api.call`, the app's whole Code API run as its person (./remote.ts). */
  'api',
  /** 2.1: `events.subscribe`, session and realtime events up (./events.ts). */
  'events',
  /** 2.1, L.20: the hub's fleet agents offered to the app (`hubMachines` down, ./leases.ts). */
  'hubMachines',
  /** 2.1, L.20: leases of those agents and the relayed tool-host frames (./leases.ts). */
  'leases',
  /** 2.1, L.20 (cc232): interactive terminals over an agent's SSH in a Full lease (`lease.term.*`, ./leases.ts). */
  'leaseTerminals',
  /** P.10 (cc354): a Game HUB test run's game server served by the app, its player sockets relayed (./game-server.ts). */
  'gameServers',
  /** Hub-linked workers (2026-11-21): the hub pairs its agents' built-in workers here (./hub-workers.ts). */
  'hubWorkers',
  /**
   * 2.2: `sessions.start`, `sessions.steer` (and the plugin's `sessions.steerFiles`) carry the turn's model (a model id
   * from GET /v1/models, or `auto`), effort and context, as the app's own composer sends them (./remote.ts).
   */
  'turnOptions',
  /** 2.2: the `session` and `realtime` topics relay the crew's live card (`code.crew`) of the sessions the hub may see. */
  'crewEvents',
  /** 2.2: `terminals.input` and `terminals.resize`, for terminals the hub opened through the link (./remote.ts). */
  'terminalInput',
  /**
   * 2.2: the app routes a session's MAIN turn over its routing ladder (`modelId: 'auto'`, or no model with the
   * session's routing mode on). No new op: the hub reads and writes the ladder and the modes with `api.call` on
   * `/v1/models/ladder`, `/v1/models/routing-mode` and `/v1/models`. The hub offers Auto only when this is agreed.
   */
  'routing',
  /**
   * 2.3: a session reads AutoHUB through its AI tools and SQL views and PROPOSES changes the person approves
   * (`POST APP_LINK_HUB_TOOLS_PATHS.*`, ./hub-tools.ts; the hub's `hubTools.decided` down). Nothing at the hub changes
   * before the person's Approve.
   */
  'hubTools',
  /**
   * 2.3: a demo build STAGED at the hub (`POST /app/builds { stage: true }`), not live until the person's Publish
   * (`APP_LINK_STAGED_PUBLISH_PATHS`, ./hub-tools.ts; the hub's `builds.stagedDecided` down).
   */
  'stagedPublish',
  /**
   * 2.4: off-LAN workers through the hub (./worker-tunnel.ts): an agent's worker TLS bytes tunnelled over the link to the
   * app's tunnel door (`workerTunnel.*` frames down and items up), and `routes` in a `workers.pairingCode` answer.
   */
  'hubWorkerTunnel',
  /**
   * 2.5: parent by request on the crew's card: a node's `worker` and the list's `workerSpend` (see the 2.5 note above).
   * No new op or frame.
   */
  'crewWorkers',
  /**
   * 2.6: the owner's AutoHUB credentials for the app's agents (./hub-credentials.ts): listed by name, one value asked
   * for at the moment of use and never stored by the app. No new frame.
   */
  'hubCredentials',
  /**
   * 2.8: the app's own web UI inside AutoHUB (./hosted-ui.ts): page tunnels (`workerTunnel.*` with `kind: 'page'`,
   * hub-opened) carrying the UI's `/v1` HTTP and its realtime socket to the app's page door. Offered only while the
   * person's "Open this app inside AutoHUB" is on.
   */
  'hostedUi',
  /**
   * 2.9: a running `lease.ssh`'s output as it arrives (`lease.sshOutput` down, ./leases.ts), so the app's turn shows a
   * live command card on the shell road. Without it the hub sends none and the answer is the final `lease.sshResult`.
   */
  'sshOutputStream',
  /**
   * 2.10: previews inside AutoHUB (./hosted-ui.ts `hostedPreviewRefusal`): a GET of a preview's capability path
   * (`/pf/`, `/pv/`, `/p/`) on a page tunnel, answered by the engine's preview routes without the launch token or the
   * owner's press. The hub serves the answer under its sandbox policy. Offered with `hostedUi`, never without it.
   */
  'hostedPreviews',
  /**
   * 2.12: the hub's directory down (`directory`, ./hub-directory.ts): its businesses with the cuck plugin enabled and
   * the people of each who may use it, sent after `hello` and whenever it changes. Offered by the app; a 2.11 hub never
   * sends it.
   */
  'hubDirectory',
] as const;
export type AppLinkCapability = (typeof APP_LINK_CAPABILITIES)[number];

/** Who the app is (pairing and the handshake). */
export interface AppLinkAppInfo {
  /** The app's own release (semver). */
  readonly version: string;
  /** The hub API it speaks. */
  readonly apiVersion: string;
  /** What the person calls this computer ("Riley's desktop"); shown at the hub. */
  readonly name: string;
}

/** Who the hub is (pairing, the handshake and `hello`). */
export interface AppLinkHubInfo {
  /** What the app shows ("home.example.org"). */
  readonly name: string;
  /** The plugin's release (semver). */
  readonly version: string;
  readonly apiVersion: string;
  /** The hub person who made the pairing code (the link's owner there). */
  readonly ownerName: string;
}

/** POST APP_LINK_PATHS.pair (unsigned: the key is what it registers). */
export interface AppLinkPairRequest {
  /** The one-time code the person made at the hub. */
  readonly code: string;
  /** The app's Ed25519 public key, raw 32 bytes, base64url. */
  readonly publicKey: string;
  readonly app: AppLinkAppInfo;
  readonly capabilities: readonly AppLinkCapability[];
  /** Milliseconds since the epoch, inside the replay window of the hub's clock. */
  readonly timestamp: number;
  /** Ed25519 over `pairingPayload(code, publicKey, app.name, timestamp)` (./signing.ts). */
  readonly proof: string;
}

export interface AppLinkPairResult {
  /** The install's id at the hub: every signed call names it. */
  readonly installId: string;
  readonly hub: AppLinkHubInfo;
  /** What the link uses (both sides offer it). */
  readonly capabilities: readonly AppLinkCapability[];
  /** How often the stream sends a heartbeat. */
  readonly heartbeatMs: number;
}

/** POST APP_LINK_PATHS.handshake (signed). */
export interface AppLinkHandshakeRequest {
  readonly app: AppLinkAppInfo;
  readonly capabilities: readonly AppLinkCapability[];
}

export interface AppLinkHandshakeResult {
  readonly hub: AppLinkHubInfo;
  readonly capabilities: readonly AppLinkCapability[];
  readonly heartbeatMs: number;
  /** The last batch sequence the hub accepted from this install (0: none): the app continues after it. */
  readonly lastSeq: number;
}

/** A JSON value. */
export type AppLinkJson =
  string | number | boolean | null | readonly AppLinkJson[] | { readonly [key: string]: AppLinkJson };

/** Who at the hub asked (for the app's own log; the hub decided whether they may). */
export interface AppLinkActor {
  /** The hub's person id. */
  readonly subject: string;
  readonly displayName: string;
}

/** What the hub may ask the app over the stream; the app answers with a `reply` item (2.1's remote: ./remote.ts). */
export type AppLinkHubRequest =
  | { readonly op: 'ping' }
  | { readonly op: 'projects.list' }
  | { readonly op: 'projects.get'; readonly projectId: string }
  /** The app's notes for the hub's person (P.17): only what that person may see, over the projects shared. */
  | {
      readonly op: 'memory.recall';
      readonly query: string;
      readonly projectId?: string;
      readonly limit?: number;
    }
  | AppLinkRemoteRequest
  /** P.10 (cc354): a test run's game server (./game-server.ts). */
  | AppLinkGameServerRequest
  /** Hub-linked workers (capability `hubWorkers`, ./hub-workers.ts). */
  | AppLinkHubWorkersRequest
  /** 2.3: a decision made at a hub door (capabilities `hubTools`, `stagedPublish`, ./hub-tools.ts). */
  | AppLinkHubToolsRequest;

export type AppLinkHubOp = AppLinkHubRequest['op'];

/** One server-sent event of the stream down (`event: <type>`, `data: <json>`). */
export type AppLinkDownFrame =
  | {
      readonly type: 'hello';
      readonly hub: AppLinkHubInfo;
      readonly heartbeatMs: number;
      readonly capabilities: readonly AppLinkCapability[];
    }
  | { readonly type: 'heartbeat'; readonly at: string }
  | {
      readonly type: 'request';
      readonly requestId: string;
      readonly actor: AppLinkActor | null;
      readonly request: AppLinkHubRequest;
    }
  | { readonly type: 'unlinked'; readonly reason: 'person' | 'revoked' }
  /** 2.1, L.20 (./leases.ts): the contract only; cc195 acts on them. */
  | AppLinkHubMachinesFrame
  | AppLinkLeaseFrame
  | AppLinkToolHostFrame
  | AppLinkLeaseSshResultFrame
  /** 2.9: a running command's output as it arrives (capability `sshOutputStream`). */
  | AppLinkLeaseSshOutputFrame
  /** cc232: interactive terminals (capability `leaseTerminals`). */
  | AppLinkLeaseTermDownFrame
  /** P.10 (cc354): player sockets of a test run's game server (capability `gameServers`). */
  | AppLinkGameServerDownFrame
  /** 2.4: off-LAN workers' TLS bytes through the hub (capability `hubWorkerTunnel`). */
  | AppLinkWorkerTunnelDownFrame
  /** 2.12: the hub's businesses and their people (capability `hubDirectory`). */
  | AppLinkHubDirectoryFrame;

export type AppLinkDownFrameType = AppLinkDownFrame['type'];

/**
 * A project as the hub sees it: never a secret value. A project secret is named by its reference only
 * (`secret:<name>`); the value stays in the app's vault.
 */
export interface AppLinkProject {
  readonly id: string;
  readonly name: string;
  readonly updatedAt: string;
  /** References of the project's secrets (`secret:<name>`), never values. */
  readonly secretRefs: readonly string[];
  /** 2.1: the hub job the project belongs to (`projects.linkJob`), when one was linked. */
  readonly job?: { readonly launchSiteJobId: string; readonly businessId: string };
}

/** What the outbox carries. */
export const APP_LINK_ROW_KINDS = ['spend', 'insight', 'audit', 'attention'] as const;
export type AppLinkRowKind = (typeof APP_LINK_ROW_KINDS)[number];

/** One outbox row: its id is stable across retries, and the hub keeps each id once (its idempotency key). */
export interface AppLinkRow {
  readonly id: string;
  readonly kind: AppLinkRowKind;
  readonly occurredAt: string;
  readonly payload: Readonly<Record<string, AppLinkJson>>;
}

export interface AppLinkErrorBody {
  readonly code: string;
  readonly message: string;
}

/** One item of a batch up. */
export type AppLinkUpItem =
  | { readonly type: 'reply'; readonly requestId: string; readonly ok: true; readonly result: AppLinkJson }
  | { readonly type: 'reply'; readonly requestId: string; readonly ok: false; readonly error: AppLinkErrorBody }
  /** The whole visible project set (a replacement, not a diff). */
  | { readonly type: 'projects'; readonly projects: readonly AppLinkProject[] }
  | { readonly type: 'rows'; readonly rows: readonly AppLinkRow[] }
  /** 2.1: a subscription's events, in order (./events.ts). */
  | { readonly type: 'events'; readonly subscriptionId: string; readonly events: readonly AppLinkEvent[] }
  /** 2.1: a subscription the app ended by itself (its session or project is gone or hidden, the relay failed). */
  | { readonly type: 'events.ended'; readonly subscriptionId: string; readonly reason: string }
  /** 2.1, L.20 (./leases.ts): the contract only. */
  | AppLinkLeaseOpen
  | AppLinkLeaseClose
  | AppLinkToolHostFrame
  | AppLinkLeaseSsh
  /** A machine's settings (its relay slots), only to a hub whose offer carries them (./leases.ts). */
  | AppLinkMachineSettings
  | AppLinkLeaseSshCancel
  /** cc232: interactive terminals (capability `leaseTerminals`). */
  | AppLinkLeaseTermUpItem
  /** P.10 (cc354): player sockets of a test run's game server (capability `gameServers`). */
  | AppLinkGameServerUpItem
  /** 2.4: off-LAN workers' TLS bytes through the hub (capability `hubWorkerTunnel`). */
  | AppLinkWorkerTunnelUpItem;

/**
 * POST APP_LINK_PATHS.batches (signed). `seq` is per install and must be greater than the last the hub accepted:
 *  - seq ≤ last with another body: refused `out-of-order`, the answer naming `lastSeq`; the app sends its items again
 *    after it (every item is idempotent: replies by request id, the project set is a replacement, rows by id);
 *  - seq = last with the same body (a receipt lost on the way back): answered again as `duplicate`, nothing redone.
 */
export interface AppLinkBatch {
  readonly seq: number;
  readonly sentAt: string;
  readonly items: readonly AppLinkUpItem[];
}

export interface AppLinkBatchReceipt {
  readonly seq: number;
  readonly status: 'accepted' | 'duplicate';
  /** The row ids the hub now holds (new or already held): the app never sends those again. */
  readonly acceptedRows: readonly string[];
}

/** The most bytes in one piece of a transfer (well under every AutoHUB edge ceiling). */
export const APP_LINK_MAX_PIECE_BYTES = 8 * 1024 * 1024;
/** The smallest body ceiling between the app and the plugin (AutoHUB's multipart limit). */
export const APP_LINK_EDGE_BODY_CEILING = 50 * 1024 * 1024;
/** The most bytes in a non-transfer body (a batch, a handshake). */
export const APP_LINK_MAX_JSON_BYTES = 4 * 1024 * 1024;

/** POST APP_LINK_PATHS.transfers (signed): announces a transfer; the hub answers the pieces it already has. */
export interface AppLinkTransferOpen {
  /** The app's id for it (a UUID): opening it again resumes. */
  readonly transferId: string;
  readonly purpose: 'file' | 'artifact';
  readonly name: string;
  readonly size: number;
  /** SHA-256 of the whole, base64url. */
  readonly sha256: string;
  readonly pieceBytes: number;
  readonly pieces: number;
}

export interface AppLinkTransferState {
  readonly transferId: string;
  /** Piece indexes the hub holds. */
  readonly have: readonly number[];
}

/** POST APP_LINK_PATHS.transferComplete: the hub checks the whole's SHA-256. */
export interface AppLinkTransferDone {
  readonly transferId: string;
  readonly sha256: string;
  readonly size: number;
}

/** POST APP_LINK_PATHS.unlink (signed). */
export interface AppLinkUnlinkRequest {
  readonly reason: 'person';
}

/**
 * The refusal codes, each as `{ error: { code, message } }`:
 *  - unauthorized   no such install, a bad or missing signature;
 *  - stale          the timestamp is outside the replay window;
 *  - replayed       the nonce was seen inside the window;
 *  - out-of-order   a batch's seq is not after the last accepted (`lastSeq` in the body);
 *  - incompatible   the other side's API major differs (a 1.x hub or app), or its minor is newer;
 *  - code-invalid   a pairing code that is unknown, used or expired;
 *  - too-large      a body or piece over its ceiling;
 *  - app-offline    what the HUB answers its own people (its UI, its AI tools) for a linked app that is not
 *                   connected now: never an empty list. `lastSeenAt` says since when.
 */
export const APP_LINK_ERROR_CODES = [
  'unauthorized',
  'stale',
  'replayed',
  'out-of-order',
  'incompatible',
  'code-invalid',
  'too-large',
  'app-offline',
] as const;
export type AppLinkErrorCode = (typeof APP_LINK_ERROR_CODES)[number];

export const APP_OFFLINE: AppLinkErrorCode = 'app-offline';

/** The hub's `app-offline` answer to its own callers. */
export interface AppLinkOfflineAnswer {
  readonly error: { readonly code: 'app-offline'; readonly message: string; readonly lastSeenAt: string | null };
}

/** An out-of-order refusal's body. */
export interface AppLinkOutOfOrder {
  readonly error: { readonly code: 'out-of-order'; readonly message: string; readonly lastSeq: number };
}
