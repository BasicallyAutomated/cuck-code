/**
 * The conformance suite against the RUST host's worker side (protocol 1.2, A3.1): the `tool-host` binary in worker
 * mode (`--worker-stdio`, src-tauri/tool-host/src/worker/), driven by the TypeScript hub's `WorkerLink` over a pipe
 * that stands in for the WebSocket (`A` attach, `X` dropped, `T` text, `B` base64 binary). Every v1 case passes
 * through the `{ s, ... }` envelope with a neighbour session on the same connection, and the 1.2 worker case cuts and
 * re-attaches the "socket" mid-call. Needs `TOOL_HOST_RUST_BIN`, like ./rust.test.ts.
 */
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile, realpath, rm } from 'node:fs/promises';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { describe, it } from 'vitest';
import { WorkerLink, type WorkerSocket } from '../src/wire/worker.ts';
import { materialize } from './factories.ts';
import { defineConformanceSuite, type HostFactory } from './suite.ts';

const binary = process.env['TOOL_HOST_RUST_BIN'];
const required = process.env['REQUIRE_RUST_HOST'] === '1';

interface PipeEnd {
  readonly socket: WorkerSocket;
  readonly drop: () => void;
}

/**
 * One "socket" on the child's pipe; the child hears `A` when it opens. A drop is a DEAD link, as a real one often
 * is: the hub's end closes at once, but the worker learns of it only when the next socket opens (`X` then `A`), so
 * whatever it writes meanwhile is written and lost, and only its held results bring those back.
 */
function pipeEnd(child: ChildProcessWithoutNullStreams, route: (end: Listeners) => void): PipeEnd {
  const listeners: Listeners = { texts: [], binaries: [], closes: [], open: true, resumed: false };
  route(listeners);
  const write = (line: string): Promise<void> =>
    listeners.open
      ? new Promise((resolve, reject) => {
          child.stdin.write(`${line}\n`, (error) => {
            if (error) reject(error);
            else resolve();
          });
        })
      : Promise.reject(new Error('socket closed'));
  child.stdin.write('X\nA\n');
  const drop = (): void => {
    if (!listeners.open) return;
    listeners.open = false;
    queueMicrotask(() => {
      for (const listener of listeners.closes) listener();
    });
  };
  return {
    drop,
    socket: {
      sendText: (frame) => write(`T${frame}`),
      sendBinary: (bytes) => write(`B${Buffer.from(bytes).toString('base64')}`),
      onText: (listener) => void listeners.texts.push(listener),
      onBinary: (listener) => void listeners.binaries.push(listener),
      onClose: (listener) => void listeners.closes.push(listener),
      close: drop,
    },
  };
}

interface Listeners {
  readonly texts: ((frame: string) => void)[];
  readonly binaries: ((bytes: Uint8Array) => void)[];
  readonly closes: (() => void)[];
  open: boolean;
  /** Frames the previous socket left in the pipe are not this one's: it starts at the worker's `resume`. */
  resumed: boolean;
}

function isResume(frame: string): boolean {
  try {
    return (JSON.parse(frame) as { type?: unknown }).type === 'resume';
  } catch {
    return false;
  }
}

let sessionCounter = 0;

const rustWorkerFactory =
  (bin: string): HostFactory =>
  async (fixture, settings) => {
    const { root, outside, base } = await materialize(fixture);
    const realRoot = await realpath(root);
    const env: Record<string, string> = {};
    for (const [name, value] of Object.entries({ ...process.env, ...settings.hostEnv }))
      if (value !== undefined) env[name] = value;
    const child = spawn(
      bin,
      [
        '--worker-stdio',
        '--worker-root',
        realRoot,
        ...(settings.allowBypass === true ? ['--allow-bypass'] : []),
        ...(settings.allow ?? []).flatMap((pattern) => ['--allow', pattern]),
        ...(settings.protect ?? []).flatMap((glob) => ['--protect', glob]),
        '--test-command',
        settings.testCommand,
        ...(settings.limits === undefined ? [] : ['--limits', JSON.stringify(settings.limits)]),
        ...(settings.ask === undefined ? ['--no-prompt'] : []),
      ],
      { env, stdio: ['pipe', 'pipe', 'pipe'] },
    );
    child.stderr.resume();
    let current: Listeners | null = null;
    const route = (end: Listeners): void => {
      current = end;
    };
    createInterface({ input: child.stdout }).on('line', (line) => {
      const end = current;
      if (!end?.open) return;
      if (!end.resumed) {
        if (!line.startsWith('T') || !isResume(line.slice(1))) return;
        end.resumed = true;
      }
      if (line.startsWith('T')) for (const listener of end.texts) listener(line.slice(1));
      else if (line.startsWith('B'))
        for (const listener of end.binaries) listener(new Uint8Array(Buffer.from(line.slice(1), 'base64')));
    });
    const link = new WorkerLink();
    let end = pipeEnd(child, route);
    link.attach(end.socket);
    sessionCounter += 1;
    const counter = sessionCounter;
    const neighbour = await link.openSession(`n${String(sessionCounter)}`, realRoot, 'plan');
    const remote = await link.openSession(`s${String(sessionCounter)}`, realRoot, settings.mode, {
      ...(settings.ask === undefined ? {} : { onPermission: settings.ask }),
    });
    const exited = new Promise<void>((resolve) =>
      child.once('exit', () => {
        resolve();
      }),
    );
    return {
      host: {
        hello: remote.hello,
        call: (call, context) => remote.call(call, context),
        subscribe: (listener) => remote.subscribe(listener),
      },
      rootAbsolute: realRoot,
      readOutside: (name) => readFile(path.join(outside, name), 'utf8').catch(() => null),
      worker: {
        sever: () => {
          end.drop();
        },
        reattach: () => {
          end = pipeEnd(child, route);
          link.attach(end.socket);
        },
        // Protocol 1.3: the Rust worker announces no 1.3 frame yet (A3.23's capture is the Node worker's), so the
        // hub never sends it one and answers `unsupported` itself.
        frames: remote.hello.frames ?? [],
        screen: (order) => link.screenCapture(`s${String(counter)}`, order),
      },
      cleanup: async () => {
        remote.close();
        neighbour.close();
        link.close();
        child.stdin.end();
        const timer = setTimeout(() => child.kill('SIGKILL'), 5000);
        await exited;
        clearTimeout(timer);
        await rm(base, { recursive: true, force: true });
      },
    };
  };

if (binary !== undefined && binary !== '' && existsSync(binary) && process.platform !== 'win32') {
  defineConformanceSuite('rust host over the worker wire', rustWorkerFactory(binary), {
    inProcess: false,
    worker: true,
  });
} else if (required) {
  describe('tool-host conformance: rust host over the worker wire', () => {
    it('has a built tool-host binary', () => {
      throw new Error(`TOOL_HOST_RUST_BIN does not name a built binary: ${binary ?? '(unset)'}`);
    });
  });
} else {
  describe.skip('tool-host conformance: rust host over the worker wire (set TOOL_HOST_RUST_BIN)', () => {
    it('runs with the built binary', () => undefined);
  });
}
