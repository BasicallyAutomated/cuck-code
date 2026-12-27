/**
 * A lease's limits reach the worker's tool host (A3.9; DESIGN.md § Resource reservations › Enforcement), through the
 * real wire: the hub's `WorkerLink` opens a session with `limits`, the worker's host factory builds the host with them.
 *
 *  - Direct: every command starts inside the request. With `prlimit` facts (the weak level, set here so the check
 *    runs the same on every Linux rig) the command itself reads its data-size limit and its raised oom score; on a
 *    machine whose real probe says memory is hard, the command reads its own transient scope's `memory.max`. A
 *    session without limits is the negative control: the same command is not capped.
 *  - Sandbox: the runner uses the largest profile within the request (the container's caps), and a request below
 *    every profile is refused rather than placed in a bigger container.
 *  - Malformed limits refuse the session; it never runs uncapped instead.
 *
 * Nothing here grows memory: the kill itself is the disposable target's proof (scripts/verify/enforce-target.ts).
 */
import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseConfig } from '../../../../runner/src/config.ts';
import { HostExecEngine } from '../../../../runner/src/worker-mode/host-engine.ts';
import { WorkerRunner } from '../../../../runner/src/worker-mode/index.ts';
import { probeFacts, enforcementFrom, type EnforcementFacts } from '../../../tool-host/src/node/enforce/index.ts';
import type { WorkerJobLimits } from '../../../tool-host/src/protocol/worker.ts';
import { memoryJournal, WorkerLink, WorkerSide, workerSocketPair } from '../../../tool-host/src/wire/worker.ts';
import { hostFactory } from './command.ts';

const PROJECT = '2c3d4e5f-6071-4b8c-9d0e-1f2a3b4c5d6e';
const UID = process.getuid?.() ?? 1000;
const MIB = 1024 ** 2;
const linux = process.platform === 'linux';
const facts = linux ? await probeFacts() : null;
const WEAK: EnforcementFacts = {
  platform: 'linux',
  root: false,
  cgroupV2: false,
  delegated: new Set(),
  systemdRun: false,
  prlimit: facts?.prlimit ?? false,
  nvidiaSmi: false,
};
const REQUEST: WorkerJobLimits = { memoryBytes: 300 * MIB, cores: 1, pids: 200 };

let base: string;
let folder: string;
let engine: HostExecEngine;
let runner: WorkerRunner;
let link: WorkerLink;
let side: WorkerSide;

async function connect(options: { readonly facts?: EnforcementFacts; readonly sandboxes?: boolean } = {}) {
  side = await WorkerSide.start({
    journal: memoryJournal(),
    createHost: hostFactory([base], true, process.env, options.sandboxes === true ? runner : null, options.facts),
  });
  link = new WorkerLink();
  const [hub, worker] = workerSocketPair();
  link.attach(hub);
  side.attach(worker);
}

async function stdout(session: Awaited<ReturnType<WorkerLink['openSession']>>, command: string): Promise<string> {
  const result = await session.call({ id: `c-${String(Math.random())}`, tool: 'cmd.run', input: { command } });
  if (!result.ok) throw new Error(`cmd.run failed: ${JSON.stringify(result)}`);
  return (result.output as { stdout: string }).stdout;
}

/** The soft "Max data size" a process reads in its own /proc/self/limits. */
const dataLimit = (limits: string): string | undefined => /^Max data size\s+(\S+)/m.exec(limits)?.[1];

beforeEach(async () => {
  base = await realpath(await mkdtemp(path.join(os.tmpdir(), 'cc-worker-limits-')));
  folder = path.join(base, 'server', PROJECT);
  await mkdir(folder, { recursive: true });
  engine = new HostExecEngine();
  runner = new WorkerRunner({
    config: parseConfig({
      runnerId: 'worker-limits',
      hubUrl: 'ws://127.0.0.1:1/unused',
      socketPath: '/nonexistent.sock',
      projectRoot: base,
      sandboxUid: UID,
      sandboxGid: UID,
      images: { base: `alpine@sha256:${'3'.repeat(64)}` },
      profiles: {
        big: { image: 'base', memoryMiB: 2048, cpus: 2, pids: 512, tmpMiB: 16 },
        small: { image: 'base', memoryMiB: 256, cpus: 1, pids: 128, tmpMiB: 16 },
      },
      idleStopSeconds: 60,
    }),
    engine,
    realRoot: base,
  });
});
afterEach(async () => {
  link.close();
  await side.close();
  runner.close();
  await rm(base, { recursive: true, force: true });
});

describe.skipIf(!linux)('a lease’s limits on a worker (A3.9)', () => {
  it.skipIf(!WEAK.prlimit)(
    'Direct: each command runs inside the request; without limits it is not capped',
    async () => {
      await connect({ facts: WEAK });
      const capped = await link.openSession('d-capped', folder, 'bypass', { limits: REQUEST });
      expect(dataLimit(await stdout(capped, 'cat /proc/self/limits'))).toBe(String(REQUEST.memoryBytes));
      // The kernel and systemd-oomd pick the job, never the person's session.
      expect((await stdout(capped, 'cat /proc/self/oom_score_adj')).trim()).toBe('1000');
      capped.close();
      // Negative control: the same worker, a session without limits.
      const free = await link.openSession('d-free', folder, 'bypass');
      expect(dataLimit(await stdout(free, 'cat /proc/self/limits'))).not.toBe(String(REQUEST.memoryBytes));
      expect((await stdout(free, 'cat /proc/self/oom_score_adj')).trim()).not.toBe('1000');
      free.close();
    },
  );

  it.skipIf(facts === null || enforcementFrom(facts).memory !== 'hard')(
    'Direct where memory is hard: the command reads its own scope’s memory.max',
    async () => {
      await connect();
      const session = await link.openSession('d-hard', folder, 'bypass', { limits: REQUEST });
      // One command: each command gets its own scope, collected when it exits.
      const [cgroup = '', max = ''] = (
        await stdout(
          session,
          'c=$(tail -n 1 /proc/self/cgroup); c=${c#0::}; echo "$c"; cat "/sys/fs/cgroup$c/memory.max"',
        )
      )
        .trim()
        .split('\n');
      expect(cgroup).toMatch(/cuck-job-[^/]+\.scope$/);
      expect(max).toBe(String(REQUEST.memoryBytes));
      session.close();
      // Negative control: without limits the command stays in the worker's own cgroup.
      const free = await link.openSession('d-hard-free', folder, 'bypass');
      expect(await stdout(free, 'tail -n 1 /proc/self/cgroup')).not.toMatch(/cuck-job-/);
      free.close();
    },
  );

  it('malformed limits refuse the session; it never runs uncapped instead', async () => {
    await connect({ facts: WEAK, sandboxes: true });
    const malformed = { memoryBytes: -1, cores: 1 } as unknown as WorkerJobLimits;
    await expect(link.openSession('bad-d', folder, 'bypass', { limits: malformed })).rejects.toThrow();
    await expect(
      link.openSession('bad-s', folder, 'bypass', { placement: 'sandbox', limits: malformed }),
    ).rejects.toThrow();
    expect(engine.calls.filter((call) => call.startsWith('create'))).toHaveLength(0);
  });

  it('Sandbox: the largest profile within the request; none fits, no session', async () => {
    await connect({ sandboxes: true });
    // First, while the folder has no sandbox yet (an existing one with another profile is refused by the runner
    // anyway, which would hide a worker that placed it in the default profile).
    await expect(
      link.openSession('s-none', folder, 'bypass', {
        placement: 'sandbox',
        limits: { memoryBytes: 128 * MIB, cores: 4 },
      }),
    ).rejects.toThrow();
    expect(engine.calls.filter((call) => call.startsWith('create'))).toHaveLength(0);
    const fits = await link.openSession('s-fit', folder, 'bypass', {
      placement: 'sandbox',
      limits: { memoryBytes: 1024 * MIB, cores: 4 },
    });
    expect((await stdout(fits, 'echo boxed')).trim()).toBe('boxed');
    const created = [...engine.containers.values()].map((container) => container.body?.HostConfig.Memory);
    expect(created).toEqual([256 * MIB]);
    fits.close();
  });
});
