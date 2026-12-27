/**
 * The fleet's job history (A4b.11; moved from the archived quotas observer, L.11) in LOCAL mode on SQLite: the
 * cost reports' own table (server/features/cost-reports/migrations) gets one row per job a machine ran, from its
 * admission to its last sighting, and the cost report reads those minutes. Negative controls: a job seen on two
 * readings is still one row, and a job that is gone ends at its LAST sighting, never at the reading that missed it.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fleetMinutesDb } from '../../core/fleet-minutes.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_MODULES } from '../index.ts';
import type { RunningJob } from './admission.ts';
import { FleetRunHistory } from './run-history.ts';

describe('the fleet job history (local mode, sqlite)', () => {
  let t: TestServer;
  beforeAll(async () => {
    t = await testServer({ LOCAL_TOKEN: 'run-history-token-0123456789abcdef0123456789' }, LOCAL_MODULES);
  });
  afterAll(async () => t.close());

  it('records a job from its admission, follows it, and ends it at its last sighting', async () => {
    let clock = new Date('2026-11-18T10:00:00Z');
    const admittedAt = new Date('2026-11-18T09:58:00Z');
    const job: RunningJob = {
      id: `job-${randomUUID()}`,
      label: 'tests',
      request: { memoryBytes: 1024 ** 3, cores: 2 },
      priority: 'background',
      projectId: null,
      sessionId: 'session-1',
      admittedAt,
    };
    let jobs: readonly RunningJob[] = [job];
    const history = new FleetRunHistory({
      db: t.handle.db,
      now: () => clock,
      source: { running: () => [{ machineId: 'this-machine', jobs }] },
    });
    await history.observe();
    clock = new Date('2026-11-18T10:01:00Z');
    await history.observe();
    const rows = () =>
      fleetMinutesDb(t.handle.db).selectFrom('fleet_job_runs').selectAll().where('job_id', '=', job.id).execute();
    const running = await rows();
    expect(running).toHaveLength(1);
    expect(new Date(running[0]?.admitted_at ?? 0).getTime()).toBe(admittedAt.getTime());
    expect(new Date(running[0]?.seen_at ?? 0).getTime()).toBe(new Date('2026-11-18T10:01:00Z').getTime());
    expect(running[0]?.ended_at ?? null).toBeNull();
    expect(running[0]?.session_id).toBe('session-1');
    // The job is gone at the next reading: it ends where it was last seen running.
    jobs = [];
    clock = new Date('2026-11-18T10:02:00Z');
    await history.observe();
    const ended = await rows();
    expect(ended).toHaveLength(1);
    expect(new Date(ended[0]?.ended_at ?? 0).getTime()).toBe(new Date('2026-11-18T10:01:00Z').getTime());
  });
});
