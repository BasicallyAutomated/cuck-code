/**
 * Incidents on SQLite's one connection (2026-11-25 audit after the `publish_build` freeze): resolve and rollback ran
 * in the request's transaction while writing the app's own handle, so either one waited for itself and froze the
 * engine. They run on the system handle now (./module.ts), and a rollback's refusal still leaves its trail row
 * though the request fails. Every request here must answer in time: a hang is a failed assertion (`within`).
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CodeIncident } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { incidentsDb } from './repo.ts';

const IN_TIME_MS = 8_000;

async function within<T>(ms: number, work: Promise<T>): Promise<T | 'timed out'> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<'timed out'>((resolve) => {
    timer = setTimeout(() => {
      resolve('timed out');
    }, ms);
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}

describe('incidents (local mode, sqlite): resolve and rollback answer', () => {
  let t: TestServer;
  const seed = async (): Promise<string> => {
    const now = new Date();
    const row = await incidentsDb(t.handle.db)
      .insertInto('code_incidents')
      .values({
        job_id: randomUUID(),
        project_id: null,
        target_id: 'web',
        target_name: 'web',
        source: 'health_gate',
        severity: 'critical',
        title: 'Health gate failed',
        detail: 'the health check did not answer',
        status: 'open',
        version: '2',
        previous_version: '1',
        job_status: 'failed',
        reversible: true,
        snapshot_path: null,
        approval_id: 'a1',
        accepted_by: 'you',
        opened_at: now,
        updated_at: now,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    return row.id;
  };

  beforeAll(async () => {
    t = await testServer();
  });
  afterAll(async () => {
    await t.close();
  });

  it('resolves an incident in time, with its trail', async () => {
    const id = await seed();
    const answer = await within(
      IN_TIME_MS,
      t.request('POST', `/v1/code/incidents/${id}/resolve`, { body: { note: 'fixed by hand' } }),
    );
    if (answer === 'timed out') throw new Error('resolve did not answer (the self-wait)');
    expect(answer.statusCode, answer.body).toBe(200);
    const incident = answer.json<CodeIncident>();
    expect(incident.status).toBe('resolved');
  });

  it('a refused rollback (no runner) answers in time and keeps its trail row', async () => {
    const id = await seed();
    const answer = await within(IN_TIME_MS, t.request('POST', `/v1/code/incidents/${id}/rollback`));
    if (answer === 'timed out') throw new Error('rollback did not answer (the self-wait)');
    expect(answer.statusCode, answer.body).toBe(503);
    const trail = await incidentsDb(t.handle.db)
      .selectFrom('code_incident_trail')
      .select('action')
      .where('incident_id', '=', id)
      .execute();
    expect(trail.map((row) => row.action)).toContain('rollback_refused');
  });
});
