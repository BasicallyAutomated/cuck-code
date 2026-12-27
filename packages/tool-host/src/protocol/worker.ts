/**
 * Protocol 1.2 (1.3 adds frames: ./worker-frames.ts): the worker wire. A worker (a machine someone paired) holds ONE
 * outbound `wss://` connection to the hub and runs any number of sessions over it (docs/w0/A0.4-worker-transport.md
 * § Recommendation). Each v1 message travels unchanged inside an envelope that names its session, so the existing
 * hosts, the wire and the conformance suite are reused as they are:
 *
 *   { "s": "<sessionId>", "type": "call", "id": "c1", "tool": "fs.read", "input": { … } }
 *
 * Besides the enveloped v1 messages, six control messages:
 *  - `session.open` (hub → worker): start a session (a project root, its permission mode, the lease's limits);
 *  - `session.close` (either side): end one; the worker disposes its host;
 *  - `ack` (hub → worker): the hub holds this call's result; the worker drops it from its journal;
 *  - `resume` (worker → hub, first after every (re)connect): the worker's journal, so results the hub never
 *    acknowledged are resent and a call that was running when the worker itself restarted is reported as
 *    `internal: host restarted` (the hub never re-issues it on its own);
 *  - `transfer` (hub → worker) and `transfer.result` (worker → hub): sync and collect (A3.5), git moving between
 *    the hub and a session's folder as a bundle over the hub's HTTPS, never over this socket.
 *
 * Bulk bytes travel as binary frames (`WorkerBinaryHeader`), never over `WORKER_LIMITS.maxSharedFrameBytes` while
 * another session is active; whole files above a few MB go as resumable HTTP parts. The handshake and its device
 * key (pairing, challenge-response) are the machines feature's, not this file's. The handlers are the worker lane's.
 */
import type { ClientMessage, HostMessage } from './messages.ts';
import type { TransferRoad } from './worker-xfer.ts';
import type { PermissionMode } from './permissions.ts';
import type {
  LaneCloneMessage,
  LanePushMessage,
  LaneResultMessage,
  ScreenCaptureMessage,
  ScreenCaptureResultMessage,
} from './worker-frames.ts';

export type WorkerSessionId = string;

/** A v1 message for one session. */
export type Enveloped<M extends ClientMessage | HostMessage> = M & { readonly s: WorkerSessionId };

export interface SessionOpenMessage {
  readonly type: 'session.open';
  readonly s: WorkerSessionId;
  /** The project's root on the worker (a path the worker's own configuration allows). */
  readonly root: string;
  readonly permissionMode: PermissionMode;
  /**
   * Where the session's commands run (A3.6): `direct` as the worker's login user, or `sandbox` in a container the
   * worker's runner makes for the project folder (network none). Absent means `direct`; the hub asks for `sandbox`
   * only on a worker whose report says `sandboxes`, and a worker that cannot place it refuses the session.
   */
  readonly placement?: WorkerPlacement;
  /**
   * The lease's request (A3.9): what the session's jobs may use on the worker. Direct: each command runs inside it (a
   * transient systemd scope or `prlimit` on Linux, a Job Object on Windows). Sandbox: the worker's runner uses its
   * largest profile within it and refuses the session when none fits. Absent: not capped (a Full lease is watched,
   * never capped). A worker refuses a session whose limits are malformed rather than run it uncapped.
   */
  readonly limits?: WorkerJobLimits;
}

export type WorkerPlacement = 'direct' | 'sandbox';

/** A lease's limits on the wire (additive in 1.2). */
export interface WorkerJobLimits {
  readonly memoryBytes: number;
  /** Cores (1.5 = 150% of one core). */
  readonly cores: number;
  /** Processes and threads at once; absent = not capped. */
  readonly pids?: number;
}

/**
 * The limits a `session.open` carries: null when it carries none, `'invalid'` when they are malformed (a positive
 * whole number of bytes, a positive finite number of cores, a positive whole number of processes; nothing else).
 */
export function sessionLimits(open: { readonly limits?: unknown }): WorkerJobLimits | null | 'invalid' {
  const value = open.limits;
  if (value === undefined || value === null) return null;
  if (typeof value !== 'object' || Array.isArray(value)) return 'invalid';
  const record = value as Record<string, unknown>;
  if (Object.keys(record).some((key) => key !== 'memoryBytes' && key !== 'cores' && key !== 'pids')) return 'invalid';
  const { memoryBytes, cores, pids } = record;
  if (typeof memoryBytes !== 'number' || !Number.isSafeInteger(memoryBytes) || memoryBytes <= 0) return 'invalid';
  if (typeof cores !== 'number' || !Number.isFinite(cores) || cores <= 0) return 'invalid';
  if (pids !== undefined && (typeof pids !== 'number' || !Number.isSafeInteger(pids) || pids <= 0)) return 'invalid';
  return { memoryBytes, cores, ...(pids === undefined ? {} : { pids }) };
}

export type SessionCloseReason = 'done' | 'cancelled' | 'revoked' | 'worker_shutdown' | 'error';

export interface SessionCloseMessage {
  readonly type: 'session.close';
  readonly s: WorkerSessionId;
  readonly reason: SessionCloseReason;
}

export interface AckMessage {
  readonly type: 'ack';
  readonly s: WorkerSessionId;
  /** The call id whose result the hub now holds. */
  readonly id: string;
}

/** One journal entry: a call the worker took and has not seen acknowledged. */
export interface ResumeEntry {
  readonly s: WorkerSessionId;
  readonly id: string;
  /** `running`: still in flight on this worker process; `done`: finished, result unacknowledged; `lost`: it was
   * running when the worker process itself restarted (reported as `internal: host restarted`). */
  readonly state: 'running' | 'done' | 'lost';
}

export interface ResumeMessage {
  readonly type: 'resume';
  readonly entries: readonly ResumeEntry[];
}

/**
 * Sync and collect (A3.5): what the hub asks of a session's folder. `path` is the hub's transfer endpoint, a PATH the
 * worker resolves against the hub it paired with (never another host), and `token` its bearer: this transfer only,
 * minutes. The git runs where the session's commands run (direct: the login user; sandbox: the container).
 *  - `clone`: download the bundle (`size` bytes, `sha256`) and make the folder, which holds no repository yet, a
 *    clone of it on `branch` at `head`;
 *  - `collect`: bundle `base..branch` from the folder (at most `maxBytes`) and upload it; the hub's git service then
 *    decides whether the branch moves.
 *
 * `road: 'frames'` (1.3, ./worker-xfer.ts; a lease relayed through AutoHUB): the bytes ride this connection as
 * `xfer.*` frames under the order's `s` and `id` instead, and `path` and `token` are empty.
 */
export type TransferOrder = (
  | {
      readonly kind: 'clone';
      readonly path: string;
      readonly token: string;
      readonly branch: string;
      readonly head: string;
      readonly size: number;
      readonly sha256: string;
    }
  | {
      readonly kind: 'collect';
      readonly path: string;
      readonly token: string;
      readonly branch: string;
      readonly base: string;
      readonly maxBytes: number;
    }
) & { readonly road?: TransferRoad };

export type TransferMessage = {
  readonly type: 'transfer';
  readonly s: WorkerSessionId;
  readonly id: string;
} & TransferOrder;

/** How a transfer went on the worker. */
export type TransferResult =
  | {
      readonly ok: true;
      /** The branch's commit in the folder. */
      readonly head: string;
      /** collect: the uploaded bundle (size 0 and no hash when the branch had nothing past `base`). */
      readonly size?: number;
      readonly sha256?: string;
    }
  | { readonly ok: false; readonly error: string };

export type TransferResultMessage = {
  readonly type: 'transfer.result';
  readonly s: WorkerSessionId;
  readonly id: string;
} & TransferResult;

export type WorkerControlMessage =
  SessionOpenMessage | SessionCloseMessage | AckMessage | ResumeMessage | TransferMessage | TransferResultMessage;

/** Hub → worker frames (1.2; 1.3 adds `HubToWorkerFrame13`, sent only after negotiation: ./negotiate.ts). */
export type HubToWorkerFrame =
  Enveloped<ClientMessage> | SessionOpenMessage | SessionCloseMessage | AckMessage | TransferMessage;
/** Worker → hub frames (1.2; 1.3 adds `WorkerToHubFrame13`). */
export type WorkerToHubFrame = Enveloped<HostMessage> | SessionCloseMessage | ResumeMessage | TransferResultMessage;

/** Protocol 1.3's hub → worker frames (./worker-frames.ts). */
export type HubToWorkerFrame13 = ScreenCaptureMessage | LaneCloneMessage | LanePushMessage;
/** Protocol 1.3's worker → hub frames. */
export type WorkerToHubFrame13 = ScreenCaptureResultMessage | LaneResultMessage;

export const WORKER_CONTROL_TYPES = [
  'session.open',
  'session.close',
  'ack',
  'resume',
  'transfer',
  'transfer.result',
] as const satisfies readonly WorkerControlMessage['type'][];

/**
 * The JSON header of a binary frame: `4-byte big-endian header length + UTF-8 JSON header + bytes`. It names the
 * session and the call whose content the bytes are, and where they go in it.
 */
export interface WorkerBinaryHeader {
  readonly s: WorkerSessionId;
  readonly id: string;
  /** Byte offset of this chunk in the call's content. */
  readonly offset: number;
  /** True on the last chunk. */
  readonly final: boolean;
}

export function isWorkerControlType(type: unknown): type is WorkerControlMessage['type'] {
  return typeof type === 'string' && (WORKER_CONTROL_TYPES as readonly string[]).includes(type);
}

/** Puts a v1 message in a session's envelope. */
export function envelope<M extends ClientMessage | HostMessage>(s: WorkerSessionId, message: M): Enveloped<M> {
  return { ...message, s };
}

/** Takes a v1 message out of its envelope: the session and the message as a v1 host or client reads it. */
export function unwrap<M extends ClientMessage | HostMessage>(
  frame: Enveloped<M>,
): { readonly s: WorkerSessionId; readonly message: M } {
  const { s, ...message } = frame;
  return { s, message: message as unknown as M };
}
