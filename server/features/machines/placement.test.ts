/**
 * Placement on workers (A3.6), end to end: the real server and Postgres, a real `cuck worker` identity and its
 * worker side. A Direct lease runs as the worker's login user; a Sandbox lease is placed in the worker's runner (here
 * over `HostExecEngine`, whose execs run as host processes in the bind source; the real engine on the disposable target
 * is the line's remaining proof). A machine that reports no sandboxes refuses a Sandbox lease rather than running it
 * directly, and the hub's own host (capped at Sandbox) is placed in a sandbox too. Both dialects (L.8): local mode's
 * owner is the app's one person, at the machine's ceiling.
 */
import { mkdir, mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { selfReport } from '../../../packages/cli/src/worker/report.ts';
import type { WorkerSide } from '../../../packages/tool-host/src/wire/worker.ts';
import { parseConfig } from '../../../runner/src/config.ts';
import { HostExecEngine } from '../../../runner/src/worker-mode/host-engine.ts';
import { WorkerRunner } from '../../../runner/src/worker-mode/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { enableForOwner, ownerOf, pairedWorker as pair, REMOTE, type Fixture } from './fixture.ts';
import type { EnforcementFacts } from '../../../packages/tool-host/src/node/enforce/index.ts';
import { toolAudit, type LeasedHost } from './leases.ts';
import { machinesOf } from './module.ts';
import type { MachinesTables } from './repo.ts';
import type { MachinesService } from './service.ts';

const PROJECT = '1b2c3d4e-5f60-4a7b-8c9d-0e1f2a3b4c5d';

const suite =
  process.platform === 'win32'
    ? (name: string, fn: () => void) => describe.skip(name, fn)
    : (name: string, fn: () => void) => describe(name, fn);
suite(`verify-machines: placement on workers`, () => {
  let t: TestServer;
  let hub: string;
  let root: string;
  let folder: string;
  let machines: MachinesService;
  const sides: WorkerSide[] = [];
  const runners: WorkerRunner[] = [];
  const db = () => t.built.services.db.$extendTables<MachinesTables>();
  const fixture = (): Fixture => ({ t, hub, root, machines, sides });

  const runner = (engine: HostExecEngine): WorkerRunner => {
    const uid = process.getuid?.() ?? 1000;
    const made = new WorkerRunner({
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
    runners.push(made);
    return made;
  };

  beforeAll(async () => {
    t = await testServer();
    await t.built.app.listen({ port: 0, host: '127.0.0.1' });
    hub = `http://127.0.0.1:${String((t.built.app.server.address() as AddressInfo).port)}`;
    root = await realpath(await mkdtemp(path.join(tmpdir(), 'cc-placement-')));
    folder = path.join(root, 'server', PROJECT);
    await mkdir(folder, { recursive: true });
    const service = machinesOf(t.built.services);
    if (service === undefined) throw new Error('the machines module is not ready');
    machines = service;
  });
  afterAll(async () => {
    for (const side of sides) await side.close();
    for (const made of runners) made.close();
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  it('a machine that reports no sandboxes refuses a Sandbox lease instead of running it directly', async () => {
    const owner = { userId: await ownerOf(t, 'nosandbox@example.com') };
    const { machineId } = await pair(fixture(), owner.userId);
    const asOwner = { userId: owner.userId, serverAdmin: false };
    await enableForOwner(machines, machineId, asOwner);
    expect((await machines.machine(machineId)).sandboxes).toBe(false);
    await expect(
      machines.startLease(asOwner, { machineId, level: 'sandbox', purpose: 'x', root: folder, mode: 'plan' }),
    ).rejects.toMatchObject({ code: 'unsupported' });
  });

  it('places a Sandbox lease in the worker’s runner and a Direct one beside it; both are audited', async () => {
    const owner = { userId: await ownerOf(t, 'placer@example.com') };
    const engine = new HostExecEngine();
    const { machineId } = await pair(fixture(), owner.userId, REMOTE, runner(engine));
    const asOwner = { userId: owner.userId, serverAdmin: false };
    await enableForOwner(machines, machineId, asOwner);
    expect((await machines.machine(machineId)).sandboxes).toBe(true);
    const boxed = await machines.startLease(asOwner, {
      machineId,
      level: 'sandbox',
      purpose: 'sandboxed',
      root: folder,
      mode: 'acceptEdits',
      onPermission: () => Promise.resolve('allow_once'),
    });
    const ran = await boxed.call({ id: 's', tool: 'cmd.run', input: { command: 'echo boxed > boxed.txt' } });
    expect(ran.ok).toBe(true);
    expect(await readFile(path.join(folder, 'boxed.txt'), 'utf8')).toBe('boxed\n');
    expect(engine.execs.filter((exec) => exec.argv.includes('cc-run'))).toHaveLength(1);
    expect((await toolAudit(db(), boxed.lease.id)).map((row) => row.tool)).toEqual(['cmd.run']);

    const direct = await machines.startLease(asOwner, {
      machineId,
      level: 'direct',
      purpose: 'direct',
      root: folder,
      mode: 'acceptEdits',
      onPermission: () => Promise.resolve('allow_once'),
    });
    expect((await direct.call({ id: 'd', tool: 'cmd.run', input: { command: 'echo direct' } })).ok).toBe(true);
    expect(engine.execs.filter((exec) => exec.argv.includes('cc-run'))).toHaveLength(1);
    expect(await machines.killSwitch(asOwner, machineId)).toBe(2);
  });

  it('a lease’s request reaches the worker’s host: Direct runs inside it, Full is watched and never capped (A3.9)', async () => {
    // prlimit facts (the weak level) so the job reads its own limit the same way on every Linux rig; the scope (hard)
    // path and the sandbox profile are packages/cli/src/worker/limits.test.ts's.
    const owner = { userId: await ownerOf(t, 'limits@example.com') };
    const weak: EnforcementFacts = {
      platform: 'linux',
      root: false,
      cgroupV2: false,
      delegated: new Set(),
      systemdRun: false,
      prlimit: true,
      nvidiaSmi: false,
    };
    const { machineId } = await pair(fixture(), owner.userId, REMOTE, null, undefined, weak);
    const asOwner = { userId: owner.userId, serverAdmin: false };
    await enableForOwner(machines, machineId, asOwner);
    const request = { memoryBytes: 300 * 1024 * 1024, cores: 1 };
    const limitOf = async (lease: LeasedHost, id: string): Promise<string | undefined> => {
      const ran = await lease.call({ id, tool: 'cmd.run', input: { command: 'cat /proc/self/limits' } });
      if (!ran.ok) throw new Error(JSON.stringify(ran));
      return /^Max data size\s+(\S+)/m.exec((ran.output as { stdout: string }).stdout)?.[1];
    };
    const start = {
      machineId,
      root: folder,
      mode: 'acceptEdits' as const,
      request,
      onPermission: () => Promise.resolve('allow_once' as const),
    };
    const direct = await machines.startLease(asOwner, { ...start, level: 'direct', purpose: 'capped' });
    expect(await limitOf(direct, 'l1')).toBe(String(request.memoryBytes));
    const full = await machines.startLease(asOwner, { ...start, level: 'full', purpose: 'watched' });
    expect(await limitOf(full, 'l2')).not.toBe(String(request.memoryBytes));
    // The machine's history says what each lease was held to.
    const started = await db()
      .selectFrom('machine_events')
      .select('details')
      .where('machine_id', '=', machineId)
      .where('action', '=', 'machine.lease.started')
      .execute();
    const limits = started.map((row) => {
      const details = (typeof row.details === 'string' ? JSON.parse(row.details) : row.details) as {
        purpose: string;
        limits: unknown;
      };
      return [details.purpose, details.limits];
    });
    expect(limits).toEqual([
      ['capped', request],
      ['watched', null],
    ]);
    expect(await machines.killSwitch(asOwner, machineId)).toBe(2);
  });

  it('the hub’s own host, capped at Sandbox, still gets a sandbox when its worker runs one', async () => {
    const owner = { userId: await ownerOf(t, 'hubsandbox@example.com') };
    const engine = new HostExecEngine();
    const { machineId } = await pair(fixture(), owner.userId, selfReport({ tools: [] }).fingerprint, runner(engine));
    const asOwner = { userId: owner.userId, serverAdmin: false };
    await enableForOwner(machines, machineId, asOwner);
    expect((await machines.machine(machineId)).isHubHost).toBe(true);
    const lease = await machines.startLease(asOwner, {
      machineId,
      level: 'sandbox',
      purpose: 'hub',
      root: folder,
      mode: 'acceptEdits',
      onPermission: () => Promise.resolve('allow_once'),
    });
    expect((await lease.call({ id: 'h', tool: 'cmd.run', input: { command: 'true' } })).ok).toBe(true);
    expect(engine.execs.some((exec) => exec.argv.includes('cc-run'))).toBe(true);
  });
});
