/**
 * The index's start-up storm (2026-12-01: 1,460 `knowledge-bases.index` jobs in 13 minutes after a start of 59
 * bases, the app's stalls going from every 2 minutes to every 30–40 s). In local mode on SQLite, the real `enqueue`
 * against the real jobs table:
 *
 *  - stagger  a start queues the bases' runs START_STAGGER_MS apart, never all at once;
 *  - wait     a request that keeps finding the slot taken comes back later each time (doubling, capped), not every
 *             10 s for as long as the other runs last;
 *  - dedupe   a fresh request for a base whose request already waits for a slot is that request (no second chain);
 *             another mode, or another base, is still queued.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testServer, type TestServer } from '../../../test/harness.ts';
import {
  INDEX_JOB,
  queueIndex,
  queueWait,
  runReindexAll,
  START_STAGGER_MS,
  WAIT_MAX_MS,
  WAIT_MS,
  waitMsOf,
} from './jobs.ts';

describe('the index jobs after a start', () => {
  let t: TestServer;
  let root: string;
  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'index-stagger-'));
    t = await testServer({ PROJECTS_ROOT: root });
  });
  afterAll(async () => {
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  const pending = async () =>
    (
      await sql<{ dedupe_key: string; run_at: string }>`
        select dedupe_key, run_at from jobs where type = ${INDEX_JOB} and status = 'pending' order by run_at`.execute(
        t.handle.db,
      )
    ).rows;
  const clear = async () => {
    await sql`delete from jobs where type = ${INDEX_JOB}`.execute(t.handle.db);
  };

  it('stagger: a start queues its bases’ runs START_STAGGER_MS apart', async () => {
    for (const name of ['One', 'Two', 'Three']) {
      const created = await t.request('POST', '/v1/code/projects', { body: { name, source: { kind: 'empty' } } });
      expect(created.statusCode).toBeLessThan(300);
    }
    await clear();
    const before = Date.now();
    const { projects } = await runReindexAll(t.built.services);
    expect(projects).toBe(3);
    const times = (await pending()).map((row) => new Date(row.run_at).getTime());
    expect(times).toHaveLength(3);
    // the first at once, the others later, each START_STAGGER_MS after the one before
    expect(times[0]).toBeLessThanOrEqual(Date.now());
    expect(times[2] ?? 0).toBeGreaterThanOrEqual(before + 2 * START_STAGGER_MS - 2_000);
    for (let i = 1; i < times.length; i += 1) {
      expect((times[i] ?? 0) - (times[i - 1] ?? 0)).toBeGreaterThanOrEqual(START_STAGGER_MS - 2_000);
    }
  });

  it('wait: each wait in a row lasts twice the one before, at most WAIT_MAX_MS', async () => {
    expect([1, 2, 3, 4].map(waitMsOf)).toEqual([WAIT_MS, 2 * WAIT_MS, 4 * WAIT_MS, 8 * WAIT_MS]);
    expect(waitMsOf(5)).toBe(WAIT_MAX_MS);
    expect(waitMsOf(1_000)).toBe(WAIT_MAX_MS);
    await clear();
    await queueWait(t.built.services, INDEX_JOB, { baseId: 'base-w', mode: 'changed', waited: 2 });
    const [row] = await pending();
    expect(row?.dedupe_key).toBe('index:base-w:changed:wait:1');
    expect(new Date(row?.run_at ?? 0).getTime()).toBeGreaterThanOrEqual(Date.now() + 4 * WAIT_MS - 2_000);
    // over the 9 minutes the storm lasted, one base waiting behind others asks this many times (it asked 54 times)
    let asked = 0;
    for (let waited = 1, at = 0; at < 9 * 60_000; waited += 1, asked += 1) at += waitMsOf(waited);
    expect(asked).toBeLessThanOrEqual(8);
  });

  it('dedupe: a fresh request for a base that already waits is that request', async () => {
    await clear();
    const services = t.built.services;
    await queueWait(services, INDEX_JOB, { baseId: 'base-d', mode: 'changed' });
    await queueIndex(services, 'base-d', 'changed');
    expect((await pending()).map((row) => row.dedupe_key)).toEqual(['index:base-d:changed:wait:1']);
    // control: another mode of the same base, and another base, are queued
    await queueIndex(services, 'base-d', 'full');
    await queueIndex(services, 'base-e', 'changed');
    expect((await pending()).map((row) => row.dedupe_key).sort()).toEqual(
      ['index:base-d:changed:wait:1', 'index:base-d:full', 'index:base-e:changed'].sort(),
    );
  });
});
