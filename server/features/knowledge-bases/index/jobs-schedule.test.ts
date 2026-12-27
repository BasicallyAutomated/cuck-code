/**
 * The index's background jobs keep going (A5.65). The queue's dedupe index holds a RUNNING job's key, so a job that
 * queues its own next run under its own key queues nothing: the embedding pass did exactly that (`embed:<base>` for
 * every run), so a large project got one 25 s run of vectors (~3,000 chunks of AutoHUB's 91,000) per trigger and
 * waited for the next start. In local mode on SQLite, the real `enqueue` against the real jobs table:
 *
 *  - control       the old continuation (`queueEmbed` from inside the running job) is dropped;
 *  - continuation  `queueEmbedContinuation` names the next run, pass after pass;
 *  - wait          a job that found no free slot comes back under the wait key it does not hold (they alternate), so
 *                  a request waiting behind another project's run is never lost;
 *  - pass          a continuation that waits keeps its pass in its key: a fresh full request for the same base waiting
 *                  at the same time is a second job, never merged with it (the merge restarted the pass).
 */
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testServer, type TestServer } from '../../../test/harness.ts';
import { EMBED_JOB, INDEX_JOB, queueEmbed, queueEmbedContinuation, queueWait, WAIT_MS } from './jobs.ts';

describe('the index jobs queue their next run', () => {
  let t: TestServer;
  beforeAll(async () => {
    t = await testServer();
  });
  afterAll(async () => {
    await t.close();
  });

  const pending = async (type: string) =>
    (
      await sql<{ dedupe_key: string; payload: unknown; run_at: string }>`
        select dedupe_key, payload, run_at from jobs where type = ${type} and status = 'pending' order by created_at`.execute(
        t.handle.db,
      )
    ).rows;
  /** The worker's claim, as far as the dedupe index sees it: every pending row of `type` becomes running. */
  const claimAll = async (type: string) => {
    await sql`update jobs set status = 'running', locked_at = now() where type = ${type} and status = 'pending'`.execute(
      t.handle.db,
    );
  };

  it('control: queueing under the running job’s own key is dropped', async () => {
    const services = t.built.services;
    await queueEmbed(services, 'base-a');
    await claimAll(EMBED_JOB);
    await queueEmbed(services, 'base-a'); // the old continuation
    expect(await pending(EMBED_JOB)).toEqual([]);
  });

  it('continuation: each run queues the next under a key of its own', async () => {
    const services = t.built.services;
    await queueEmbedContinuation(services, { baseId: 'base-a' }); // from the running `embed:base-a`
    expect((await pending(EMBED_JOB)).map((row) => row.dedupe_key)).toEqual(['embed:base-a:run:1']);
    await claimAll(EMBED_JOB);
    await queueEmbedContinuation(services, { baseId: 'base-a', run: 1 });
    const next = await pending(EMBED_JOB);
    expect(next.map((row) => row.dedupe_key)).toEqual(['embed:base-a:run:2']);
    expect(next[0]?.payload).toEqual({ baseId: 'base-a', run: 2 });
  });

  it('wait: a request with no free slot comes back later under the other wait key', async () => {
    const services = t.built.services;
    await queueWait(services, INDEX_JOB, { baseId: 'base-b', mode: 'changed' });
    const first = await pending(INDEX_JOB);
    expect(first.map((row) => row.dedupe_key)).toEqual(['index:base-b:changed:wait:1']);
    expect(new Date(first[0]?.run_at ?? 0).getTime()).toBeGreaterThanOrEqual(Date.now() + WAIT_MS - 2_000);
    await claimAll(INDEX_JOB);
    // the waiting job runs, finds the slot still taken, and waits again: under `wait:0`, not its own `wait:1`
    await queueWait(services, INDEX_JOB, { baseId: 'base-b', mode: 'changed', waited: 1 });
    expect((await pending(INDEX_JOB)).map((row) => row.dedupe_key)).toEqual(['index:base-b:changed:wait:0']);
  });

  it('pass: a waiting continuation and a waiting fresh request are two jobs', async () => {
    const services = t.built.services;
    const pass = '2026-11-24T19:00:00.000Z';
    await queueWait(services, INDEX_JOB, { baseId: 'base-c', mode: 'full' });
    await queueWait(services, INDEX_JOB, { baseId: 'base-c', mode: 'full', passStartedAt: pass });
    const keys = (await pending(INDEX_JOB)).map((row) => row.dedupe_key).filter((key) => key.includes('base-c'));
    expect(keys.sort()).toEqual([`index:base-c:full:pass:${pass}:wait:1`, 'index:base-c:full:wait:1'].sort());
  });
});
