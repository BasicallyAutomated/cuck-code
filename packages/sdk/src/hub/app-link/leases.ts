/**
 * Hub API 2.1, the CONTRACT for AutoHUB agents as the app's machines (ledger L.20; lane cc195 implements it on both
 * sides, nothing here runs a lease). With AutoHUB plugged in, the app's machines ARE the fleet agents the hub offers
 * it, with no second pairing:
 *
 *   hubMachines  down   the agents this app may use, sent after `hello` and again whenever the set changes (a
 *                       replacement, not a diff): each with the highest level the hub grants here (P.24 decides; in v1
 *                       platform admins hold everything on any machine), and how it is reached
 *   lease.open   up     the app asks for an agent at a level for a session or project
 *   lease        down   the hub's answer: granted (with the level, which may be lower than asked), refused (with the
 *                       reason) or closed (the hub ended it: the opt-in withdrawn, the agent gone, a person revoked it)
 *   lease.close  up     the app is done with it
 *   toolHost     both   one tool-host protocol frame (packages/tool-host) relayed through the hub for a granted lease,
 *                       base64, at most APP_LINK_MAX_TOOL_HOST_FRAME_BYTES decoded (the shared connection's 64 KiB
 *                       frame ceiling, A0.4), numbered per lease and direction; `binary: true` on a binary frame
 *   lease.ssh    up     one command over the agent's reverse-tunnel SSH (shell, files, services, machine settings), on
 *                       a FULL lease only; stopped by the lease's kill switch (hub-side, C4f.6)
 *   lease.sshResult down  that command's outcome (exit code, output, whether it was cut short)
 *   lease.sshOutput down  2.9 (capability `sshOutputStream`): that command's output AS IT ARRIVES, so the app can show a
 *                         running command; `callId` is the `lease.ssh`'s `requestId`, `seq` numbers a call's frames 1, 2, …
 *                         (see `AppLinkLeaseSshOutputFrame`). `lease.sshResult` still carries the whole output.
 *
 * Extensions the hub half added (AutoHUB ah103, the plugin's src/server/lease/items.ts), adopted by cc211:
 * `lease.open.gateway` (the app's LAN worker gateway: its URL, certificate fingerprint and a one-time pairing code
 * the APP made; the hub then grants `lan-tool-host` and tells the agent to dial it, pinned), `toolHost.binary`,
 * `lease.ssh` / `lease.sshResult`, and `businessId` on each `hubMachines` entry.
 *
 * Added by cc232 (ledger L.20, "the app remains"), adopted by AutoHUB ah121:
 *
 *   lease.term.open    up    an INTERACTIVE terminal over the agent's reverse-tunnel SSH on a granted FULL lease (a PTY
 *                            of `cols` × `rows`; the login shell, or `command`), beside the one-command `lease.ssh`
 *   lease.term         down  the hub's answer: `opened`, or `refused` with the reason (needs-full, unknown-lease,
 *                            too-many, no-ssh, …)
 *   lease.term.input   up    keystrokes, base64, at most APP_LINK_TERM_CHUNK_BYTES decoded, numbered per terminal 1, 2, …
 *   lease.term.output  down  the terminal's output, the same shape and numbering (its own sequence)
 *   lease.term.resize  up    the PTY's new size
 *   lease.term.close   up    the app is done with it (the hub hangs the shell up)
 *   lease.term.exit    down  the terminal ended: the shell's exit status (`exitCode` / `exitSignal`), or why it was
 *                            cut (`reason`: closed by the app, its lease closed, the hub's limit, an error)
 *
 * Capability `leaseTerminals` (both sides offer it; without it the app opens no terminal and sends none of these).
 * A frame out of order, seen twice or over the chunk ceiling ends that terminal (`checkLeaseTermDownFrame` /
 * `checkLeaseTermUpItem`); a lease that closes ends its terminals (the hub sends `lease.term.exit`, reason
 * `lease-closed`). At most APP_LINK_MAX_TERMS_PER_LEASE terminals per lease.
 *
 * Sync, collect and lanes over a RELAYED lease need no hub frames of their own: they ride the tool-host protocol's
 * transfer-in-frames extension (packages/tool-host/src/protocol/worker-xfer.ts: `xfer.chunk` / `xfer.ack` /
 * `xfer.end` / `xfer.fail`, each at most 64 KiB, numbered, resumable, a SHA-256 per transfer) inside ordinary
 * `toolHost` frames, which the hub relays unchanged. The agent's embedded tool-host must be the rev that serves them
 * (src-tauri/tool-host `WorkerSide::with_transfers`).
 *
 * Machine slots (optional fields; a side that does not know them ignores them, so either side may be older):
 *
 *   lease.open.road    up    `ssh`: a lease for SSH only (`lease.ssh`, `lease.term.*`, Full). The hub opens NO relay
 *                            for it and grants route `ssh`; a hub that does not know it relays as before (each such
 *                            lease then holds one of the agent's relay slots until it closes)
 *   relaySlots         down  on a `hubMachines` entry: how many relayed leases may be open on the machine at once, its
 *                            per-machine setting (APP_LINK_DEFAULT_RELAY_SLOTS unless a person changed it, at most
 *                            APP_LINK_MAX_RELAY_SLOTS); absent: a hub that does not say (the agent's own 16)
 *   lease (refused)    down  reason `busy` when the machine's relay slots are all taken, with `slots` (how many are
 *                            open, and the most): the app waits for a free one, or says so, never "lease-closed"
 *   machine.settings   up    the person's setting for one machine (`relaySlots`); the hub checks they may manage it,
 *                            keeps it and offers the machine again with it
 *   lease.ssh.cancel   up    stops ONE running `lease.ssh` (its `requestId`), so several commands share one SSH lease
 *                            and a Stop ends only its own; the hub answers it `lease.sshResult` (`killedBy`
 *                            `sessionEnded`)
 *
 * A hub whose offer carries `relaySlots` knows all of these; the app sends `machine.settings` and `lease.ssh.cancel`
 * only to such a hub (to an older one, a Stop closes the lease the command runs on).
 *
 * Stockyard (accounts phase 5b; optional fields, no version bump: a side that does not know them ignores them):
 *
 *   inventory            down  on a `hubMachines` entry (the cuck plugin 0.6.31+): the agent's Stockyard item and who
 *                              it is assigned to (`AppLinkHubInventory`), null when its item was deleted, re-sent
 *                              within ~15 s of a change. A malformed value drops the FIELD, never the agent
 *                              (`hubMachineInventory`); absent, null and malformed all read as "no assignee".
 *   stockyardAutoAssign  down  on the `hubMachines` frame: the hub's AutoHUB admin turned on, for this deployment, that
 *                              each agent is assigned in the app to the person its Stockyard item is assigned to
 *                              (through the link's hub people). Anything but `true` (absent: a hub that does not say,
 *                              a 2.11 peer) is off (`stockyardAutoAssignOf`). The app only reads it; it is the hub's.
 *
 * The hub decides access at EVERY lease (the per-agent opt-in, who may lease which agent at what level, impersonation
 * refused); the app never assumes an agent it was offered is still leasable. Capabilities: `hubMachines` (the
 * down frames), `leases` (lease.* and toolHost). The checks below are what both sides run on what they receive.
 */

/** A machine level, lowest first (none: listed, not leasable). */
export const APP_LINK_MACHINE_LEVELS = ['none', 'sandbox', 'direct', 'full'] as const;
export type AppLinkMachineLevel = (typeof APP_LINK_MACHINE_LEVELS)[number];

/** How a fleet agent is reached: its reverse-tunnel SSH, its embedded tool-host on the LAN, or relayed by the hub. */
export const APP_LINK_AGENT_ROUTES = ['ssh', 'lan-tool-host', 'relay'] as const;
export type AppLinkAgentRoute = (typeof APP_LINK_AGENT_ROUTES)[number];

/** One fleet agent the hub offers this app. */
export interface AppLinkHubMachine {
  /** The hub's agent id. */
  readonly agentId: string;
  readonly name: string;
  readonly platform: 'linux' | 'windows' | 'macos';
  readonly online: boolean;
  /** The highest level the hub grants this app on it. */
  readonly maxLevel: AppLinkMachineLevel;
  readonly routes: readonly AppLinkAgentRoute[];
  /** The machine's fingerprint: the app merges its own machine (also an agent) into one entry by it. */
  readonly fingerprint: string | null;
  /**
   * Whether its tool-host places Sandbox sessions. Absent counts as false (the built-in worker places none until
   * Cuck Code A5.36): the app asks for a Sandbox lease only where this is true, and an agent placing none starts at
   * `maxLevel` instead of Sandbox (server/features/machines/hub-levels.ts).
   */
  readonly sandboxes?: boolean;
  /**
   * P.23: the device's notes from the hub's note store (Admin › Device agents), the one store an agent machine's
   * notes live in. Absent: the hub sends none (the app then shows none, never its own for that machine).
   */
  readonly notes?: readonly AppLinkHubMachineNote[];
  /** Where AutoHUB keeps the agent (the organization it is paired to); absent from a hub that does not say. */
  readonly businessId?: string;
  /**
   * The machine's own hostname, so a paired machine is told apart from another by more than a name like "localhost".
   * Optional (a hub that does not know sends none; absent means unknown). At most 80 characters.
   */
  readonly hostname?: string;
  /** The machine's OS and architecture as the hub reports them (`linux aarch64`). At most 80 characters. */
  readonly os?: string;
  /** The LAN IPv4 addresses the hub can vouch for (at most 8); absent or empty means unknown, never "none". */
  readonly addresses?: readonly string[];
  /**
   * How many relayed leases may be open on it at once (its per-machine setting, 1 to APP_LINK_MAX_RELAY_SLOTS);
   * absent: a hub that does not say (the agent's built-in APP_LINK_DEFAULT_RELAY_SLOTS).
   */
  readonly relaySlots?: number;
  /**
   * Accounts phase 5b: the agent's Stockyard item, as the hub's inventory keeps it; null when the item was deleted;
   * absent from a hub that does not say. Read it through `hubMachineInventory` (a malformed value reads as absent).
   */
  readonly inventory?: AppLinkHubInventory | null;
}

/** A person of the hub's inventory: their id at that hub (the same id its page tunnels vouch for), and their name. */
export interface AppLinkHubInventoryPerson {
  readonly personId: string;
  readonly name: string;
}

/** An agent's Stockyard item (each text field at most APP_LINK_MAX_INVENTORY_TEXT characters, null when unknown). */
export interface AppLinkHubInventory {
  readonly itemId: string;
  readonly assetTag: string | null;
  readonly name: string | null;
  readonly manufacturer: string | null;
  readonly model: string | null;
  readonly location: string | null;
  readonly status: string | null;
  /** Who the item is assigned to (null: nobody). */
  readonly assignee: AppLinkHubInventoryPerson | null;
  /** Who looks after it (null: nobody). */
  readonly custodian: AppLinkHubInventoryPerson | null;
}

export const APP_LINK_MAX_INVENTORY_TEXT = 200;

/** The relayed leases an agent holds at once unless its setting says otherwise (the agent's built-in limit). */
export const APP_LINK_DEFAULT_RELAY_SLOTS = 16;
/** The most a machine's setting may allow (each relayed lease is a tool-host session of its own on the agent). */
export const APP_LINK_MAX_RELAY_SLOTS = 64;
/** The refusal reason when every relay slot of the machine is taken (`slots` on the frame says how many). */
export const APP_LINK_BUSY_REASON = 'busy';

/** Whether `value` is a relay-slot count a machine's setting may hold. */
export const relaySlotsOk = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 1 && value <= APP_LINK_MAX_RELAY_SLOTS;

/** One device note as the hub keeps it (P.23): at most APP_LINK_MAX_NOTES per machine, each at most 2,000 characters. */
export interface AppLinkHubMachineNote {
  readonly id: string;
  readonly body: string;
  /** Who wrote it last, as a person reads it. */
  readonly authorName: string;
  /** An AI agent wrote it (accepted through a chat card at the hub). */
  readonly ai: boolean;
  readonly updatedAt: string;
}

export const APP_LINK_MAX_NOTES = 40;
export const APP_LINK_MAX_NOTE_LENGTH = 2000;

/** The `hubMachines` down frame. */
export interface AppLinkHubMachinesFrame {
  readonly type: 'hubMachines';
  readonly machines: readonly AppLinkHubMachine[];
  readonly at: string;
  /**
   * Accounts phase 5b: the hub's AutoHUB admin turned Stockyard auto-assign on for this deployment (the hub's switch;
   * absent: off). Read it through `stockyardAutoAssignOf`.
   */
  readonly stockyardAutoAssign?: boolean;
}

/** The `lease` down frame. */
export type AppLinkLeaseFrame =
  | {
      readonly type: 'lease';
      readonly leaseId: string;
      readonly status: 'granted';
      readonly level: Exclude<AppLinkMachineLevel, 'none'>;
      readonly route: AppLinkAgentRoute;
      /** On `lan-tool-host`: the one-time pairing code the agent dials the app's worker gateway with. */
      readonly pairingCode?: string;
    }
  | {
      readonly type: 'lease';
      readonly leaseId: string;
      readonly status: 'refused' | 'closed';
      readonly reason: string;
      /** With reason `busy`: the machine's relay slots open now, and the most it allows. */
      readonly slots?: { readonly open: number; readonly max: number };
    };

/** The relayed tool-host frame, both ways. */
export interface AppLinkToolHostFrame {
  readonly type: 'toolHost';
  readonly leaseId: string;
  /** Per lease and direction: 1, 2, … (a frame out of order or seen twice is refused). */
  readonly seq: number;
  /** One tool-host protocol frame, base64. */
  readonly frame: string;
  /** A binary worker-wire frame (absent or false: a text frame's UTF-8). */
  readonly binary?: boolean;
}

/**
 * The app's LAN worker gateway, named in `lease.open`: the hub then grants the `lan-tool-host` road and has the agent
 * dial `url`, pinned to `fingerprint` (SHA-256 of its certificate, hex, colons allowed), pairing with `pairingCode`,
 * a one-time code the APP made and bound to that agent's machine entry (8 characters of the pairing alphabet).
 */
export interface AppLinkLeaseGateway {
  readonly url: string;
  readonly fingerprint: string;
  readonly pairingCode: string;
}

/** The up items. */
export interface AppLinkLeaseOpen {
  readonly type: 'lease.open';
  /** The app's id for the lease (a UUID): asking again with it is the same lease. */
  readonly leaseId: string;
  readonly agentId: string;
  readonly level: Exclude<AppLinkMachineLevel, 'none'>;
  readonly projectId: string | null;
  readonly sessionId: string | null;
  /** The app's LAN gateway (the `lan-tool-host` road); absent: the hub relays the frames. */
  readonly gateway?: AppLinkLeaseGateway;
  /** `ssh`: SSH only (Full): the hub opens no relay and grants route `ssh` (an older hub ignores it and relays). */
  readonly road?: 'ssh';
}

/** The person's setting for one machine: the hub keeps it and offers the machine again with it (no answer frame). */
export interface AppLinkMachineSettings {
  readonly type: 'machine.settings';
  readonly agentId: string;
  /** 1 to APP_LINK_MAX_RELAY_SLOTS. */
  readonly relaySlots: number;
}

export interface AppLinkLeaseClose {
  readonly type: 'lease.close';
  readonly leaseId: string;
  readonly reason: 'done' | 'cancelled' | 'failed';
}

/** One command over the agent's reverse-tunnel SSH, on a granted FULL lease. */
export interface AppLinkLeaseSsh {
  readonly type: 'lease.ssh';
  readonly leaseId: string;
  /** The app's id for the command: its answer names it. */
  readonly requestId: string;
  /** At most APP_LINK_MAX_SSH_COMMAND characters. */
  readonly command: string;
  /** At most APP_LINK_SSH_MAX_MS (the hub caps it); absent: APP_LINK_SSH_DEFAULT_MS. */
  readonly timeoutMs?: number;
}

/** Stops one running `lease.ssh` on the lease (to a hub whose offer carries `relaySlots`; see above). */
export interface AppLinkLeaseSshCancel {
  readonly type: 'lease.ssh.cancel';
  readonly leaseId: string;
  readonly requestId: string;
}

/** The `lease.sshResult` down frame: one command's outcome, or why it did not run. */
export interface AppLinkLeaseSshResultFrame {
  readonly type: 'lease.sshResult';
  readonly leaseId: string;
  readonly requestId: string;
  /** It ran (whatever its exit code); false: it did not (`error` says why: unknown-lease, needs-full, lease-closed…). */
  readonly ok: boolean;
  readonly exitCode?: number | null;
  readonly exitSignal?: string | null;
  readonly output?: string;
  readonly truncated?: boolean;
  readonly ms?: number;
  readonly killedBy?: 'timeout' | 'sessionEnded' | null;
  readonly error?: string;
}

/**
 * 2.9, capability `sshOutputStream` (both sides agree it; without it the hub sends none): a running `lease.ssh`'s output
 * as it arrives. At most APP_LINK_SSH_OUTPUT_FRAME_BYTES decoded per frame, numbered per call from 1, at most
 * APP_LINK_SSH_OUTPUT_FRAMES_PER_SECOND a second per call (the hub coalesces). `data` is UTF-8 text, or base64 when
 * `encoding` is `base64`. `stream` is `stdout` unless the road can tell stderr apart (the hub's runSsh merges them).
 * Purely live: the final `lease.sshResult` is the record, and a frame lost or ignored costs nothing.
 */
export interface AppLinkLeaseSshOutputFrame {
  readonly type: 'lease.sshOutput';
  readonly leaseId: string;
  readonly callId: string;
  readonly stream: 'stdout' | 'stderr';
  readonly data: string;
  readonly encoding?: 'utf8' | 'base64';
  readonly seq: number;
}

export const APP_LINK_SSH_OUTPUT_FRAME_BYTES = 64 * 1024;
export const APP_LINK_SSH_OUTPUT_FRAMES_PER_SECOND = 10;

/** Checks a `lease.sshOutput` frame from the hub; `lastSeq` is the last seq accepted for that call (0 for none). */
export function checkLeaseSshOutputFrame(frame: unknown, lastSeq: number): AppLinkFrameCheck {
  if (typeof frame !== 'object' || frame === null) return { ok: false, code: 'malformed', message: 'not an object' };
  const v = frame as Record<string, unknown>;
  const enc = v['encoding'];
  const data = v['data'];
  if (
    v['type'] !== 'lease.sshOutput' ||
    typeof v['leaseId'] !== 'string' ||
    !ID.test(v['leaseId']) ||
    typeof v['callId'] !== 'string' ||
    !ID.test(v['callId']) ||
    (v['stream'] !== 'stdout' && v['stream'] !== 'stderr') ||
    (enc !== undefined && enc !== 'utf8' && enc !== 'base64') ||
    typeof data !== 'string'
  )
    return { ok: false, code: 'malformed', message: 'not a lease.sshOutput frame' };
  if (enc === 'base64') {
    if (data.length % 4 !== 0 || !BASE64.test(data))
      return { ok: false, code: 'malformed', message: 'the data is not base64' };
  }
  const bytes = enc === 'base64' ? base64DecodedBytes(data) : new TextEncoder().encode(data).length;
  if (bytes > APP_LINK_SSH_OUTPUT_FRAME_BYTES)
    return { ok: false, code: 'too-large', message: 'an output frame carries at most 64 KiB' };
  const seq = v['seq'];
  if (typeof seq !== 'number' || !Number.isSafeInteger(seq) || seq !== lastSeq + 1)
    return { ok: false, code: 'out-of-order', message: `expected seq ${String(lastSeq + 1)}` };
  return { ok: true };
}

export const APP_LINK_MAX_SSH_COMMAND = 8000;
export const APP_LINK_SSH_MAX_MS = 10 * 60_000;
export const APP_LINK_SSH_DEFAULT_MS = 2 * 60_000;

/** Checks a `lease.sshResult` frame from the hub. */
export function checkLeaseSshResultFrame(frame: unknown): AppLinkFrameCheck {
  if (typeof frame !== 'object' || frame === null) return { ok: false, code: 'malformed', message: 'not an object' };
  const value = frame as Partial<Record<keyof AppLinkLeaseSshResultFrame, unknown>>;
  const optional = (key: keyof AppLinkLeaseSshResultFrame, kind: 'string' | 'number' | 'boolean'): boolean =>
    value[key] === undefined || value[key] === null || typeof value[key] === kind;
  const ok =
    value.type === 'lease.sshResult' &&
    typeof value.leaseId === 'string' &&
    ID.test(value.leaseId) &&
    typeof value.requestId === 'string' &&
    ID.test(value.requestId) &&
    typeof value.ok === 'boolean' &&
    optional('exitCode', 'number') &&
    optional('exitSignal', 'string') &&
    optional('output', 'string') &&
    optional('truncated', 'boolean') &&
    optional('ms', 'number') &&
    (value.killedBy === undefined ||
      value.killedBy === null ||
      value.killedBy === 'timeout' ||
      value.killedBy === 'sessionEnded') &&
    optional('error', 'string');
  return ok ? { ok: true } : { ok: false, code: 'malformed', message: 'not a lease.sshResult frame' };
}

/** The most bytes one relayed tool-host frame carries, decoded (A0.4's shared 64 KiB frame). */
export const APP_LINK_MAX_TOOL_HOST_FRAME_BYTES = 64 * 1024;

export type AppLinkFrameCheck =
  | { readonly ok: true }
  | { readonly ok: false; readonly code: 'malformed' | 'too-large' | 'out-of-order'; readonly message: string };

const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;
const ID = /^[\w.:-]{1,128}$/;

/** The decoded size of a base64 string (without decoding it). */
export function base64DecodedBytes(text: string): number {
  const padding = text.endsWith('==') ? 2 : text.endsWith('=') ? 1 : 0;
  return Math.floor((text.length * 3) / 4) - padding;
}

/**
 * Checks one relayed tool-host frame: well formed, at most 64 KiB decoded, and the next of its lease's direction
 * (`lastSeq`: the last one accepted, 0 for none).
 */
export function checkToolHostFrame(frame: unknown, lastSeq: number): AppLinkFrameCheck {
  if (typeof frame !== 'object' || frame === null) return { ok: false, code: 'malformed', message: 'not an object' };
  const value = frame as Partial<Record<keyof AppLinkToolHostFrame, unknown>>;
  if (value.type !== 'toolHost' || typeof value.leaseId !== 'string' || !ID.test(value.leaseId)) {
    return { ok: false, code: 'malformed', message: 'not a toolHost frame' };
  }
  if (typeof value.frame !== 'string' || value.frame.length % 4 !== 0 || !BASE64.test(value.frame)) {
    return { ok: false, code: 'malformed', message: 'the frame is not base64' };
  }
  if (base64DecodedBytes(value.frame) > APP_LINK_MAX_TOOL_HOST_FRAME_BYTES) {
    return { ok: false, code: 'too-large', message: 'a relayed tool-host frame carries at most 64 KiB' };
  }
  if (value.binary !== undefined && typeof value.binary !== 'boolean') {
    return { ok: false, code: 'malformed', message: 'binary is not a boolean' };
  }
  if (typeof value.seq !== 'number' || !Number.isSafeInteger(value.seq) || value.seq !== lastSeq + 1) {
    return { ok: false, code: 'out-of-order', message: `expected seq ${String(lastSeq + 1)}` };
  }
  return { ok: true };
}

const LEVELS = new Set<string>(APP_LINK_MACHINE_LEVELS);
const ROUTES = new Set<string>(APP_LINK_AGENT_ROUTES);
const PLATFORMS = new Set(['linux', 'windows', 'macos']);

function notesOk(notes: unknown): boolean {
  if (!Array.isArray(notes) || notes.length > APP_LINK_MAX_NOTES) return false;
  return (notes as unknown[]).every((entry) => {
    const note = (typeof entry === 'object' && entry !== null ? entry : {}) as Partial<
      Record<keyof AppLinkHubMachineNote, unknown>
    >;
    return (
      typeof note.id === 'string' &&
      ID.test(note.id) &&
      typeof note.body === 'string' &&
      note.body.length <= APP_LINK_MAX_NOTE_LENGTH &&
      typeof note.authorName === 'string' &&
      typeof note.ai === 'boolean' &&
      typeof note.updatedAt === 'string'
    );
  });
}

/** Checks a `hubMachines` frame from the hub: every entry well formed, agent ids unique. */
export function checkHubMachinesFrame(frame: unknown): AppLinkFrameCheck {
  if (typeof frame !== 'object' || frame === null) return { ok: false, code: 'malformed', message: 'not an object' };
  const value = frame as Partial<Record<keyof AppLinkHubMachinesFrame, unknown>>;
  if (value.type !== 'hubMachines' || !Array.isArray(value.machines) || typeof value.at !== 'string') {
    return { ok: false, code: 'malformed', message: 'not a hubMachines frame' };
  }
  const ids = new Set<string>();
  for (const entry of value.machines as unknown[]) {
    const machine = (typeof entry === 'object' && entry !== null ? entry : {}) as Partial<
      Record<keyof AppLinkHubMachine, unknown>
    >;
    const ok =
      typeof machine.agentId === 'string' &&
      ID.test(machine.agentId) &&
      !ids.has(machine.agentId) &&
      typeof machine.name === 'string' &&
      typeof machine.platform === 'string' &&
      PLATFORMS.has(machine.platform) &&
      typeof machine.online === 'boolean' &&
      typeof machine.maxLevel === 'string' &&
      LEVELS.has(machine.maxLevel) &&
      Array.isArray(machine.routes) &&
      (machine.routes as unknown[]).every((route) => typeof route === 'string' && ROUTES.has(route)) &&
      (machine.fingerprint === null || typeof machine.fingerprint === 'string') &&
      (machine.sandboxes === undefined || typeof machine.sandboxes === 'boolean') &&
      (machine.notes === undefined || notesOk(machine.notes)) &&
      (machine.businessId === undefined || (typeof machine.businessId === 'string' && ID.test(machine.businessId))) &&
      (machine.hostname === undefined || (typeof machine.hostname === 'string' && machine.hostname.length <= 80)) &&
      (machine.os === undefined || (typeof machine.os === 'string' && machine.os.length <= 80)) &&
      (machine.addresses === undefined ||
        (Array.isArray(machine.addresses) &&
          machine.addresses.length <= 8 &&
          (machine.addresses as unknown[]).every((address) => typeof address === 'string' && address.length <= 45))) &&
      (machine.relaySlots === undefined || relaySlotsOk(machine.relaySlots));
    if (!ok) return { ok: false, code: 'malformed', message: 'a machine entry is not well formed' };
    ids.add(machine.agentId as string);
  }
  return { ok: true };
}

const inventoryText = (value: unknown): value is string | null =>
  value === null || (typeof value === 'string' && value.length <= APP_LINK_MAX_INVENTORY_TEXT);

const inventoryPerson = (value: unknown): AppLinkHubInventoryPerson | null | undefined => {
  if (value === null) return null;
  if (typeof value !== 'object') return undefined;
  const person = value as Partial<Record<keyof AppLinkHubInventoryPerson, unknown>>;
  return typeof person.personId === 'string' &&
    person.personId.length >= 1 &&
    person.personId.length <= APP_LINK_MAX_INVENTORY_TEXT &&
    typeof person.name === 'string' &&
    person.name.length <= APP_LINK_MAX_INVENTORY_TEXT
    ? { personId: person.personId, name: person.name }
    : undefined;
};

/**
 * An offered agent's Stockyard item (accounts phase 5b), checked: null when the hub says none, does not say, or says
 * something malformed (the agent itself stays offered: `checkHubMachinesFrame` never looks at it). Absent text fields
 * read as null; only the fields named here are kept.
 */
export function hubMachineInventory(machine: AppLinkHubMachine): AppLinkHubInventory | null {
  const raw: unknown = (machine as { readonly inventory?: unknown }).inventory;
  if (typeof raw !== 'object' || raw === null) return null;
  const item = raw as Partial<Record<keyof AppLinkHubInventory, unknown>>;
  if (typeof item.itemId !== 'string' || item.itemId.length < 1 || item.itemId.length > APP_LINK_MAX_INVENTORY_TEXT)
    return null;
  const texts = ['assetTag', 'name', 'manufacturer', 'model', 'location', 'status'] as const;
  const read = Object.fromEntries(texts.map((key) => [key, item[key] ?? null])) as Record<
    (typeof texts)[number],
    unknown
  >;
  if (!texts.every((key) => inventoryText(read[key]))) return null;
  const assignee = inventoryPerson(item.assignee ?? null);
  const custodian = inventoryPerson(item.custodian ?? null);
  if (assignee === undefined || custodian === undefined) return null;
  return {
    itemId: item.itemId,
    assetTag: read.assetTag as string | null,
    name: read.name as string | null,
    manufacturer: read.manufacturer as string | null,
    model: read.model as string | null,
    location: read.location as string | null,
    status: read.status as string | null,
    assignee,
    custodian,
  };
}

/** Whether a `hubMachines` frame says the hub turned Stockyard auto-assign on (anything but `true` is off). */
export const stockyardAutoAssignOf = (frame: AppLinkHubMachinesFrame): boolean =>
  (frame as { readonly stockyardAutoAssign?: unknown }).stockyardAutoAssign === true;

/** Whether a granted level stays within what was asked and what the agent allows here. */
export function levelWithin(granted: AppLinkMachineLevel, ceiling: AppLinkMachineLevel): boolean {
  return APP_LINK_MACHINE_LEVELS.indexOf(granted) <= APP_LINK_MACHINE_LEVELS.indexOf(ceiling);
}

// ── interactive terminals over the agent's SSH (cc232) ───────────────────────────────────────────────────────────

/** The most bytes one `lease.term.input` / `lease.term.output` carries, decoded (a frame stays well under 64 KiB). */
export const APP_LINK_TERM_CHUNK_BYTES = 16 * 1024;
/** Terminals one lease may hold open at once. */
export const APP_LINK_MAX_TERMS_PER_LEASE = 4;
/** The PTY's size bounds. */
export const APP_LINK_TERM_MAX_COLS = 1000;
export const APP_LINK_TERM_MAX_ROWS = 500;

/** Up: an interactive terminal over the agent's SSH, on a granted FULL lease. */
export interface AppLinkLeaseTermOpen {
  readonly type: 'lease.term.open';
  readonly leaseId: string;
  /** The app's id for the terminal (unique per lease): every other frame of it names it. */
  readonly termId: string;
  readonly cols: number;
  readonly rows: number;
  /** What runs in the PTY (at most APP_LINK_MAX_SSH_COMMAND characters); absent: the login shell. */
  readonly command?: string;
}

/** Up: keystrokes (or pasted text) for the terminal, base64; `seq` 1, 2, … per terminal. */
export interface AppLinkLeaseTermInput {
  readonly type: 'lease.term.input';
  readonly leaseId: string;
  readonly termId: string;
  readonly seq: number;
  readonly data: string;
}

/** Up: the terminal's window changed size. */
export interface AppLinkLeaseTermResize {
  readonly type: 'lease.term.resize';
  readonly leaseId: string;
  readonly termId: string;
  readonly cols: number;
  readonly rows: number;
}

/** Up: the app is done with the terminal (the hub hangs its shell up). */
export interface AppLinkLeaseTermClose {
  readonly type: 'lease.term.close';
  readonly leaseId: string;
  readonly termId: string;
}

/** Down: the hub's answer to `lease.term.open`. */
export type AppLinkLeaseTermFrame =
  | { readonly type: 'lease.term'; readonly leaseId: string; readonly termId: string; readonly status: 'opened' }
  | {
      readonly type: 'lease.term';
      readonly leaseId: string;
      readonly termId: string;
      readonly status: 'refused';
      /** needs-full, unknown-lease, lease-closed, too-many, no-ssh, offline, … */
      readonly reason: string;
    };

/** Down: the terminal's output, base64; `seq` 1, 2, … per terminal (its own numbering). */
export interface AppLinkLeaseTermOutputFrame {
  readonly type: 'lease.term.output';
  readonly leaseId: string;
  readonly termId: string;
  readonly seq: number;
  readonly data: string;
}

/** Why a terminal ended, when its shell did not simply exit. */
export const APP_LINK_TERM_END_REASONS = ['exited', 'closed', 'lease-closed', 'limit', 'error'] as const;
export type AppLinkTermEndReason = (typeof APP_LINK_TERM_END_REASONS)[number];

/** Down: the terminal ended (the last frame of it). */
export interface AppLinkLeaseTermExitFrame {
  readonly type: 'lease.term.exit';
  readonly leaseId: string;
  readonly termId: string;
  /** The shell's exit code (null: it was killed by a signal, or never started). */
  readonly exitCode: number | null;
  readonly exitSignal: string | null;
  readonly reason: AppLinkTermEndReason;
  readonly error?: string;
}

export type AppLinkLeaseTermDownFrame = AppLinkLeaseTermFrame | AppLinkLeaseTermOutputFrame | AppLinkLeaseTermExitFrame;
export type AppLinkLeaseTermUpItem =
  AppLinkLeaseTermOpen | AppLinkLeaseTermInput | AppLinkLeaseTermResize | AppLinkLeaseTermClose;

const TERM_REASONS = new Set<string>(APP_LINK_TERM_END_REASONS);

const sizeOk = (cols: unknown, rows: unknown): boolean =>
  typeof cols === 'number' &&
  Number.isSafeInteger(cols) &&
  cols >= 1 &&
  cols <= APP_LINK_TERM_MAX_COLS &&
  typeof rows === 'number' &&
  Number.isSafeInteger(rows) &&
  rows >= 1 &&
  rows <= APP_LINK_TERM_MAX_ROWS;

/** A terminal data payload: base64, at most APP_LINK_TERM_CHUNK_BYTES decoded, next in its sequence. */
function termDataCheck(data: unknown, seq: unknown, lastSeq: number): AppLinkFrameCheck {
  if (typeof data !== 'string' || data.length % 4 !== 0 || !BASE64.test(data))
    return { ok: false, code: 'malformed', message: 'the data is not base64' };
  if (base64DecodedBytes(data) > APP_LINK_TERM_CHUNK_BYTES)
    return { ok: false, code: 'too-large', message: 'a terminal frame carries at most 16 KiB' };
  if (typeof seq !== 'number' || !Number.isSafeInteger(seq) || seq !== lastSeq + 1)
    return { ok: false, code: 'out-of-order', message: `expected seq ${String(lastSeq + 1)}` };
  return { ok: true };
}

/**
 * Checks a terminal frame from the hub (`lease.term`, `lease.term.output`, `lease.term.exit`); `lastSeq` is the last
 * output seq accepted for that terminal (0 for none).
 */
export function checkLeaseTermDownFrame(frame: unknown, lastSeq: number): AppLinkFrameCheck {
  if (typeof frame !== 'object' || frame === null) return { ok: false, code: 'malformed', message: 'not an object' };
  const value = frame as Record<string, unknown>;
  if (typeof value['leaseId'] !== 'string' || !ID.test(value['leaseId']))
    return { ok: false, code: 'malformed', message: 'no lease' };
  if (typeof value['termId'] !== 'string' || !ID.test(value['termId']))
    return { ok: false, code: 'malformed', message: 'no terminal' };
  switch (value['type']) {
    case 'lease.term':
      return value['status'] === 'opened' || (value['status'] === 'refused' && typeof value['reason'] === 'string')
        ? { ok: true }
        : { ok: false, code: 'malformed', message: 'not a lease.term frame' };
    case 'lease.term.output':
      return termDataCheck(value['data'], value['seq'], lastSeq);
    case 'lease.term.exit': {
      const code = value['exitCode'];
      const signal = value['exitSignal'];
      const ok =
        (code === null || (typeof code === 'number' && Number.isSafeInteger(code))) &&
        (signal === null || typeof signal === 'string') &&
        typeof value['reason'] === 'string' &&
        TERM_REASONS.has(value['reason']) &&
        (value['error'] === undefined || typeof value['error'] === 'string');
      return ok ? { ok: true } : { ok: false, code: 'malformed', message: 'not a lease.term.exit frame' };
    }
    default:
      return { ok: false, code: 'malformed', message: 'not a terminal frame' };
  }
}

/** Checks a terminal item from the app (the hub's side); `lastSeq` is the last input seq accepted for it. */
export function checkLeaseTermUpItem(item: unknown, lastSeq: number): AppLinkFrameCheck {
  if (typeof item !== 'object' || item === null) return { ok: false, code: 'malformed', message: 'not an object' };
  const value = item as Record<string, unknown>;
  if (typeof value['leaseId'] !== 'string' || !ID.test(value['leaseId']))
    return { ok: false, code: 'malformed', message: 'no lease' };
  if (typeof value['termId'] !== 'string' || !ID.test(value['termId']))
    return { ok: false, code: 'malformed', message: 'no terminal' };
  switch (value['type']) {
    case 'lease.term.open': {
      const command = value['command'];
      const ok =
        sizeOk(value['cols'], value['rows']) &&
        (command === undefined || (typeof command === 'string' && command.length <= APP_LINK_MAX_SSH_COMMAND));
      return ok ? { ok: true } : { ok: false, code: 'malformed', message: 'not a lease.term.open item' };
    }
    case 'lease.term.input':
      return termDataCheck(value['data'], value['seq'], lastSeq);
    case 'lease.term.resize':
      return sizeOk(value['cols'], value['rows'])
        ? { ok: true }
        : { ok: false, code: 'malformed', message: 'not a lease.term.resize item' };
    case 'lease.term.close':
      return { ok: true };
    default:
      return { ok: false, code: 'malformed', message: 'not a terminal item' };
  }
}
