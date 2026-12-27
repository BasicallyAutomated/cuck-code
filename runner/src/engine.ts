/**
 * A minimal Docker Engine API client over the engine's Unix socket (Docker, or Podman's Docker-compatible service).
 * The runner is the ONLY process that holds the socket (A0.2: socket access in any form is root on the machine, and
 * a socket proxy filters paths, not request bodies). Nothing here takes a caller's option: the runner composes every
 * request from its template and its own checks (./runner.ts). Unversioned paths: Docker answers at its current API
 * version (29.x refuses below 1.44) and Podman's compatibility service accepts the same paths.
 */
import { request } from 'node:http';
import type { Duplex } from 'node:stream';
import { StringDecoder } from 'node:string_decoder';
import { rawSession, type RawExecSpec, type RawSession } from './preview/raw-session.ts';

export class EngineError extends Error {
  override readonly name = 'EngineError';
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export interface EngineInfo {
  readonly ServerVersion?: string;
  readonly SecurityOptions?: readonly string[];
  readonly Runtimes?: Readonly<Record<string, unknown>>;
  readonly DefaultRuntime?: string;
  readonly CPUCfsQuota?: boolean;
  readonly CpuCfsQuota?: boolean;
  readonly MemTotal?: number;
  readonly NCPU?: number;
  readonly CgroupVersion?: string;
}

export interface EngineVersion {
  readonly Components?: readonly { readonly Name?: string; readonly Version?: string }[];
  readonly Version?: string;
}

export interface ContainerInspect {
  readonly Id: string;
  readonly Name: string;
  readonly State: {
    readonly Status: string;
    readonly Running: boolean;
    readonly OOMKilled: boolean;
    readonly ExitCode: number;
    readonly Pid: number;
    readonly FinishedAt?: string;
  };
  readonly Config: {
    readonly Labels: Readonly<Record<string, string>> | null;
    readonly Image: string;
    readonly User?: string;
  };
  readonly HostConfig: {
    readonly Binds: readonly string[] | null;
    readonly Privileged: boolean;
    readonly CapAdd: readonly string[] | null;
    readonly CapDrop: readonly string[] | null;
    readonly SecurityOpt: readonly string[] | null;
    readonly ReadonlyRootfs: boolean;
    readonly NetworkMode: string;
    readonly PidMode?: string;
    readonly Memory: number;
    readonly MemorySwap: number;
    readonly NanoCpus: number;
    readonly PidsLimit: number | null;
    readonly Devices?: readonly unknown[] | null;
  };
  readonly Mounts: readonly {
    readonly Type: string;
    readonly Source: string;
    readonly Destination: string;
    readonly RW: boolean;
    readonly Mode?: string;
  }[];
}

export interface ContainerSummary {
  readonly Id: string;
  readonly Names: readonly string[];
  readonly State: string;
  readonly Labels: Readonly<Record<string, string>>;
}

export interface ExecResult {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
  /** Output past the cap was dropped. */
  readonly truncated: boolean;
}

/** An interactive exec on a terminal (Tty: one raw stream each way). */
export interface TtySession {
  readonly execId: string;
  write(data: string): void;
  onData(listener: (chunk: string) => void): void;
  /** The stream ended (the process exited, the container stopped, or `end()`). */
  onEnd(listener: () => void): void;
  /** Closes the stream (stdin and the attach). */
  end(): void;
}

export interface TtySpec {
  readonly argv: readonly string[];
  readonly cwd: string;
  readonly user: string;
  readonly env: readonly string[];
  readonly cols: number;
  readonly rows: number;
}

export interface EngineClient {
  info(): Promise<EngineInfo>;
  version(): Promise<EngineVersion>;
  /** Null when no such container exists. */
  inspect(id: string): Promise<ContainerInspect | null>;
  list(labelFilter: string): Promise<readonly ContainerSummary[]>;
  create(name: string, body: unknown): Promise<string>;
  start(id: string): Promise<void>;
  stop(id: string, timeoutSeconds: number): Promise<void>;
  kill(id: string): Promise<void>;
  /** The cgroup freezer: every process in the container stops until `unpause`. */
  pause(id: string): Promise<void>;
  unpause(id: string): Promise<void>;
  remove(id: string): Promise<void>;
  exec(
    id: string,
    spec: {
      readonly argv: readonly string[];
      readonly cwd: string;
      readonly user: string;
      /** `NAME=value` pairs added to the exec's environment (never part of `Cmd`, so never in the engine's events). */
      readonly env?: readonly string[];
    },
    options: { readonly signal: AbortSignal; readonly maxOutputBytes: number },
  ): Promise<ExecResult>;
  /** Starts `spec.argv` on a terminal inside the container and attaches to it. */
  openTty(id: string, spec: TtySpec): Promise<TtySession>;
  resizeTty(execId: string, cols: number, rows: number): Promise<void>;
  /** Starts `spec.argv` without a terminal, stdin attached: raw bytes each way (preview port forwards). */
  openRaw(id: string, spec: RawExecSpec): Promise<RawSession>;
  /** The exec's state (null exit code while it runs). */
  execState(execId: string): Promise<{ readonly running: boolean; readonly exitCode: number | null }>;
}

interface Answer {
  readonly status: number;
  readonly body: Buffer;
}

export function socketEngine(socketPath: string): EngineClient {
  const call = (
    method: string,
    path: string,
    body?: unknown,
    signal?: AbortSignal,
    maxBodyBytes = 64 * 1024 * 1024,
  ): Promise<Answer> =>
    new Promise((resolve, reject) => {
      const payload = body === undefined ? undefined : Buffer.from(JSON.stringify(body));
      const req = request(
        {
          socketPath,
          method,
          path,
          headers:
            payload === undefined ? {} : { 'content-type': 'application/json', 'content-length': payload.length },
          ...(signal === undefined ? {} : { signal }),
        },
        (res) => {
          const chunks: Buffer[] = [];
          let kept = 0;
          // Past the cap the bytes are read and dropped: a chatty exec never grows the runner's memory.
          res.on('data', (chunk: Buffer) => {
            if (kept >= maxBodyBytes) return;
            chunks.push(chunk);
            kept += chunk.length;
          });
          res.on('end', () => {
            resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks) });
          });
          res.on('error', reject);
        },
      );
      req.on('error', reject);
      req.end(payload);
    });

  const json = async <T>(method: string, path: string, body?: unknown): Promise<T> => {
    const answer = await call(method, path, body);
    if (answer.status >= 400) throw new EngineError(answer.status, engineMessage(answer));
    return (answer.body.length === 0 ? null : JSON.parse(answer.body.toString('utf8'))) as T;
  };
  const ok = async (method: string, path: string, accept: readonly number[] = []): Promise<void> => {
    const answer = await call(method, path);
    if (answer.status >= 400 && !accept.includes(answer.status))
      throw new EngineError(answer.status, engineMessage(answer));
  };
  const id = (value: string) => encodeURIComponent(value);

  return {
    info: () => json<EngineInfo>('GET', '/info'),
    version: () => json<EngineVersion>('GET', '/version'),
    async inspect(container) {
      const answer = await call('GET', `/containers/${id(container)}/json`);
      if (answer.status === 404) return null;
      if (answer.status >= 400) throw new EngineError(answer.status, engineMessage(answer));
      return JSON.parse(answer.body.toString('utf8')) as ContainerInspect;
    },
    list: (labelFilter) =>
      json<readonly ContainerSummary[]>(
        'GET',
        `/containers/json?all=true&filters=${encodeURIComponent(JSON.stringify({ label: [labelFilter] }))}`,
      ),
    async create(name, body) {
      const created = await json<{ readonly Id: string }>(
        'POST',
        `/containers/create?name=${encodeURIComponent(name)}`,
        body,
      );
      return created.Id;
    },
    // 304: already started / already stopped.
    start: (container) => ok('POST', `/containers/${id(container)}/start`, [304]),
    stop: (container, timeoutSeconds) =>
      ok('POST', `/containers/${id(container)}/stop?t=${String(timeoutSeconds)}`, [304]),
    // 409: not running.
    kill: (container) => ok('POST', `/containers/${id(container)}/kill`, [409]),
    pause: (container) => ok('POST', `/containers/${id(container)}/pause`, []),
    unpause: (container) => ok('POST', `/containers/${id(container)}/unpause`, []),
    remove: (container) => ok('DELETE', `/containers/${id(container)}?force=true&v=true`, [404]),
    async exec(container, spec, options) {
      const created = await json<{ readonly Id: string }>('POST', `/containers/${id(container)}/exec`, {
        AttachStdin: false,
        AttachStdout: true,
        AttachStderr: true,
        Tty: false,
        Cmd: spec.argv,
        ...(spec.env === undefined || spec.env.length === 0 ? {} : { Env: spec.env }),
        WorkingDir: spec.cwd,
        User: spec.user,
        Privileged: false,
      });
      // Both streams, their frame headers and a margin: demux() decides what is kept.
      const cap = options.maxOutputBytes * 2 + 64 * 1024;
      const answer = await call(
        'POST',
        `/exec/${id(created.Id)}/start`,
        { Detach: false, Tty: false },
        options.signal,
        cap,
      );
      if (answer.status >= 400) throw new EngineError(answer.status, engineMessage(answer));
      const streams = demux(answer.body, options.maxOutputBytes);
      const inspected = await json<{ readonly ExitCode: number | null }>('GET', `/exec/${id(created.Id)}/json`);
      return {
        exitCode: inspected.ExitCode ?? -1,
        ...streams,
        truncated: streams.truncated || answer.body.length >= cap,
      };
    },
    async openTty(container, spec) {
      const created = await json<{ readonly Id: string }>('POST', `/containers/${id(container)}/exec`, {
        AttachStdin: true,
        AttachStdout: true,
        AttachStderr: true,
        Tty: true,
        ConsoleSize: [spec.rows, spec.cols],
        Env: [...spec.env],
        Cmd: spec.argv,
        WorkingDir: spec.cwd,
        User: spec.user,
        Privileged: false,
      });
      const socket = await upgrade(socketPath, `/exec/${id(created.Id)}/start`, { Detach: false, Tty: true });
      return ttySession(created.Id, socket.stream, socket.head);
    },
    async openRaw(container, spec) {
      const created = await json<{ readonly Id: string }>('POST', `/containers/${id(container)}/exec`, {
        AttachStdin: true,
        AttachStdout: true,
        AttachStderr: true,
        Tty: false,
        Env: [...spec.env],
        Cmd: spec.argv,
        WorkingDir: spec.cwd,
        User: spec.user,
        Privileged: false,
      });
      const socket = await upgrade(socketPath, `/exec/${id(created.Id)}/start`, { Detach: false, Tty: false });
      return rawSession(created.Id, socket.stream, socket.head);
    },
    resizeTty: (execId, cols, rows) =>
      ok('POST', `/exec/${id(execId)}/resize?h=${String(rows)}&w=${String(cols)}`, [404, 409]),
    async execState(execId) {
      const state = await json<{ readonly Running: boolean; readonly ExitCode: number | null }>(
        'GET',
        `/exec/${id(execId)}/json`,
      );
      return { running: state.Running, exitCode: state.Running ? null : state.ExitCode };
    },
  };
}

/** POSTs `body` asking for a protocol upgrade (Docker's attach hijack) and hands back the raw stream. */
function upgrade(
  socketPath: string,
  path: string,
  body: unknown,
): Promise<{ readonly stream: Duplex; readonly head: Buffer }> {
  return new Promise((resolve, reject) => {
    const payload = Buffer.from(JSON.stringify(body));
    const req = request({
      socketPath,
      method: 'POST',
      path,
      headers: {
        'content-type': 'application/json',
        'content-length': payload.length,
        connection: 'Upgrade',
        upgrade: 'tcp',
      },
    });
    req.on('upgrade', (_res, stream: Duplex, head: Buffer) => {
      resolve({ stream, head });
    });
    req.on('response', (res) => {
      // No upgrade: an error answer (a stopped container, an unknown exec).
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => {
        reject(
          new EngineError(
            res.statusCode ?? 0,
            engineMessage({ status: res.statusCode ?? 0, body: Buffer.concat(chunks) }),
          ),
        );
      });
    });
    req.on('error', reject);
    req.end(payload);
  });
}

function ttySession(execId: string, stream: Duplex, head: Buffer): TtySession {
  const decoder = new StringDecoder('utf8');
  const data = new Set<(chunk: string) => void>();
  const ends = new Set<() => void>();
  const pending: string[] = head.length > 0 ? [decoder.write(head)] : [];
  let ended = false;
  const finish = () => {
    if (ended) return;
    ended = true;
    const rest = decoder.end();
    if (rest !== '') for (const listener of data) listener(rest);
    for (const listener of ends) listener();
  };
  stream.on('data', (chunk: Buffer) => {
    const text = decoder.write(chunk);
    if (text === '') return;
    if (data.size === 0) pending.push(text);
    else for (const listener of data) listener(text);
  });
  stream.on('end', finish);
  stream.on('close', finish);
  stream.on('error', finish);
  return {
    execId,
    write(text) {
      if (!ended) stream.write(text);
    },
    onData(listener) {
      data.add(listener);
      for (const text of pending.splice(0)) if (text !== '') listener(text);
    },
    onEnd(listener) {
      if (ended) listener();
      else ends.add(listener);
    },
    end() {
      stream.end();
      stream.destroy();
    },
  };
}

function engineMessage(answer: Answer): string {
  try {
    const parsed = JSON.parse(answer.body.toString('utf8')) as { readonly message?: unknown };
    if (typeof parsed.message === 'string') return parsed.message;
  } catch {
    // Not JSON: fall through to the status.
  }
  return `engine answered ${String(answer.status)}`;
}

/** Splits Docker's multiplexed stream (8-byte headers: stream, 0, 0, 0, size BE u32) into stdout and stderr. */
export function demux(
  raw: Buffer,
  maxBytes: number,
): { readonly stdout: string; readonly stderr: string; readonly truncated: boolean } {
  const out: Buffer[] = [];
  const err: Buffer[] = [];
  let outBytes = 0;
  let errBytes = 0;
  let truncated = false;
  let offset = 0;
  while (offset + 8 <= raw.length) {
    const stream = raw[offset];
    const size = raw.readUInt32BE(offset + 4);
    const chunk = raw.subarray(offset + 8, Math.min(raw.length, offset + 8 + size));
    offset += 8 + size;
    const isErr = stream === 2;
    const room = maxBytes - (isErr ? errBytes : outBytes);
    if (room <= 0) {
      truncated = true;
      continue;
    }
    const kept = chunk.subarray(0, room);
    if (kept.length < chunk.length) truncated = true;
    if (isErr) {
      err.push(kept);
      errBytes += kept.length;
    } else {
      out.push(kept);
      outBytes += kept.length;
    }
  }
  return { stdout: Buffer.concat(out).toString('utf8'), stderr: Buffer.concat(err).toString('utf8'), truncated };
}
