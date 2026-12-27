/**
 * verify-local-machines (L.8, strip step 3): machines, the fleet board and the worker endpoint in LOCAL mode, on the
 * real local engine (MODE=local, SQLite, the app secret from the vault, `LOCAL_MODULES`) in a process of its
 * own, with the real `cuck worker` code (device key, handshake, journal-backed WorkerSide, the Node host and, for
 * Sandbox, the worker's runner over `HostExecEngine`) dialling it from this one.
 *
 *  - server/main.ts itself: a pairing code over HTTP (the launch token), a worker pairs and connects at
 *    `/v1/machines/connect`, the Machines panel shows it on at its ceiling (sandbox), the fleet board lists it, the
 *    ceiling moves to Direct, revoke closes its socket for good. Negative control: an unpaired worker (a made-up code,
 *    a machine id the app never paired) is refused.
 *  - leases (./testing/local-engine.ts: main.ts's start plus a line protocol doing what a session will once the agent
 *    loop is local, L.4): a Sandbox lease (the default) runs cmd.run and fs.write in the worker's runner, both
 *    audited; a Direct lease is refused while the ceiling is Sandbox (negative control); the ceiling set to Direct, a
 *    Direct lease runs both, audited; revoke ends every lease.
 *  - MUTANT: the same engine with ./testing/ceiling-ignored.ts loaded (local mode ignores the ceiling): the Direct
 *    lease above the ceiling goes through, so the check above catches it.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import type { FleetData, MachineEntry, MachinePairingCode, MachinesData } from '../../../src/api/contract/index.ts';
import { connectUrl, dial } from '../../../packages/cli/src/worker/connection.ts';
import { hostFactory } from '../../../packages/cli/src/worker/command.ts';
import { newIdentity, type Identity } from '../../../packages/cli/src/worker/identity.ts';
import { memoryJournal, WorkerSide } from '../../../packages/tool-host/src/wire/worker.ts';
import { parseConfig } from '../../../runner/src/config.ts';
import { HostExecEngine } from '../../../runner/src/worker-mode/host-engine.ts';
import { WorkerRunner } from '../../../runner/src/worker-mode/index.ts';
import { until, workerReport } from './fixture.ts';

const SERVER_ROOT = path.join(import.meta.dirname, '..', '..');
const MAIN = path.join(SERVER_ROOT, 'main.ts');
const ENGINE = path.join(import.meta.dirname, 'testing', 'local-engine.ts');
const MUTANT = pathToFileURL(path.join(import.meta.dirname, 'testing', 'ceiling-ignored.ts')).href;
const PROJECT = '1b2c3d4e-5f60-4a7b-8c9d-0e1f2a3b4c5d';

interface Engine {
  readonly base: string;
  readonly token: string;
  /** One line-protocol command (./testing/local-engine.ts only). */
  send(command: Readonly<Record<string, unknown>>): Promise<Record<string, unknown>>;
  stop(): Promise<void>;
}

const cleanups: (() => Promise<void>)[] = [];
afterAll(async () => {
  for (const cleanup of cleanups.reverse()) await cleanup().catch(() => undefined);
});

async function scratch(prefix: string): Promise<string> {
  const dir = await realpath(await mkdtemp(path.join(tmpdir(), prefix)));
  cleanups.push(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

/** The environment the desktop app gives the engine (engine.rs), with the file vault and a launch token. */
function launcherEnv(dir: string, token: string): NodeJS.ProcessEnv {
  return {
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
    LOCAL_VAULT_STORE: 'file',
  };
}

/** Starts `script` (main.ts or the test engine) as its own Node process and waits for its ready line. */
async function startEngine(script: string, extraArgs: readonly string[] = []): Promise<Engine> {
  const dir = await scratch('cc-local-machines-app-');
  const token = randomBytes(32).toString('hex');
  const child: ChildProcess = spawn(process.execPath, [...extraArgs, script], {
    env: launcherEnv(dir, token),
    cwd: SERVER_ROOT,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let err = '';
  child.stderr?.on('data', (chunk: Buffer) => (err += chunk.toString('utf8')));
  const waiting = new Map<number, (value: Record<string, unknown>) => void>();
  let ready: ((port: number) => void) | undefined;
  const lines = createInterface({ input: child.stdout ?? process.stdin });
  lines.on('line', (line) => {
    const match = /^engine-ready port=(\d+)\s*$/.exec(line);
    if (match !== null) {
      ready?.(Number(match[1]));
      return;
    }
    if (!line.startsWith('{')) return;
    const value = JSON.parse(line) as Record<string, unknown>;
    const id = value['id'];
    if (typeof id === 'number') waiting.get(id)?.(value);
  });
  const port = await new Promise<number>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`no engine-ready line within 60 s: ${err.slice(-2000)}`));
    }, 60_000);
    ready = (value) => {
      clearTimeout(timer);
      resolve(value);
    };
    child.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`the engine exited (${String(code)}) before it was ready: ${err.slice(-2000)}`));
    });
  });
  let next = 0;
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
  return {
    base: `http://127.0.0.1:${String(port)}`,
    token,
    send: (command) =>
      new Promise((resolve) => {
        next += 1;
        waiting.set(next, resolve);
        child.stdin?.write(`${JSON.stringify({ id: next, ...command })}\n`);
      }),
    stop,
  };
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

interface Worker {
  readonly machineId: string;
  readonly identity: Identity;
  readonly socketClosed: () => boolean;
  readonly engine: HostExecEngine;
  readonly folder: string;
}

/** Pairs a real worker with a code from the app's panel API and connects it, with a runner for Sandbox leases. */
async function pairWorker(app: Engine): Promise<Worker> {
  const root = await scratch('cc-local-machines-worker-');
  const folder = path.join(root, 'server', PROJECT);
  await mkdir(folder, { recursive: true });
  const engine = new HostExecEngine();
  const uid = process.getuid?.() ?? 1000;
  const runner = new WorkerRunner({
    config: parseConfig({
      runnerId: 'worker-runner',
      hubUrl: 'ws://127.0.0.1:1/unused',
      socketPath: '/nonexistent.sock',
      projectRoot: root,
      sandboxUid: uid,
      sandboxGid: uid,
      images: { base: `alpine@sha256:${'2'.repeat(64)}` },
      profiles: { small: { image: 'base', memoryMiB: 256, cpus: 1, pids: 128, tmpMiB: 16 } },
      idleStopSeconds: 60,
    }),
    engine,
    realRoot: root,
  });
  const made = await api<MachinePairingCode>(app, 'POST', '/v1/machines/pairing-codes', {});
  expect(made.status).toBe(200);
  const identity = await newIdentity(app.base);
  const report = { ...workerReport(), sandboxes: true };
  const paired = await dial({ url: connectUrl(app.base), identity, report, pairingCode: made.body.code });
  paired.socket.close();
  const live: Identity = {
    stored: { ...identity.stored, machineId: paired.machineId },
    sign: (payload) => identity.sign(payload),
  };
  const side = await WorkerSide.start({
    journal: memoryJournal(),
    createHost: hostFactory([root], false, process.env, runner),
  });
  cleanups.push(async () => {
    await side.close();
    runner.close();
  });
  const { socket } = await dial({ url: connectUrl(app.base), identity: live, report });
  let closed = false;
  socket.onClose(() => {
    closed = true;
  });
  side.attach(socket);
  await until(async () => (await entryOf(app, paired.machineId))?.online === true, 'the worker to connect', 15_000);
  return { machineId: paired.machineId, identity: live, socketClosed: () => closed, engine, folder };
}

async function entryOf(app: Engine, machineId: string): Promise<MachineEntry | undefined> {
  const listed = await api<MachinesData>(app, 'GET', '/v1/machines');
  expect(listed.status).toBe(200);
  return listed.body.machines.find((machine) => machine.id === machineId);
}

/** Whether the app refuses a Direct lease on a machine at the Sandbox ceiling (the check the mutant must fail). */
async function directRefusedAtSandbox(app: Engine, worker: Worker): Promise<boolean> {
  const direct = await app.send({ op: 'lease', machineId: worker.machineId, level: 'direct', root: worker.folder });
  return direct['ok'] === false && direct['code'] === 'level';
}

describe('verify-local-machines (L.8)', () => {
  it('server/main.ts in local mode: pairs a worker, shows it at its ceiling and on the fleet board, moves the ceiling, revokes it; an unpaired worker is refused', async () => {
    const app = await startEngine(MAIN);
    // Negative control first: nothing the app never paired gets in.
    const stranger = await newIdentity(app.base);
    await expect(
      dial({ url: connectUrl(app.base), identity: stranger, report: workerReport(), pairingCode: 'ABCDEFGH' }),
    ).rejects.toMatchObject({ reason: 'bad_code' });
    const posing: Identity = {
      stored: { ...stranger.stored, machineId: 'm_00000000000000000000' },
      sign: (payload) => stranger.sign(payload),
    };
    await expect(dial({ url: connectUrl(app.base), identity: posing, report: workerReport() })).rejects.toMatchObject({
      reason: 'unknown_machine',
    });
    // The panel API is the launch token's: without it, nothing.
    expect((await fetch(`${app.base}/v1/machines`)).status).toBe(401);

    const worker = await pairWorker(app);
    const entry = await entryOf(app, worker.machineId);
    expect(entry).toMatchObject({ workerEnabled: true, ceiling: 'sandbox', level: 'sandbox', online: true });

    const board = await api<FleetData>(app, 'GET', '/v1/fleet');
    expect(board.status).toBe(200);
    expect(board.body.machines.map((machine) => machine.id)).toContain(worker.machineId);

    const raised = await api<MachineEntry>(app, 'PATCH', `/v1/machines/${worker.machineId}`, { ceiling: 'direct' });
    expect(raised.status).toBe(200);
    expect(raised.body).toMatchObject({ ceiling: 'direct', level: 'direct' });
    // Local mode has no org or person rules (L.11): the rule routes are gone, the ceiling is the only knob.
    for (const gone of ['POST', 'DELETE'] as const) {
      const rule = await api<unknown>(
        app,
        gone,
        `/v1/machines/${worker.machineId}/rules${gone === 'DELETE' ? '/x' : ''}`,
      );
      expect(rule.status).toBe(404);
    }

    const revoked = await api<MachineEntry>(app, 'DELETE', `/v1/machines/${worker.machineId}`);
    expect(revoked.status).toBe(200);
    await until(() => worker.socketClosed(), 'the app to close the revoked socket');
    await expect(
      dial({ url: connectUrl(app.base), identity: worker.identity, report: workerReport() }),
    ).rejects.toMatchObject({ reason: 'revoked' });
    expect(await entryOf(app, worker.machineId)).toBeUndefined();
    await app.stop();
  }, 120_000);

  it('leases at Sandbox by default and at Direct once the machine is set to Direct; every call audited; revoke ends them', async () => {
    const app = await startEngine(ENGINE);
    const worker = await pairWorker(app);

    const boxed = await app.send({ op: 'lease', machineId: worker.machineId, level: 'sandbox', root: worker.folder });
    expect(boxed).toMatchObject({ ok: true });
    const boxedId = String(boxed['leaseId']);
    const ran = await app.send({
      op: 'call',
      leaseId: boxedId,
      tool: 'cmd.run',
      input: { command: 'echo boxed > boxed.txt' },
    });
    expect(ran).toMatchObject({ ok: true, result: { ok: true } });
    expect(await readFile(path.join(worker.folder, 'boxed.txt'), 'utf8')).toBe('boxed\n');
    // It ran in the worker's runner (the sandbox), not beside it.
    expect(worker.engine.execs.filter((exec) => exec.argv.includes('cc-run'))).toHaveLength(1);
    const wrote = await app.send({
      op: 'call',
      leaseId: boxedId,
      tool: 'fs.write',
      input: { path: 'boxed-note.txt', content: 'TOPSECRET' },
    });
    expect(wrote).toMatchObject({ ok: true, result: { ok: true } });
    const boxedAudit = await app.send({ op: 'audit', leaseId: boxedId });
    expect(boxedAudit['rows']).toEqual([
      { tool: 'cmd.run', target: 'echo', ok: true },
      { tool: 'fs.write', target: 'boxed-note.txt', ok: true },
    ]);
    expect(JSON.stringify(boxedAudit)).not.toContain('TOPSECRET');

    // Negative control: Direct is above the Sandbox ceiling.
    expect(await directRefusedAtSandbox(app, worker)).toBe(true);

    expect(
      (await api<MachineEntry>(app, 'PATCH', `/v1/machines/${worker.machineId}`, { ceiling: 'direct' })).status,
    ).toBe(200);
    const direct = await app.send({ op: 'lease', machineId: worker.machineId, level: 'direct', root: worker.folder });
    expect(direct).toMatchObject({ ok: true });
    const directId = String(direct['leaseId']);
    expect(
      await app.send({
        op: 'call',
        leaseId: directId,
        tool: 'cmd.run',
        input: { command: 'echo direct > direct.txt' },
      }),
    ).toMatchObject({ ok: true, result: { ok: true } });
    expect(
      await app.send({
        op: 'call',
        leaseId: directId,
        tool: 'fs.write',
        input: { path: 'direct-note.txt', content: 'x' },
      }),
    ).toMatchObject({ ok: true, result: { ok: true } });
    expect(await readFile(path.join(worker.folder, 'direct.txt'), 'utf8')).toBe('direct\n');
    // Direct runs as the worker's user, beside the runner: still one sandboxed command.
    expect(worker.engine.execs.filter((exec) => exec.argv.includes('cc-run'))).toHaveLength(1);
    expect((await app.send({ op: 'audit', leaseId: directId }))['rows']).toEqual([
      { tool: 'cmd.run', target: 'echo', ok: true },
      { tool: 'fs.write', target: 'direct-note.txt', ok: true },
    ]);
    const before = await entryOf(app, worker.machineId);
    expect(before?.leases.map((lease) => lease.level).sort()).toEqual(['direct', 'sandbox']);

    expect((await api<MachineEntry>(app, 'DELETE', `/v1/machines/${worker.machineId}`)).status).toBe(200);
    await until(() => worker.socketClosed(), 'the app to close the revoked socket');
    // Every lease ended with it.
    expect(await app.send({ op: 'open', machineId: worker.machineId })).toMatchObject({ ok: true, leases: [] });
    await app.send({ op: 'stop' });
    await app.stop();
  }, 120_000);

  it('MUTANT caught: with the ceiling ignored, a Direct lease above the Sandbox ceiling goes through', async () => {
    const app = await startEngine(ENGINE, ['--import', MUTANT]);
    const worker = await pairWorker(app);
    expect(await directRefusedAtSandbox(app, worker)).toBe(false);
    await app.send({ op: 'stop' });
    await app.stop();
  }, 120_000);
});
