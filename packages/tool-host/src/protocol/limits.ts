/**
 * Size and time limits. A host announces its own in `hello.limits` (it may lower these, never raise them past
 * what its platform can hold); callers stay within them. Bytes unless the name says otherwise.
 */
export interface HostLimits {
  /** One wire frame (a call with its input, a result with its output). */
  readonly maxFrameBytes: number;
  /** What `fs.read` returns at most; longer ranges are cut at a line boundary (`truncated`). */
  readonly maxReadBytes: number;
  /** `fs.write` content and `fs.edit` results. */
  readonly maxWriteBytes: number;
  /** stdout + stderr of one command kept and streamed; past it the command is stopped (`output_limit`). */
  readonly maxOutputBytes: number;
  /** Files larger than this are skipped by `fs.grep`. */
  readonly maxGrepFileBytes: number;
  readonly maxGrepResults: number;
  readonly maxGlobResults: number;
  readonly maxListEntries: number;
  readonly defaultCommandTimeoutMs: number;
  readonly maxCommandTimeoutMs: number;
  readonly defaultTestTimeoutMs: number;
  /** Every other tool. */
  readonly defaultToolTimeoutMs: number;
  /** Open terminals at once. */
  readonly maxPtys: number;
}

const KIB = 1024;
const MIB = 1024 * KIB;

export const DEFAULT_LIMITS: HostLimits = {
  maxFrameBytes: 16 * MIB,
  maxReadBytes: 1 * MIB,
  maxWriteBytes: 5 * MIB,
  maxOutputBytes: 1 * MIB,
  maxGrepFileBytes: 2 * MIB,
  maxGrepResults: 500,
  maxGlobResults: 2_000,
  maxListEntries: 5_000,
  defaultCommandTimeoutMs: 120_000,
  maxCommandTimeoutMs: 600_000,
  defaultTestTimeoutMs: 600_000,
  defaultToolTimeoutMs: 30_000,
  maxPtys: 8,
};

/**
 * Protocol 1.2: the limits of a worker's one outbound connection, where many sessions share a socket
 * (docs/w0/A0.4-worker-transport.md § Recommendation, measured there). Constants, not a host's announcement: both
 * ends of a worker connection hold them.
 */
export const WORKER_LIMITS = {
  /**
   * No frame over this many bytes while another session on the connection is active: at about 100 MB/s a 64 KiB frame
   * blocks the socket for under a millisecond, where a 1 MiB frame cost about 16 ms of head-of-line delay.
   */
  maxSharedFrameBytes: 64 * KIB,
  /** Bigger moves go as resumable HTTP parts of this size, with only their id on the socket. */
  bulkPartBytes: 8 * MIB,
  /** The server pings this often (protocol-level ping/pong) … */
  pingIntervalMs: 15_000,
  /** … and the worker closes and redials after this many missed pongs in a row (about 30 s). */
  pingMissedLimit: 2,
  /** Reconnect backoff: start here, double, cap, plus jitter; forever. */
  reconnectInitialMs: 200,
  reconnectMaxMs: 5_000,
} as const;
