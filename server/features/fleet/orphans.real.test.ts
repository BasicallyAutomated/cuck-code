/**
 * A3.27, orphaned work after a crash, with real processes: an owning session (./testing/orphan-owner.ts) starts a
 * build that produces a result and a dev server, both owned by its lease, beats the lease, and is killed with SIGKILL
 * mid-run. Then:
 *   - the build finishes and its result is readable afterwards from its stored log, by another process (this one);
 *   - the dev server is stopped after the grace period, its process gone and its slot free;
 *   - the board lists both orphans and what happened to each.
 * The negative control is the old behaviour (orphans unwatched, the build's output only in a pipe to its owner): the
 * dev server still answers and still holds its slot after the grace, and the build's result is nowhere.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer, request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readStoredLog } from '../../../packages/tool-host/src/node/stored-log.ts';

import { testDatabase, type TestDatabase } from './testing/database.ts';
import type { HostStats } from './host.ts';
import type { OrphanRules } from './orphans.ts';
import type { FleetTables } from './repo.ts';
import type { FleetScheduleTables } from './schedules-repo.ts';
import { FleetService } from './service.ts';

const GIB = 1024 ** 3;
const HUB: HostStats = { totalBytes: 64 * GIB, availableBytes: 40 * GIB, someAvg10: 0, fullAvg10: 0, cores: 16 };
const OWNER = fileURLToPath(new URL('./testing/orphan-owner.ts', import.meta.url));
const LEASE = 'lease-owner';
const GRACE_MS = 800;

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

const answers = (port: number): Promise<boolean> =>
  new Promise((resolve) => {
    const req = request({ host: '127.0.0.1', port, path: '/', timeout: 500 }, (res) => {
      res.resume();
      resolve(res.statusCode === 200);
    });
    req.on('error', () => {
      resolve(false);
    });
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
    req.end();
  });

const freePort = (): Promise<number> =>
  new Promise((resolve, reject) => {
    const server = createServer();
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      server.close(() => {
        if (address === null || typeof address === 'string') reject(new Error('no port'));
        else resolve(address.port);
      });
    });
  });

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

interface Started {
  readonly owner: ChildProcess;
  readonly resultPid: number;
  readonly devPid: number;
  readonly logPath: string | null;
}

describe(`orphaned work after its owner dies`, () => {
  let tdb: TestDatabase;
  const cleanup: number[] = [];
  const dirs: string[] = [];
  beforeAll(async () => {
    tdb = await testDatabase();
  });
  afterAll(async () => {
    for (const pid of cleanup) {
      try {
        process.kill(-pid, 'SIGKILL');
      } catch {
        // Gone.
      }
    }
    for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
    await tdb.close();
  });

  async function run(mode: 'stored' | 'pipe', rules: OrphanRules) {
    const fleet = new FleetService({
      db: tdb.db.$extendTables<FleetTables & FleetScheduleTables>(),
      now: () => new Date(),
      hubStats: () => Promise.resolve(HUB),
      timers: false,
      heartbeatTtlMs: 400,
      orphanGraceMs: GRACE_MS,
      orphanRules: rules,
    });
    await fleet.start();
    await fleet.setReservation('hub', { memoryBytes: 16 * GIB, cores: 8, maxJobs: 2 }, 'test');
    const dir = mkdtempSync(join(tmpdir(), 'cc-orphans-'));
    dirs.push(dir);
    const port = await freePort();
    const owner = spawn(process.execPath, [OWNER, mode, dir, String(port)], { stdio: ['ignore', 'pipe', 'inherit'] });
    const stdout = owner.stdout;
    const started = await new Promise<Started>((resolve, reject) => {
      const lines = createInterface({ input: stdout });
      let resolved = false;
      lines.on('line', (line) => {
        if (line === 'beat') {
          fleet.heartbeats.beat(LEASE);
          return;
        }
        if (resolved) return;
        resolved = true;
        const parsed = JSON.parse(line) as { resultPid: number; devPid: number; logPath: string | null };
        resolve({ owner, ...parsed });
      });
      owner.once('exit', () => {
        if (!resolved) reject(new Error('the owner exited before it started its jobs'));
      });
    });
    cleanup.push(started.devPid, started.resultPid);
    // The jobs as the fleet holds them: both owned by the owner's lease.
    const job = { request: { memoryBytes: GIB, cores: 1 }, priority: 'interactive' as const, projectId: 'p1' };
    fleet.adopt('hub', {
      ...job,
      id: 'result-job',
      label: 'Build · release bundle',
      owner: { leaseId: LEASE, serves: 'result', logRef: started.logPath },
    });
    fleet.adopt('hub', {
      ...job,
      id: 'dev-server',
      label: 'Dev server · web',
      owner: { leaseId: LEASE, serves: 'owner' },
    });
    fleet.setControl('hub', {
      freeze: () => Promise.resolve(false),
      thaw: () => Promise.resolve(false),
      async stop(jobId) {
        if (jobId !== 'dev-server') return false;
        try {
          process.kill(-started.devPid, 'SIGTERM');
        } catch {
          return false;
        }
        for (let i = 0; i < 50 && alive(started.devPid); i += 1) await pause(20);
        return !alive(started.devPid);
      },
    });
    // Up and serving, then the owner dies mid-run (the build is still sleeping).
    for (let i = 0; i < 50 && !(await answers(port)); i += 1) await pause(50);
    expect(await answers(port)).toBe(true);
    await pause(300);
    started.owner.kill('SIGKILL');
    // The fleet's clock, and the runner telling it a job ended (the stored exit file).
    const deadline = Date.now() + 6_000;
    while (Date.now() < deadline) {
      await fleet.checkOps();
      const exited = mode === 'stored' && (await readStoredLog(dir, 'result-job')).state === 'exited';
      if (
        exited &&
        fleet
          .machine('hub')
          .admission.snapshot()
          .running.some((r) => r.id === 'result-job')
      )
        fleet.release('hub', 'result-job');
      if (fleet.machine('hub').admission.snapshot().running.length === 0) break;
      await pause(100);
    }
    return { fleet, started, port, dir };
  }

  it('the build finishes and keeps its result; the dev server is stopped and its slot freed', async () => {
    const { fleet, started, port, dir } = await run('stored', { enabled: true });
    const result = await readStoredLog(dir, 'result-job');
    expect(result).toMatchObject({ state: 'exited', exitCode: 0 });
    expect(result.text).toContain('result: 42');
    expect(alive(started.devPid)).toBe(false);
    expect(await answers(port)).toBe(false);
    expect(fleet.machine('hub').admission.snapshot().reserved.jobs).toBe(0);
    const board = await fleet.board();
    const orphans = new Map((board.orphans ?? []).map((orphan) => [orphan.jobId, orphan]));
    expect(orphans.get('result-job')).toMatchObject({
      serves: 'result',
      outcome: 'finished',
      logRef: started.logPath,
    });
    expect(orphans.get('dev-server')).toMatchObject({ serves: 'owner', outcome: 'stopped' });
    expect(board.machines.find((m) => m.isHub)?.recent[0]?.end).toEqual({
      kind: 'orphan-stopped',
      graceSeconds: Math.round(GRACE_MS / 1000),
    });
    fleet.close();
  });

  it('the old behaviour (negative control): the dev server keeps its slot and the result is lost', async () => {
    const { fleet, started, port, dir } = await run('pipe', { enabled: false });
    await pause(GRACE_MS + 2_000);
    await fleet.checkOps();
    expect(await answers(port)).toBe(true);
    expect(fleet.machine('hub').admission.snapshot().reserved.jobs).toBe(2);
    expect((await fleet.board()).orphans).toEqual([]);
    // The build wrote its answer into a pipe whose reader was dead: it is gone, and nothing kept it.
    expect(alive(started.resultPid)).toBe(false);
    expect(existsSync(join(dir, 'result-job.log'))).toBe(false);
    process.kill(-started.devPid, 'SIGKILL');
    fleet.close();
  });
});
