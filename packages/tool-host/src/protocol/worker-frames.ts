/**
 * Protocol 1.3: the worker control frames W3 adds (types and their checks; the handlers are the machine lanes'):
 *
 *  - `screen.capture` (hub → worker) and `screen.capture.result` (worker → hub): a screenshot of the worker's own
 *    screen for an agent to look at (A3.23, DESIGN.md § Long-horizon › Previews: "for game tests, the agent watches a
 *    worker's screen"). The image's bytes follow the result as binary frames under the same `s` and `id`
 *    (`WorkerBinaryHeader`), never inline;
 *  - `lane.clone` (hub → worker), `lane.push` (hub → worker) and `lane.result` (worker → hub): lanes on workers
 *    (A3.13, § Worktrees › Where the repository lives: "a clone fetched from the server over the tunnel, which pushes
 *    its branch back"). Like 1.2's `transfer`, git moves as a bundle over the hub's HTTPS (`path` + a one-transfer
 *    `token`), never over this socket; a lane is a folder of its own beside the session's root;
 *  - `port.open` (hub → worker), `port.data` and `port.end` (both ways): a port forward into the session's SANDBOX
 *    (A2c.4, § Hosting › 3. Multiplayer: the game server runs in "a … sandbox (on the hub or a worker) with one
 *    published port, proxied through the hub"). The hub names the forward (`id`) and the port, nothing else; the
 *    worker reaches the port on the sandbox's own loopback through its runner's bridge, so the sandbox keeps network
 *    `none`. Bytes go as base64 `port.data` of at most PORT_DATA_MAX bytes each; one `port.end` from either side ends
 *    the forward (from the worker: the port closed, or `error` says why it could not open). A worker without a
 *    runner announces none of the three, and a session that is not placed in a sandbox gets `port.end` with an error.
 *
 *  - `tty.open` (hub → worker), `tty.input` and `tty.resize` (hub → worker), `tty.output` (worker → hub) and
 *    `tty.exit` (both ways): a terminal in the session's place (A3.6: in its SANDBOX through the runner's TTY exec, in
 *    a Direct session on the machine inside the lease's scope). Named `tty.*` because the v1 tool host's own
 *    `pty.output` / `pty.exit` events travel inside the same envelope. Output carries the OFFSET of its first character
 *    (UTF-16 code units since the terminal opened, as ../wire/terminal.ts numbers it); the worker keeps a bounded log
 *    per terminal and the terminal outlives a dropped connection, so after a reconnect the hub sends `tty.open` again
 *    with `from` (where its output ends) and the worker replays from there: nothing is lost or shown twice. A
 *    `tty.output` with `reset` says the log no longer reaches back to `from` (what came before `offset` is gone). From
 *    the hub, `tty.exit` closes the terminal; from the worker it says the shell ended (`exitCode`) or why the terminal
 *    could not open or was gone (`error`). A worker announces all five or none.
 *
 * Every one of them is negotiated (./negotiate.ts): a hub sends one only to a peer that speaks 1.3 AND announces it,
 * so a 1.2 worker never sees one.
 */
import type { WorkerSessionId } from './worker.ts';
import type { TransferRoad } from './worker-xfer.ts';

// ── screenshots (A3.23) ─────────────────────────────────────────────────────────────────────────────────

export const SCREEN_FORMATS = ['png', 'jpeg'] as const;
export type ScreenFormat = (typeof SCREEN_FORMATS)[number];

export interface ScreenCaptureMessage {
  readonly type: 'screen.capture';
  readonly s: WorkerSessionId;
  readonly id: string;
  /** Which display (0 = the primary); absent = the primary. */
  readonly display?: number;
  /** The longest edge of the image sent, in pixels (the worker scales down, never up); absent = the screen's own. */
  readonly maxEdge?: number;
  /** Absent = `png`. */
  readonly format?: ScreenFormat;
}

/**
 * Why a worker took no screenshot: no display (a headless server), the screen is locked, its person or its settings
 * refuse screen capture, or this worker cannot capture at all.
 */
export const SCREEN_REFUSALS = ['no_display', 'locked', 'denied', 'unsupported'] as const;
export type ScreenRefusal = (typeof SCREEN_REFUSALS)[number];

export type ScreenCaptureResult =
  | {
      readonly ok: true;
      readonly mediaType: 'image/png' | 'image/jpeg';
      readonly width: number;
      readonly height: number;
      /** The image's size: the binary frames that follow carry exactly this many bytes. */
      readonly bytes: number;
      readonly sha256: string;
      readonly capturedAt: number;
    }
  | { readonly ok: false; readonly reason: ScreenRefusal; readonly error: string };

export type ScreenCaptureResultMessage = {
  readonly type: 'screen.capture.result';
  readonly s: WorkerSessionId;
  readonly id: string;
} & ScreenCaptureResult;

// ── lanes on workers (A3.13) ────────────────────────────────────────────────────────────────────────────

interface LaneFrameBase {
  readonly s: WorkerSessionId;
  readonly id: string;
  /** The lane (its branch and working tree, § Worktrees) this folder holds. */
  readonly laneId: string;
  /** The hub's transfer endpoint (a PATH on the hub the worker paired with) and its one-transfer bearer. */
  readonly path: string;
  readonly token: string;
  readonly branch: string;
  /** 1.3 transfer in frames (./worker-xfer.ts): `frames` on a relayed lease (`path` and `token` are then empty). */
  readonly road?: TransferRoad;
}

/**
 * Make the lane's folder (`folder`, a name relative to the session's lanes directory, never a path) a clone of the
 * bundle on `branch` at `head`; `base` is the commit the lane started from, kept for the push.
 */
export interface LaneCloneMessage extends LaneFrameBase {
  readonly type: 'lane.clone';
  readonly folder: string;
  readonly base: string;
  readonly head: string;
  readonly size: number;
  readonly sha256: string;
}

/** Bundle `base..branch` from the lane's folder (at most `maxBytes`) and upload it; the hub's git service decides. */
export interface LanePushMessage extends LaneFrameBase {
  readonly type: 'lane.push';
  readonly base: string;
  readonly maxBytes: number;
}

export type LaneResult =
  | {
      readonly ok: true;
      /** The lane branch's commit in the folder. */
      readonly head: string;
      /** push: the uploaded bundle (size 0 and no hash when nothing was past `base`). */
      readonly size?: number;
      readonly sha256?: string;
    }
  | { readonly ok: false; readonly error: string };

export type LaneResultMessage = {
  readonly type: 'lane.result';
  readonly s: WorkerSessionId;
  readonly id: string;
  readonly laneId: string;
  readonly op: 'clone' | 'push';
} & LaneResult;

// ── port forwards into a worker's sandbox (A2c.4) ──────────────────────────────────────────────────────

/** Bytes one `port.data` carries (before base64): a frame stays under the shared connection's 64 KiB. */
export const PORT_DATA_MAX = 32 * 1024;
/** Forwards one session may hold open at once (the runner's own per-sandbox cap is 64). */
export const PORT_FORWARDS_MAX = 64;
/** The ports a forward may name: never a privileged one (the bridge is the sandbox user's own client). */
export const PORT_MIN = 1024;
export const PORT_MAX = 65535;

/** Open a forward `id` (the hub's name for it, unique on the connection) to `port` inside the session's sandbox. */
export interface PortOpenMessage {
  readonly type: 'port.open';
  readonly s: WorkerSessionId;
  readonly id: string;
  readonly port: number;
}

/** Bytes for the forward, in order: hub → worker goes to the port, worker → hub is what the port answered. */
export interface PortDataMessage {
  readonly type: 'port.data';
  readonly s: WorkerSessionId;
  readonly id: string;
  /** base64, at most PORT_DATA_MAX bytes decoded. */
  readonly data: string;
}

/** The forward ends (either side). From the worker, `error` says why it could not open or broke; absent: closed. */
export interface PortEndMessage {
  readonly type: 'port.end';
  readonly s: WorkerSessionId;
  readonly id: string;
  readonly error?: string;
}

// ── terminals in a worker session (A3.6) ────────────────────────────────────────────────────────────────

/** Characters one `tty.output` or `tty.input` carries: escaped as JSON a frame stays under the shared 64 KiB. */
export const TTY_DATA_MAX = 8 * 1024;
/** Terminals one session may hold open at once. */
export const TTY_TERMINALS_MAX = 16;
/** The largest terminal size a `tty.open` / `tty.resize` names. */
export const TTY_SIZE_MAX = 1000;
/** The largest offset a frame names (2^53 - 1: the number stays exact in JSON). */
export const TTY_OFFSET_MAX = Number.MAX_SAFE_INTEGER;

/**
 * Open terminal `id` (the hub's name for it, unique on the connection) in the session's place, `cols` × `rows`, in
 * `cwd` (relative to the session's root; absent: the root). With `from` it is a RESUME of a terminal the worker already
 * runs: replay its output from that offset (and nothing is started; an id the worker does not know answers `tty.exit`
 * with an error).
 */
export interface TtyOpenMessage {
  readonly type: 'tty.open';
  readonly s: WorkerSessionId;
  readonly id: string;
  readonly cols: number;
  readonly rows: number;
  readonly cwd?: string;
  readonly from?: number;
}

/** Keystrokes for the terminal, in order (at most TTY_DATA_MAX characters). */
export interface TtyInputMessage {
  readonly type: 'tty.input';
  readonly s: WorkerSessionId;
  readonly id: string;
  readonly data: string;
}

export interface TtyResizeMessage {
  readonly type: 'tty.resize';
  readonly s: WorkerSessionId;
  readonly id: string;
  readonly cols: number;
  readonly rows: number;
}

/** What the terminal printed: `data` starts at `offset`; the next output starts at `offset + data.length`. */
export interface TtyOutputMessage {
  readonly type: 'tty.output';
  readonly s: WorkerSessionId;
  readonly id: string;
  readonly offset: number;
  readonly data: string;
  /** What came before `offset` is gone from the worker's log (a resume from further back than it keeps). */
  readonly reset?: true;
}

/**
 * The terminal ends. From the hub: close it (the shell is hung up). From the worker: the shell ended (`exitCode`, null
 * when it reported none; `offset` is where its output ended) or the terminal could not open or is gone (`error`).
 */
export interface TtyExitMessage {
  readonly type: 'tty.exit';
  readonly s: WorkerSessionId;
  readonly id: string;
  readonly exitCode?: number | null;
  readonly offset?: number;
  readonly error?: string;
}

// ── the 1.3 frames together ─────────────────────────────────────────────────────────────────────────────

export type WorkerFrame13 =
  | ScreenCaptureMessage
  | ScreenCaptureResultMessage
  | LaneCloneMessage
  | LanePushMessage
  | LaneResultMessage
  | PortOpenMessage
  | PortDataMessage
  | PortEndMessage
  | TtyOpenMessage
  | TtyInputMessage
  | TtyResizeMessage
  | TtyOutputMessage
  | TtyExitMessage;
export type WorkerFrame13Type = WorkerFrame13['type'];

/** The 1.3 control frames, each with who sends it (`both`: either side, a forward's bytes and its end). */
export const WORKER_FRAMES_1_3 = {
  'screen.capture': 'hub',
  'screen.capture.result': 'worker',
  'lane.clone': 'hub',
  'lane.push': 'hub',
  'lane.result': 'worker',
  'port.open': 'hub',
  'port.data': 'both',
  'port.end': 'both',
  'tty.open': 'hub',
  'tty.input': 'hub',
  'tty.resize': 'hub',
  'tty.output': 'worker',
  'tty.exit': 'both',
} as const satisfies Readonly<Record<WorkerFrame13Type, 'hub' | 'worker' | 'both'>>;

/** The port-forward frames (A2c.4): a worker announces all three or none. */
export const PORT_FRAMES = ['port.open', 'port.data', 'port.end'] as const satisfies readonly WorkerFrame13Type[];

/** The terminal frames (A3.6): a worker announces all five or none. */
export const TTY_FRAMES = [
  'tty.open',
  'tty.input',
  'tty.resize',
  'tty.output',
  'tty.exit',
] as const satisfies readonly WorkerFrame13Type[];

export function isWorkerFrame13Type(type: unknown): type is WorkerFrame13Type {
  return typeof type === 'string' && Object.hasOwn(WORKER_FRAMES_1_3, type);
}
