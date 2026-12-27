/**
 * verify-local-code-sandbox (L.8 remains): a local code command runs where this machine's setting says, on the real
 * local engine (server/main.ts in a process of its own, SQLite, the launch token), driven over its HTTP API.
 *
 * The command is a project's own test command (the Code tab's test run, `POST /v1/code/projects/:id/test-runs`): it
 * writes one file inside the project folder and one beside it.
 *
 *  - Sandbox (the default, `LOCAL_SANDBOX` unset): the route ensures the command sandbox before the run starts
 *    (./local-code.ts, bubblewrap): the file inside is written, the one beside the project is NOT (read-only there),
 *    and the network is gone (a TCP connect to the engine's own port fails).
 *  - Negative control, `LOCAL_SANDBOX=off` (Direct): the same command writes both files and reaches the port.
 *  - MUTANT (./testing/code-sandbox-skipped.ts, loaded with `--import`): the route skips the sandbox. The same
 *    command then writes beside the project at the default setting, so the Sandbox check above catches it.
 *
 * Linux only (bubblewrap); the machine must be able to make the namespace, or the Sandbox world fails loudly.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import type { CodeProject, CodeTestRun } from '../../../src/api/contract/index.ts';
import { sandboxTool } from '../sessions/local-sandbox.ts';

const SERVER_ROOT = path.join(import.meta.dirname, '..', '..');
const MAIN = path.join(SERVER_ROOT, 'main.ts');
const MUTANT = pathToFileURL(path.join(import.meta.dirname, 'testing', 'code-sandbox-skipped.ts')).href;

interface Engine {
  readonly base: string;
  readonly port: number;
  readonly token: string;
  readonly dir: string;
  stop(): Promise<void>;
}

const cleanups: (() => Promise<void>)[] = [];
afterAll(async () => {
  for (const cleanup of cleanups.reverse()) await cleanup().catch(() => undefined);
});

async function startEngine(env: Readonly<Record<string, string>>, extraArgs: readonly string[] = []): Promise<Engine> {
  const dir = await realpath(await mkdtemp(path.join(tmpdir(), 'cc-local-code-sandbox-')));
  cleanups.push(() => rm(dir, { recursive: true, force: true }));
  const token = randomBytes(32).toString('hex');
  const child: ChildProcess = spawn(process.execPath, [...extraArgs, MAIN], {
    env: {
      PATH: process.env['PATH'],
      HOME: dir,
      HOST: '127.0.0.1',
      PORT: '0',
      LOCAL_TOKEN: token,
      DATABASE_URL: `sqlite:${path.join(dir, 'cuck.db')}`,
      PROJECTS_ROOT: path.join(dir, 'projects'),
      NODE_ENV: 'production',
      MIGRATE_ON_START: 'true',
      LOG_LEVEL: 'silent',
      LAN_PORT: '0',
      LAN_PREVIEW_PORT: '0',
      WORKER_GATEWAY_PORT: '0',
      LOCAL_VAULT_STORE: 'file',
      ...env,
    },
    cwd: SERVER_ROOT,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let err = '';
  child.stderr?.on('data', (chunk: Buffer) => (err += chunk.toString('utf8')));
  const lines = createInterface({ input: child.stdout ?? process.stdin });
  const port = await new Promise<number>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`no engine-ready line within 60 s: ${err.slice(-2000)}`));
    }, 60_000);
    lines.on('line', (line) => {
      const match = /^engine-ready port=(\d+)\s*$/.exec(line);
      if (match === null) return;
      clearTimeout(timer);
      resolve(Number(match[1]));
    });
    child.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`the engine exited (${String(code)}) before it was ready: ${err.slice(-2000)}`));
    });
  });
  const exited = new Promise<void>((resolve) =>
    child.once('exit', () => {
      resolve();
    }),
  );
  const stop = async (): Promise<void> => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    child.kill('SIGTERM');
    const timer = setTimeout(() => child.kill('SIGKILL'), 10_000);
    await exited;
    clearTimeout(timer);
  };
  cleanups.push(stop);
  return { base: `http://127.0.0.1:${String(port)}`, port, token, dir, stop };
}

// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- a JSON reply's type is the caller's to assert
async function api<T>(
  engine: Engine,
  method: string,
  url: string,
  body?: unknown,
): Promise<{ status: number; body: T }> {
  const response = await fetch(`${engine.base}${url}`, {
    method,
    headers: {
      authorization: `Bearer ${engine.token}`,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: response.status, body: (await response.json()) as T };
}

const exists = (file: string): Promise<boolean> =>
  readFile(file, 'utf8').then(
    () => true,
    () => false,
  );

interface Outcome {
  readonly status: CodeTestRun['status'];
  readonly inside: boolean;
  readonly beside: boolean;
  readonly reached: boolean;
}

/**
 * One project whose test command writes inside its folder, beside it, and tries the engine's own port; runs it from
 * the Code tab's route and answers what happened.
 */
async function runTestCommand(engine: Engine): Promise<Outcome> {
  const marker = randomBytes(6).toString('hex');
  // POSIX sh only: the sandbox has the machine's own tools, read-only. `/dev/tcp` is bash's: probe with node instead.
  const probe = `node -e "require('net').connect(${String(engine.port)},'127.0.0.1').on('connect',()=>{require('fs').writeFileSync('reached-${marker}','y');process.exit(0)}).on('error',()=>process.exit(0))"`;
  const command = [
    `echo in > inside-${marker}.txt`,
    `(echo out > ../beside-${marker}.txt) 2>/dev/null`,
    probe,
    'true',
  ].join('; ');
  const created = await api<CodeProject>(engine, 'POST', '/v1/code/projects', {
    name: `sandbox-${marker}`,
    source: { kind: 'empty' },
    settings: { testCommand: command },
  });
  expect(created.status, JSON.stringify(created.body)).toBe(200);
  const project = created.body;
  const started = await api<CodeTestRun>(engine, 'POST', `/v1/code/projects/${project.id}/test-runs`, {});
  expect(started.status, JSON.stringify(started.body)).toBe(200);
  let run = started.body;
  const deadline = Date.now() + 60_000;
  while (run.status === 'running') {
    if (Date.now() > deadline) throw new Error('the test run did not finish within 60 s');
    await new Promise((resolve) => setTimeout(resolve, 100));
    const polled = await api<CodeTestRun>(engine, 'GET', `/v1/code/projects/${project.id}/test-runs/${run.id}`);
    expect(polled.status).toBe(200);
    run = polled.body;
  }
  const projectsRoot = path.join(engine.dir, 'projects');
  const find = async (name: string): Promise<boolean> => {
    // The project's folder is under the projects root (its layout is the storage module's): look under every folder.
    const { readdir } = await import('node:fs/promises');
    const walk = async (dir: string, depth: number): Promise<boolean> => {
      if (await exists(path.join(dir, name))) return true;
      if (depth === 0) return false;
      for (const child of await readdir(dir, { withFileTypes: true }).catch(() => []))
        if (child.isDirectory() && (await walk(path.join(dir, child.name), depth - 1))) return true;
      return false;
    };
    return walk(projectsRoot, 5);
  };
  return {
    status: run.status,
    inside: await find(`inside-${marker}.txt`),
    beside: await find(`beside-${marker}.txt`),
    reached: await find(`reached-${marker}`),
  };
}

describe.skipIf(process.platform !== 'linux')('verify-local-code-sandbox (L.8)', () => {
  it('Sandbox (the default): the route ensures the sandbox; only the project folder is writable, no network', async () => {
    expect(await sandboxTool(), 'this machine cannot make the bubblewrap namespace the proof needs').not.toBeNull();
    const engine = await startEngine({});
    const outcome = await runTestCommand(engine);
    expect(outcome).toEqual({ status: expect.any(String) as string, inside: true, beside: false, reached: false });
    await engine.stop();
  });

  it('negative control, LOCAL_SANDBOX=off (Direct): the same command writes beside the project and reaches the port', async () => {
    const engine = await startEngine({ LOCAL_SANDBOX: 'off' });
    expect(await runTestCommand(engine)).toMatchObject({ inside: true, beside: true, reached: true });
    await engine.stop();
  });

  it('MUTANT caught: with the sandbox skipped, the default setting writes beside the project', async () => {
    const engine = await startEngine({}, ['--import', MUTANT]);
    expect(await runTestCommand(engine)).toMatchObject({ inside: true, beside: true });
    await engine.stop();
  });
});
