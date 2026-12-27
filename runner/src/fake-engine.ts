/** An in-memory engine for the runner's unit tests (the real-engine proof is scripts/verify/sandbox.ts). */
import { randomBytes } from 'node:crypto';
import type { ContainerInspect, ContainerSummary, EngineClient, ExecResult, TtySession, TtySpec } from './engine.ts';
import type { RawExecSpec, RawSession } from './preview/raw-session.ts';
import type { CreateBody } from './template.ts';

export interface FakeContainer {
  id: string;
  name: string;
  labels: Record<string, string>;
  state: 'created' | 'running' | 'exited';
  oomKilled: boolean;
  finishedAt: string;
  memory: number;
  body: CreateBody | null;
}

export class FakeEngine implements EngineClient {
  readonly containers = new Map<string, FakeContainer>();
  readonly calls: string[] = [];
  execHandler: (signal: AbortSignal) => Promise<ExecResult> = () =>
    Promise.resolve({ exitCode: 0, stdout: '', stderr: '', truncated: false });

  add(name: string, labels: Record<string, string>, state: FakeContainer['state'] = 'running'): FakeContainer {
    const container: FakeContainer = {
      id: randomBytes(32).toString('hex'),
      name,
      labels,
      state,
      oomKilled: false,
      finishedAt: '',
      memory: 0,
      body: null,
    };
    this.containers.set(container.id, container);
    return container;
  }

  private find(idOrName: string): FakeContainer | undefined {
    return this.containers.get(idOrName) ?? [...this.containers.values()].find((c) => c.name === idOrName);
  }

  info() {
    return Promise.resolve({});
  }
  version() {
    return Promise.resolve({});
  }
  inspect(idOrName: string): Promise<ContainerInspect | null> {
    const c = this.find(idOrName);
    if (c === undefined) return Promise.resolve(null);
    return Promise.resolve({
      Id: c.id,
      Name: `/${c.name}`,
      State: {
        Status: c.state,
        Running: c.state === 'running',
        OOMKilled: c.oomKilled,
        ExitCode: 0,
        Pid: 0,
        FinishedAt: c.finishedAt,
      },
      Config: { Labels: c.labels, Image: 'x' },
      HostConfig: {
        Binds: null,
        Privileged: false,
        CapAdd: null,
        CapDrop: ['ALL'],
        SecurityOpt: null,
        ReadonlyRootfs: true,
        NetworkMode: 'none',
        Memory: c.memory,
        MemorySwap: c.memory,
        NanoCpus: 0,
        PidsLimit: 1,
      },
      Mounts: [],
    });
  }
  list(labelFilter: string): Promise<readonly ContainerSummary[]> {
    const [key, value] = labelFilter.split('=');
    return Promise.resolve(
      [...this.containers.values()]
        .filter((c) => key !== undefined && c.labels[key] === value)
        .map((c) => ({ Id: c.id, Names: [`/${c.name}`], State: c.state, Labels: c.labels })),
    );
  }
  create(name: string, body: unknown): Promise<string> {
    const typed = body as CreateBody;
    const c = this.add(name, { ...typed.Labels }, 'created');
    c.body = typed;
    c.memory = typed.HostConfig.Memory;
    this.calls.push(`create ${name}`);
    return Promise.resolve(c.id);
  }
  start(id: string): Promise<void> {
    this.calls.push(`start ${id}`);
    const c = this.find(id);
    if (c !== undefined) c.state = 'running';
    return Promise.resolve();
  }
  stop(id: string): Promise<void> {
    this.calls.push(`stop ${id}`);
    const c = this.find(id);
    if (c !== undefined) c.state = 'exited';
    return Promise.resolve();
  }
  pause(id: string): Promise<void> {
    this.calls.push(`pause ${id}`);
    return Promise.resolve();
  }
  unpause(id: string): Promise<void> {
    this.calls.push(`unpause ${id}`);
    return Promise.resolve();
  }
  kill(id: string): Promise<void> {
    this.calls.push(`kill ${id}`);
    const c = this.find(id);
    if (c !== undefined) c.state = 'exited';
    return Promise.resolve();
  }
  remove(id: string): Promise<void> {
    this.calls.push(`remove ${id}`);
    this.containers.delete(id);
    return Promise.resolve();
  }
  exec(_id: string, _spec: unknown, options: { readonly signal: AbortSignal }): Promise<ExecResult> {
    return this.execHandler(options.signal);
  }

  /** Terminals the fake opened: an echo shell (`exit` ends it with code 0). */
  readonly ttys = new Map<
    string,
    { readonly spec: TtySpec; cols: number; rows: number; running: boolean; exitCode: number | null; end: () => void }
  >();

  openTty(id: string, spec: TtySpec): Promise<TtySession> {
    const c = this.find(id);
    if (c?.state !== 'running') return Promise.reject(new Error('container is not running'));
    const execId = randomBytes(32).toString('hex');
    const data = new Set<(chunk: string) => void>();
    const ends = new Set<() => void>();
    let ended = false;
    const finish = (exitCode: number | null) => {
      if (ended) return;
      ended = true;
      const entry = this.ttys.get(execId);
      if (entry !== undefined) {
        entry.running = false;
        entry.exitCode = exitCode;
      }
      for (const listener of ends) listener();
    };
    this.ttys.set(execId, {
      spec,
      cols: spec.cols,
      rows: spec.rows,
      running: true,
      exitCode: null,
      end: () => {
        finish(null);
      },
    });
    this.calls.push(`tty ${id}`);
    return Promise.resolve({
      execId,
      write(text) {
        if (ended) return;
        for (const listener of data) listener(text);
        if (text.includes('exit')) finish(0);
      },
      onData(listener) {
        data.add(listener);
      },
      onEnd(listener) {
        if (ended) listener();
        else ends.add(listener);
      },
      end() {
        finish(null);
      },
    });
  }

  /** Raw execs the fake opened (preview forwards): an echo of stdin by default; `exitCode` set when it ends. */
  readonly raws = new Map<string, { readonly spec: RawExecSpec; running: boolean; exitCode: number | null }>();
  /** What a raw exec does with what it is sent (default: echoes it back, ends with 0 when stdin closes). */
  rawHandler: (
    spec: RawExecSpec,
    io: { out(bytes: Buffer): void; err(text: string): void; exit(code: number): void },
  ) => {
    input(bytes: Buffer): void;
    eof(): void;
  } = (_spec, io) => ({
    input: (bytes) => {
      io.out(bytes);
    },
    eof: () => {
      io.exit(0);
    },
  });

  openRaw(id: string, spec: RawExecSpec): Promise<RawSession> {
    const c = this.find(id);
    if (c?.state !== 'running') return Promise.reject(new Error('container is not running'));
    const execId = randomBytes(32).toString('hex');
    const data = new Set<(bytes: Buffer) => void>();
    const errs = new Set<(bytes: Buffer) => void>();
    const ends = new Set<() => void>();
    const pending: Buffer[] = [];
    const entry = { spec, running: true, exitCode: null as number | null };
    this.raws.set(execId, entry);
    this.calls.push(`raw ${id}`);
    let ended = false;
    const finish = (code: number | null) => {
      if (ended) return;
      ended = true;
      entry.running = false;
      entry.exitCode = code;
      for (const listener of ends) listener();
    };
    const program = this.rawHandler(spec, {
      out: (bytes) => {
        if (ended) return;
        if (data.size === 0) pending.push(bytes);
        else for (const listener of data) listener(bytes);
      },
      err: (text) => {
        for (const listener of errs) listener(Buffer.from(text));
      },
      exit: (code) => {
        finish(code);
      },
    });
    return Promise.resolve({
      execId,
      write(bytes) {
        if (!ended) program.input(bytes);
        return true;
      },
      onDrain() {
        // Never full.
      },
      endInput() {
        if (!ended) program.eof();
      },
      onData(listener) {
        data.add(listener);
        for (const bytes of pending.splice(0)) listener(bytes);
      },
      onStderr(listener) {
        errs.add(listener);
      },
      onEnd(listener) {
        if (ended) listener();
        else ends.add(listener);
      },
      end() {
        finish(null);
      },
    });
  }

  resizeTty(execId: string, cols: number, rows: number): Promise<void> {
    const entry = this.ttys.get(execId);
    if (entry !== undefined) {
      entry.cols = cols;
      entry.rows = rows;
    }
    return Promise.resolve();
  }

  execState(execId: string): Promise<{ readonly running: boolean; readonly exitCode: number | null }> {
    const entry = this.ttys.get(execId) ?? this.raws.get(execId);
    return Promise.resolve({ running: entry?.running ?? false, exitCode: entry?.exitCode ?? null });
  }
}
