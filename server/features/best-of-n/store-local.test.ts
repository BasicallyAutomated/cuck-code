/**
 * Best-of-N's store in LOCAL mode (L.7, A5.9), on SQLite with the local app's modules and its one person: a run and
 * its attempts round-trip (money as numbers, the verdict as an object), a write is a compare-and-swap on `version`
 * (a stale one loses), and a second OPEN run of the same task is refused by the partial unique index (named as such on
 * SQLite too), while a closed run of it does not block a new one. The rounds on real sessions are ./best-of-n.test.ts
 * on the old hosted database.
 */
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID } from '../auth/local.ts';
import { LOCAL_MODULES } from '../index.ts';
import { DbBestOfNStore } from './store-db.ts';
import { BestOfNError, type BestOfNRun } from './types.ts';

const TOKEN = 'local-best-of-n-token-0123456789abcdef0123';

describe('best-of-n store (local mode, sqlite)', () => {
  let t: TestServer;
  let root: string;
  let projectId = '';
  let store: DbBestOfNStore;

  const runOf = (taskId: string): BestOfNRun => ({
    id: randomUUID(),
    projectId,
    task: { id: taskId, title: 'A task', instructions: 'Do it.' },
    reason: 'hard',
    base: 'main',
    mode: 'acceptEdits',
    openedBy: null,
    attempts: [
      {
        id: randomUUID(),
        approach: { label: 'first', model: 'anthropic/claude-sonnet-5-5', instructions: 'one way' },
        laneId: 'lane-1',
        branch: `bon/${taskId}/1`,
        sessionId: null,
        status: 'passed',
        spentUsd: 0.125,
        verdict: { agrees: true, reasons: ['tests pass'], commit: 'abc123', at: 5 },
        finishedAt: 10,
      },
    ],
    status: 'running',
    pickedAttemptId: null,
    pickedBy: null,
    pickedAt: null,
    capUsd: 2.5,
    maxAttempts: 3,
    cleanupAt: null,
    cleanedAt: null,
    createdAt: Date.now(),
    version: 0,
  });

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-bon-local-'));
    t = await testServer({ LOCAL_TOKEN: TOKEN, PROJECTS_ROOT: root }, LOCAL_MODULES);
    const created = await t.request('POST', '/v1/code/projects', {
      token: TOKEN,
      body: { name: 'BoN', source: { kind: 'empty' } },
    });
    projectId = created.json<{ id: string }>().id;
    store = new DbBestOfNStore(t.built.services, { userId: LOCAL_USER_ID, orgId: LOCAL_ORG_ID });
  }, 60_000);
  afterAll(async () => {
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  it('round-trips a run and its attempts', async () => {
    const run = runOf('t-round');
    await store.insert(run);
    const read = await store.get(run.id);
    expect(read).toMatchObject({ capUsd: 2.5, maxAttempts: 3, status: 'running', version: 0 });
    expect(read?.attempts[0]).toMatchObject({ spentUsd: 0.125, verdict: run.attempts[0]?.verdict, finishedAt: 10 });
    expect((await store.listByProject(projectId)).map((one) => one.id)).toContain(run.id);
  });

  it('a write is a compare-and-swap on version', async () => {
    const run = runOf('t-cas');
    await store.insert(run);
    expect(await store.replace({ ...run, status: 'awaiting_pick' }, 0)).toBe(true);
    expect(await store.replace({ ...run, status: 'running' }, 0), 'a stale write loses').toBe(false);
    expect((await store.get(run.id))?.status).toBe('awaiting_pick');
  });

  it('one open run per task: a second is refused; a closed one blocks nothing', async () => {
    const open = runOf('t-open');
    await store.insert(open);
    await expect(store.insert(runOf('t-open'))).rejects.toBeInstanceOf(BestOfNError);
    const attemptId = open.attempts[0]?.id ?? '';
    expect(
      await store.replace(
        { ...open, status: 'closed', pickedAttemptId: attemptId, pickedBy: LOCAL_USER_ID, pickedAt: 20 },
        0,
      ),
    ).toBe(true);
    await expect(store.insert({ ...runOf('t-open'), attempts: [] })).resolves.toBeUndefined();
  });
});
