/**
 * Protocol 1.3: the checks a peer runs on a 1.3 worker frame before it acts on it (./worker-frames.ts). Like
 * ./validate.ts, hand-written and dependency-free so the Rust host mirrors it, and an unknown field is refused. A bad
 * frame throws `protocol_error` with `details.path`.
 */
import { ToolFailure } from './errors.ts';
import {
  PORT_DATA_MAX,
  PORT_MAX,
  PORT_MIN,
  SCREEN_FORMATS,
  SCREEN_REFUSALS,
  TTY_DATA_MAX,
  TTY_OFFSET_MAX,
  TTY_SIZE_MAX,
  type LaneCloneMessage,
  type LanePushMessage,
  type LaneResultMessage,
  type ScreenCaptureMessage,
  type ScreenCaptureResultMessage,
  type TtyExitMessage,
  type TtyOpenMessage,
  type TtyOutputMessage,
  type WorkerFrame13,
} from './worker-frames.ts';

type Raw = Readonly<Record<string, unknown>>;

function bad(path: string, message: string): never {
  throw new ToolFailure('protocol_error', `${path}: ${message}`, { path });
}

const SHA256 = /^[0-9a-f]{64}$/;
const COMMIT = /^[0-9a-f]{40}([0-9a-f]{24})?$/;
/** base64 of at most PORT_DATA_MAX bytes (the padding included). */
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;
const BASE64_MAX = Math.ceil(PORT_DATA_MAX / 3) * 4;
/** A forward's name: the hub's, unique on the connection. */
const FORWARD_ID = /^[A-Za-z0-9._:-]{1,100}$/;
/** Terminal text: anything (a shell may print any character), bounded by length only. */
const ANY = /^[\s\S]*$/;
/** A terminal's working folder: relative to the session's root, never absolute, never above it (`..`). */
const REL_DIR = /^(?!\/)(?!.*(?:^|\/)\.\.(?:\/|$))[^\\]{1,1000}$/;
/** A folder NAME (never a path): what `lane.clone` may create beside the session's root. */
const FOLDER = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;

class Frame {
  readonly #raw: Raw;
  readonly #seen = new Set<string>(['type']);

  constructor(raw: Raw) {
    this.#raw = raw;
  }

  #get(key: string): unknown {
    this.#seen.add(key);
    return Object.hasOwn(this.#raw, key) ? this.#raw[key] : undefined;
  }

  str(key: string, max = 1_000, pattern?: RegExp): string {
    const value = this.#get(key);
    if (typeof value !== 'string' || value.length === 0 || value.length > max || value.includes('\0')) {
      bad(key, 'expected a string');
    }
    if (pattern !== undefined && !pattern.test(value)) bad(key, 'malformed');
    return value;
  }

  int(key: string, min: number, max: number): number {
    const value = this.#get(key);
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) {
      bad(key, `expected an integer ${String(min)}–${String(max)}`);
    }
    return value;
  }

  optInt(key: string, min: number, max: number): number | undefined {
    return this.#get(key) === undefined ? undefined : this.int(key, min, max);
  }

  oneOf<const T extends string>(key: string, values: readonly T[]): T {
    const value = this.#get(key);
    if (typeof value !== 'string' || !(values as readonly string[]).includes(value)) {
      bad(key, `expected one of ${values.join(', ')}`);
    }
    return value as T;
  }

  bool(key: string): boolean {
    const value = this.#get(key);
    if (typeof value !== 'boolean') bad(key, 'expected a boolean');
    return value;
  }

  /** A string that may be empty (a `port.data` of no bytes). */
  text(key: string, max: number, pattern: RegExp): string {
    const value = this.#get(key);
    if (typeof value !== 'string' || value.length > max || !pattern.test(value)) bad(key, 'malformed');
    return value;
  }

  /** An integer or null (a shell that reported no exit code). */
  intOrNull(key: string, min: number, max: number): number | null {
    if (this.#get(key) === null) return null;
    return this.int(key, min, max);
  }

  /** An empty string, or absent (read as empty). */
  empty(key: string): '' {
    const value = this.#get(key);
    if (value !== undefined && value !== '') bad(key, 'expected nothing');
    return '';
  }

  present(key: string): boolean {
    return this.#get(key) !== undefined;
  }

  done(): void {
    for (const key of Object.keys(this.#raw)) if (!this.#seen.has(key)) bad(key, 'unknown field');
  }
}

const MAX_BUNDLE = Number.MAX_SAFE_INTEGER;

function laneBase(f: Frame): {
  s: string;
  id: string;
  laneId: string;
  path: string;
  token: string;
  branch: string;
  road?: 'frames';
} {
  // 1.3 transfer in frames (./worker-xfer.ts): the bytes ride the connection, so no path and no token.
  const frames = f.present('road') && f.oneOf('road', ['frames', 'https'] as const) === 'frames';
  return {
    s: f.str('s', 200),
    id: f.str('id', 200),
    laneId: f.str('laneId', 200),
    path: frames ? f.empty('path') : f.str('path', 2_000, /^\//),
    token: frames ? f.empty('token') : f.str('token', 2_000),
    branch: f.str('branch', 250),
    ...(frames ? { road: 'frames' as const } : {}),
  };
}

function parse(f: Frame, type: WorkerFrame13['type']): WorkerFrame13 {
  switch (type) {
    case 'screen.capture': {
      const display = f.optInt('display', 0, 63);
      const maxEdge = f.optInt('maxEdge', 16, 16_384);
      const format = f.present('format') ? f.oneOf('format', SCREEN_FORMATS) : undefined;
      const frame: ScreenCaptureMessage = {
        type,
        s: f.str('s', 200),
        id: f.str('id', 200),
        ...(display === undefined ? {} : { display }),
        ...(maxEdge === undefined ? {} : { maxEdge }),
        ...(format === undefined ? {} : { format }),
      };
      return frame;
    }
    case 'screen.capture.result': {
      const head = { type, s: f.str('s', 200), id: f.str('id', 200) } as const;
      const frame: ScreenCaptureResultMessage = f.bool('ok')
        ? {
            ...head,
            ok: true,
            mediaType: f.oneOf('mediaType', ['image/png', 'image/jpeg'] as const),
            width: f.int('width', 1, 65_536),
            height: f.int('height', 1, 65_536),
            bytes: f.int('bytes', 1, 256 * 1024 * 1024),
            sha256: f.str('sha256', 64, SHA256),
            capturedAt: f.int('capturedAt', 0, MAX_BUNDLE),
          }
        : { ...head, ok: false, reason: f.oneOf('reason', SCREEN_REFUSALS), error: f.str('error', 2_000) };
      return frame;
    }
    case 'lane.clone': {
      const frame: LaneCloneMessage = {
        type,
        ...laneBase(f),
        folder: f.str('folder', 100, FOLDER),
        base: f.str('base', 64, COMMIT),
        head: f.str('head', 64, COMMIT),
        size: f.int('size', 1, MAX_BUNDLE),
        sha256: f.str('sha256', 64, SHA256),
      };
      return frame;
    }
    case 'lane.push': {
      const frame: LanePushMessage = {
        type,
        ...laneBase(f),
        base: f.str('base', 64, COMMIT),
        maxBytes: f.int('maxBytes', 1, MAX_BUNDLE),
      };
      return frame;
    }
    case 'port.open':
      return { type, s: f.str('s', 200), id: f.str('id', 100, FORWARD_ID), port: f.int('port', PORT_MIN, PORT_MAX) };
    case 'port.data': {
      const data = f.text('data', BASE64_MAX, BASE64);
      if (data.length % 4 !== 0) bad('data', 'malformed');
      return { type, s: f.str('s', 200), id: f.str('id', 100, FORWARD_ID), data };
    }
    case 'port.end': {
      const head = { type, s: f.str('s', 200), id: f.str('id', 100, FORWARD_ID) } as const;
      return f.present('error') ? { ...head, error: f.str('error', 500) } : head;
    }
    case 'tty.open': {
      const frame: TtyOpenMessage = {
        type,
        s: f.str('s', 200),
        id: f.str('id', 100, FORWARD_ID),
        cols: f.int('cols', 1, TTY_SIZE_MAX),
        rows: f.int('rows', 1, TTY_SIZE_MAX),
      };
      const cwd = f.present('cwd') ? f.str('cwd', 1_000, REL_DIR) : undefined;
      const from = f.optInt('from', 0, TTY_OFFSET_MAX);
      return { ...frame, ...(cwd === undefined ? {} : { cwd }), ...(from === undefined ? {} : { from }) };
    }
    case 'tty.input':
      return { type, s: f.str('s', 200), id: f.str('id', 100, FORWARD_ID), data: f.text('data', TTY_DATA_MAX, ANY) };
    case 'tty.resize':
      return {
        type,
        s: f.str('s', 200),
        id: f.str('id', 100, FORWARD_ID),
        cols: f.int('cols', 1, TTY_SIZE_MAX),
        rows: f.int('rows', 1, TTY_SIZE_MAX),
      };
    case 'tty.output': {
      const frame: TtyOutputMessage = {
        type,
        s: f.str('s', 200),
        id: f.str('id', 100, FORWARD_ID),
        offset: f.int('offset', 0, TTY_OFFSET_MAX),
        data: f.text('data', TTY_DATA_MAX, ANY),
      };
      if (!f.present('reset')) return frame;
      if (!f.bool('reset')) bad('reset', 'expected true when present');
      return { ...frame, reset: true };
    }
    case 'tty.exit': {
      const head: TtyExitMessage = { type, s: f.str('s', 200), id: f.str('id', 100, FORWARD_ID) };
      const exitCode = f.present('exitCode') ? f.intOrNull('exitCode', -(2 ** 31), 2 ** 32) : undefined;
      const offset = f.optInt('offset', 0, TTY_OFFSET_MAX);
      const error = f.present('error') ? f.str('error', 500) : undefined;
      return {
        ...head,
        ...(exitCode === undefined ? {} : { exitCode }),
        ...(offset === undefined ? {} : { offset }),
        ...(error === undefined ? {} : { error }),
      };
    }
    case 'lane.result': {
      const head = {
        type,
        s: f.str('s', 200),
        id: f.str('id', 200),
        laneId: f.str('laneId', 200),
        op: f.oneOf('op', ['clone', 'push'] as const),
      } as const;
      if (!f.bool('ok')) return { ...head, ok: false, error: f.str('error', 2_000) } satisfies LaneResultMessage;
      const size = f.optInt('size', 0, MAX_BUNDLE);
      const sha256 = f.present('sha256') ? f.str('sha256', 64, SHA256) : undefined;
      return {
        ...head,
        ok: true,
        head: f.str('head', 64, COMMIT),
        ...(size === undefined ? {} : { size }),
        ...(sha256 === undefined ? {} : { sha256 }),
      } satisfies LaneResultMessage;
    }
  }
}

/** Checks a parsed 1.3 worker frame (its `type` already one of `WORKER_FRAMES_1_3`); throws `protocol_error`. */
export function parseWorkerFrame13(raw: unknown): WorkerFrame13 {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) bad('frame', 'expected an object');
  const record = raw as Raw;
  const type = record['type'];
  if (
    type !== 'screen.capture' &&
    type !== 'screen.capture.result' &&
    type !== 'lane.clone' &&
    type !== 'lane.push' &&
    type !== 'lane.result' &&
    type !== 'port.open' &&
    type !== 'port.data' &&
    type !== 'port.end' &&
    type !== 'tty.open' &&
    type !== 'tty.input' &&
    type !== 'tty.resize' &&
    type !== 'tty.output' &&
    type !== 'tty.exit'
  ) {
    bad('type', 'not a 1.3 worker frame');
  }
  const fields = new Frame(record);
  const frame = parse(fields, type);
  fields.done();
  return frame;
}
