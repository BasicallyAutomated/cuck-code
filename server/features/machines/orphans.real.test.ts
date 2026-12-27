/**
 * A3.27, orphaned work across a hub restart, with real processes and the real database: a session's job is placed
 * through the session wiring's own placement (../lanes/tool-ports.ts › `ownedPlacement` with `sessionJobOwner`), so
 * its `JobSpec.owner` is the session's lease, serving a result. The owning session (a real process,
 * ../fleet/testing/orphan-owner.ts) runs the job with its output in a stored log, beats its lease, and is killed with
 * SIGKILL mid-run. The fleet records the orphan; then the HUB RESTARTS (the fleet closed, a new one started on the
 * same database) before anyone re-attaches. After the restart:
 *   - the board still lists the orphan (`finishing`, with its stored log);
 *   - the job finished while the hub was down, and its result is readable from the stored log the record names;
 *   - a new owner re-attaches it, and a second restart remembers that too.
 * Mutant: the in-memory store (no `machine_job_orphans`) — after the restart there is no record and nothing to re-attach.
 *
 * (A real Code session setting that owner on a job it placed is checked in ../sessions/verify-session-tests.test.ts.)
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readStoredLog } from '../../../packages/tool-host/src/node/stored-log.ts';

import { testDatabase, type TestDatabase } from '../fleet/testing/database.ts';
import type { HostStats } from '../fleet/host.ts';
import type { OrphanStore } from '../fleet/orphans.ts';
import { FleetPlacement } from '../fleet/placement.ts';
import type { FleetTables } from '../fleet/repo.ts';
import type { FleetScheduleTables } from '../fleet/schedules-repo.ts';
import { FleetService } from '../fleet/service.ts';
import { ownedPlacement, sessionJobOwner, sessionLeaseId } from '../lanes/tool-ports.ts';
import { orphanStore, type OrphanTables } from './orphans.ts';

const GIB = 1024 ** 3;
const HUB: HostStats = { totalBytes: 64 * GIB, availableBytes: 40 * GIB, someAvg10: 0, fullAvg10: 0, cores: 16 };
const OWNER = fileURLToPath(new URL('../fleet/testing/orphan-owner.ts', import.meta.url));
const SESSION = 'session-restart-1';
const LEASE = sessionLeaseId(SESSION);
const JOB = 'result-job';

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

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

describe(`orphaned work survives a hub restart`, () => {
  let tdb: TestDatabase;
  const pids: number[] = [];
  const dirs: string[] = [];
  beforeAll(async () => {
    tdb = await testDatabase();
  });
  afterAll(async () => {
    for (const pid of pids) {
      try {
        process.kill(-pid, 'SIGKILL');
      } catch {
        // Gone.
      }
    }
    for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
    await tdb.close();
  });

  async function hub(store: OrphanStore | undefined): Promise<FleetService> {
    const fleet = new FleetService({
      db: tdb.db.$extendTables<FleetTables & FleetScheduleTables>(),
      now: () => new Date(),
      hubStats: () => Promise.resolve(HUB),
      timers: false,
      heartbeatTtlMs: 400,
      orphanGraceMs: 800,
      ...(store === undefined ? {} : { orphanStore: store }),
    });
    await fleet.start();
    await fleet.setReservation('hub', { memoryBytes: 16 * GIB, cores: 8, maxJobs: 2 }, 'test');
    return fleet;
  }

  /** The owner starts its job, the fleet holds it (owned through the session wiring), and the owner is killed. */
  async function orphanedBy(fleet: FleetService): Promise<{ readonly dir: string; readonly logPath: string }> {
    const dir = mkdtempSync(join(tmpdir(), 'cc-orphans-restart-'));
    dirs.push(dir);
    const owner: ChildProcess = spawn(process.execPath, [OWNER, 'stored', dir, String(await freePort())], {
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    const stdout = owner.stdout;
    if (stdout === null) throw new Error('no stdout');
    const started = await new Promise<{ resultPid: number; devPid: number; logPath: string }>((resolve, reject) => {
      let resolved = false;
      createInterface({ input: stdout }).on('line', (line) => {
        if (line === 'beat') {
          fleet.heartbeats.beat(LEASE);
          return;
        }
        if (resolved) return;
        resolved = true;
        resolve(JSON.parse(line) as { resultPid: number; devPid: number; logPath: string });
      });
      owner.once('exit', () => {
        if (!resolved) reject(new Error('the owner exited before it started its job'));
      });
    });
    pids.push(started.resultPid, started.devPid);
    // The session wiring's placement: the job is owned by the session's lease, with the stored log it writes to.
    const placement = ownedPlacement(
      new FleetPlacement(fleet, { userId: 'system:tests', fleetAdmin: true }, () => JOB),
      (request) => sessionJobOwner(request, started.logPath),
    );
    const ticket = await placement.place(
      {
        kind: 'test',
        ledger: { kind: 'session', projectId: 'p1', sessionId: SESSION },
        resources: { memoryBytes: GIB, cpus: 1, gpu: false },
        machineId: null,
        label: 'tests · restart',
      },
      new AbortController().signal,
    );
    expect(ticket.status).toEqual({ state: 'placed', machineId: 'hub' });
    const held = fleet
      .machine('hub')
      .admission.snapshot()
      .running.find((job) => job.id === JOB);
    expect(held?.owner).toEqual({ leaseId: LEASE, serves: 'result', logRef: started.logPath });
    await pause(300);
    owner.kill('SIGKILL');
    const deadline = Date.now() + 5_000;
    while (Date.now() < deadline && fleet.orphans.record(JOB)?.outcome !== 'finishing') {
      await fleet.checkOps();
      await pause(100);
    }
    expect(fleet.orphans.record(JOB)?.outcome).toBe('finishing');
    await fleet.orphans.flushed();
    return { dir, logPath: started.logPath };
  }

  async function exited(dir: string): Promise<void> {
    const deadline = Date.now() + 6_000;
    while (Date.now() < deadline && (await readStoredLog(dir, JOB)).state !== 'exited') await pause(100);
  }

  const clearStore = () => tdb.db.$extendTables<OrphanTables>().deleteFrom('machine_job_orphans').execute();

  it('the orphan record and its result outlive the restart; the re-attach is remembered too', async () => {
    await clearStore();
    const store = orphanStore(tdb.db.$extendTables<OrphanTables>());
    const first = await hub(store);
    const { dir, logPath } = await orphanedBy(first);
    // The hub goes down before anyone re-attached; the job runs on (it was started detached, its output in a file).
    first.close();
    await exited(dir);

    const second = await hub(store);
    const listed = ((await second.board()).orphans ?? []).find((orphan) => orphan.jobId === JOB);
    expect(listed).toMatchObject({ serves: 'result', outcome: 'finishing', logRef: logPath });
    const record = second.reattach(JOB, sessionLeaseId('session-restart-2'));
    expect(record?.logRef).toBe(logPath);
    expect(record?.outcome).toBe('reattached');
    const result = await readStoredLog(dir, JOB);
    expect(result).toMatchObject({ state: 'exited', exitCode: 0 });
    expect(result.text).toContain('result: 42');
    await second.orphans.flushed();
    second.close();

    const third = await hub(store);
    expect(((await third.board()).orphans ?? []).find((orphan) => orphan.jobId === JOB)).toMatchObject({
      outcome: 'reattached',
      logRef: logPath,
    });
    third.close();
  }, 30_000);

  it('MUTANT: the in-memory store — after the restart there is no record and nothing to re-attach', async () => {
    await clearStore();
    const first = await hub(undefined);
    const { dir } = await orphanedBy(first);
    first.close();
    await exited(dir);
    const second = await hub(undefined);
    expect((await second.board()).orphans ?? []).toEqual([]);
    expect(second.reattach(JOB, sessionLeaseId('session-restart-2'))).toBeNull();
    second.close();
  }, 30_000);
});
