/**
 * verify-local-own-ports (L.8 remains): a run never takes or names a port this app has actually BOUND, including the
 * ones its configuration leaves to the moment a listener starts (a port of 0). On the real local engine
 * (server/main.ts in a process of its own, SQLite, the launch token, every configured port 0):
 *
 *  - the LAN page switched on picks its port and its preview origin's port then; the worker gateway, accepting
 *    workers, picks its own; a run whose role takes one of them, or whose command names one, is refused before it
 *    starts (`POST /v1/projects/:id/runs` answers 400 naming the port);
 *  - control: the same run on a port this app has not bound passes the guard;
 *  - MUTANT (./testing/bound-ports-ignored.ts, loaded with `--import`): the guard reads only the configuration (the
 *    check before this line). The LAN page's port goes through, so the refusal above catches it.
 *
 * It binds this machine's own private IPv4 address for a moment (as verify-lan-page does), on ports the kernel picks.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import type { CodeProject } from '../../../src/api/contract/index.ts';
import type { StartRunRequest } from '../../../src/api/contract/runs.ts';
import { listInterfaces } from '../../core/lan/network.ts';

const SERVER_ROOT = path.join(import.meta.dirname, '..', '..');
const MAIN = path.join(SERVER_ROOT, 'main.ts');
const MUTANT = pathToFileURL(path.join(import.meta.dirname, 'testing', 'bound-ports-ignored.ts')).href;
/** A card the page can bind (the same choice as verify-lan-page). */
const card = listInterfaces().find((i) => i.private && !i.virtual) ?? listInterfaces().find((i) => i.private) ?? null;

interface Engine {
  readonly base: string;
  readonly port: number;
  readonly token: string;
  stop(): Promise<void>;
}

const cleanups: (() => Promise<void>)[] = [];
afterAll(async () => {
  for (const cleanup of cleanups.reverse()) await cleanup().catch(() => undefined);
});

async function startEngine(extraArgs: readonly string[] = []): Promise<Engine> {
  const dir = await realpath(await mkdtemp(path.join(tmpdir(), 'cc-local-own-ports-')));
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
  return { base: `http://127.0.0.1:${String(port)}`, port, token, stop };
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

const portOf = (url: unknown): number => {
  if (typeof url !== 'string') throw new Error(`not an address: ${String(url)}`);
  return Number(new URL(url).port);
};

/** The engine with its LAN page on and the worker gateway accepting: the ports they picked, and a project. */
async function switchedOn(engine: Engine): Promise<{ lan: number; preview: number; gateway: number; project: string }> {
  if (card === null) throw new Error('this machine has no private IPv4 card for the LAN page');
  const lan = await api<Record<string, unknown>>(engine, 'PUT', '/v1/lan', {
    enabled: true,
    skipPassword: true,
    interface: card.name,
  });
  expect(lan.status, JSON.stringify(lan.body)).toBe(200);
  expect(lan.body['running'], JSON.stringify(lan.body)).toBe(true);
  const gateway = await api<Record<string, unknown>>(engine, 'PATCH', '/v1/worker-gateway', { acceptWorkers: true });
  expect(gateway.status, JSON.stringify(gateway.body)).toBe(200);
  let url = gateway.body['url'];
  for (let i = 0; url === null && i < 100; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 50));
    url = (await api<Record<string, unknown>>(engine, 'GET', '/v1/worker-gateway')).body['url'];
  }
  const created = await api<CodeProject>(engine, 'POST', '/v1/code/projects', {
    name: 'own-ports',
    source: { kind: 'empty' },
  });
  expect(created.status, JSON.stringify(created.body)).toBe(200);
  return {
    lan: portOf(lan.body['url']),
    preview: portOf(lan.body['previewUrl']),
    gateway: portOf(url),
    project: created.body.id,
  };
}

const run = (overrides: { port?: number | null; command?: string }): StartRunRequest => ({
  name: 'own-ports',
  timeoutSeconds: 30,
  roles: [
    {
      name: 'server',
      machineId: null,
      level: 'sandbox',
      workdir: null,
      command: overrides.command ?? 'true',
      order: 0,
      readiness: { kind: 'none' },
      port: overrides.port ?? null,
      until: 'exit',
      artifacts: [],
    },
  ],
});

/** What the guard says of `request`: the refusal's message, or null when it passed the guard. */
async function guard(engine: Engine, project: string, request: StartRunRequest): Promise<string | null> {
  const started = await api<{ error?: { code: string; message: string } }>(
    engine,
    'POST',
    `/v1/projects/${project}/runs`,
    request,
  );
  const message = started.body.error?.message ?? '';
  return started.status === 400 && message.includes('this app’s own') ? message : null;
}

describe.skipIf(card === null)('verify-local-own-ports (L.8)', () => {
  it('refuses the ports picked at switch-on (LAN page, its preview origin, the worker gateway); passes another', async () => {
    const engine = await startEngine();
    const bound = await switchedOn(engine);
    for (const port of [bound.lan, bound.preview, bound.gateway]) expect(port).toBeGreaterThan(0);
    expect(await guard(engine, bound.project, run({ port: bound.lan }))).toMatch(
      new RegExp(`port ${String(bound.lan)} is this app’s own`),
    );
    expect(
      await guard(engine, bound.project, run({ command: `curl -k https://127.0.0.1:${String(bound.preview)}/` })),
    ).toMatch(new RegExp(`names port ${String(bound.preview)}`));
    expect(await guard(engine, bound.project, run({ port: bound.gateway }))).toMatch(
      new RegExp(`port ${String(bound.gateway)} is this app’s own`),
    );
    // The engine's own (PORT=0 too) was already checked; still is.
    expect(await guard(engine, bound.project, run({ port: engine.port }))).not.toBeNull();
    // Control: a port this app has not bound passes the guard.
    const free = [41_011, 41_012, 41_013].find((port) => ![bound.lan, bound.preview, bound.gateway].includes(port));
    expect(await guard(engine, bound.project, run({ port: free ?? 41_014 }))).toBeNull();
    await engine.stop();
  });

  it('MUTANT caught: with the bound ports ignored (configuration only), the LAN page’s port goes through', async () => {
    const engine = await startEngine(['--import', MUTANT]);
    const bound = await switchedOn(engine);
    expect(await guard(engine, bound.project, run({ port: bound.lan }))).toBeNull();
    await engine.stop();
  });
});
