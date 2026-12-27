/**
 * The supervisor in LOCAL mode (L.6; SQLite, the app's one person): thresholds save per project and layer over the
 * app's, a queued run that waits past `queueStuckMinutes` is found and acted on once per escalation, and a session's
 * snapshot reads its streamed events (text on both dialects: the old hosted database casts them, SQLite's JSON operators read them)
 * and its latest event time (an aggregate SQLite answers as text). The old hosted build's checks and mutants are
 * ./verify-supervisor.test.ts's.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CodeSession, CodeSupervisorStatus } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID } from '../auth/local.ts';
import { LOCAL_MODULES } from '../index.ts';
import { workQueueOf } from '../work-queue/state.ts';
import { queueHarness } from '../work-queue/verify-queue.test-support.ts';
import { supervise } from './service.ts';
import { sessionSnapshot } from './snapshot.ts';
import { thresholdsFor } from './thresholds.ts';

const TOKEN = randomBytes(24).toString('hex');
const MINUTE = 60_000;

describe('the supervisor (local mode, sqlite)', () => {
  let t: TestServer;
  let root: string;
  let projectId: string;

  const call = async <T>(method: string, url: string, body?: unknown) => {
    const response = await t.request(method, url, { token: TOKEN, ...(body === undefined ? {} : { body }) });
    if (response.statusCode !== 200)
      throw new Error(`${method} ${url}: ${String(response.statusCode)} ${response.body}`);
    return response.json<T>();
  };

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-supervisor-local-'));
    t = await testServer({ LOCAL_TOKEN: TOKEN, PROJECTS_ROOT: root }, [
      ...LOCAL_MODULES,
      queueHarness({ options: { concurrency: 0 } }),
    ]);
    projectId = (await call<{ id: string }>('POST', '/v1/code/projects', { name: 'Watch', source: { kind: 'empty' } }))
      .id;
  });
  afterAll(async () => {
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  it('saves project thresholds over the app’s', async () => {
    await call('PUT', `/v1/code/projects/${projectId}/supervisor/thresholds`, {
      scope: 'organization',
      thresholds: { queueStuckMinutes: 30 },
    });
    const status = await call<CodeSupervisorStatus>('PUT', `/v1/code/projects/${projectId}/supervisor/thresholds`, {
      scope: 'project',
      thresholds: { queueStuckMinutes: 5 },
    });
    expect(status.thresholds.organization.queueStuckMinutes).toBe(30);
    expect(status.thresholds.project.queueStuckMinutes).toBe(5);
    expect(status.thresholds.effective.queueStuckMinutes).toBe(5);
    expect(status.canEditProject && status.canEditOrganization).toBe(true);
  });

  it('finds a queued run that waits too long and acts on it', async () => {
    const run = await workQueueOf(t.built.services).queue.enqueue({
      owner: { userId: LOCAL_USER_ID, orgId: LOCAL_ORG_ID },
      projectId,
      work: { kind: 'subagent', sessionId: randomUUID(), parentSessionId: randomUUID() },
      ledger: { kind: 'project', projectId },
      budget: { maxCostUsd: null, maxWallMs: null },
    });
    await sql`update work_runs set enqueued_at = ${new Date(t.now().getTime() - 20 * MINUTE)} where id = ${run.id}`.execute(
      t.handle.db,
    );
    const pass = await supervise(t.built.services);
    const step = pass.steps.find((taken) => taken.key === `run:${run.id}`);
    expect(step?.signal.kind).toBe('queue_stuck');
    const again = await supervise(t.built.services);
    expect(
      again.steps.some((taken) => taken.key === `run:${run.id}`),
      'once per escalation',
    ).toBe(false);
    const status = await call<CodeSupervisorStatus>('GET', `/v1/code/projects/${projectId}/supervisor`);
    expect(status.targets.find((target) => target.key === `run:${run.id}`)?.signal).toBe('queue_stuck');
    expect(status.events.length).toBeGreaterThan(0);
  });

  it("reads a session's streamed events and its last event time", async () => {
    const session = await call<CodeSession>('POST', `/v1/code/projects/${projectId}/sessions`, {
      toolHost: 'server',
      permissionMode: 'ask',
    });
    const at = new Date(t.now().getTime() - 3 * MINUTE);
    // The turn that runs now (the loop window reads only the running turn's steps: ./running-turn-window.test.ts).
    const turnId = randomUUID();
    await sql`insert into agent_turns (id, session_id, user_id, status, turn, started_at, updated_at)
      values (${turnId}, ${session.id}, ${LOCAL_USER_ID}, ${'running'}, ${JSON.stringify({ id: turnId, input: 'Watch' })},
        ${new Date(t.now().getTime() - 5 * MINUTE)}, ${at})`.execute(t.handle.db);
    const event = (seq: number, body: unknown) =>
      sql`insert into agent_turn_events (run_key, session_id, seq, user_id, event, created_at)
        values (${'k'}, ${session.id}, ${seq}, ${LOCAL_USER_ID}, ${JSON.stringify(body)}, ${at})`.execute(t.handle.db);
    await event(1, { type: 'text.delta', delta: 'hi' });
    for (let seq = 2; seq <= 4; seq += 1) {
      await event(seq, { type: 'step', step: { kind: 'tool', call: { name: 'read_file', input: { path: 'a.ts' } } } });
    }
    const thresholds = (await thresholdsFor(t.handle.db, LOCAL_ORG_ID, projectId)).effective;
    const snapshot = await sessionSnapshot(
      t.built.services,
      {
        id: session.id,
        user_id: LOCAL_USER_ID,
        org_id: LOCAL_ORG_ID,
        project_id: projectId,
        parent_id: null,
        title: 'Watched',
        status: 'running',
      },
      thresholds,
    );
    expect(snapshot.lastEventAt).toBe(at.getTime());
    expect(snapshot.toolSteps.map((step) => step.name)).toEqual(['read_file', 'read_file', 'read_file']);
    expect(snapshot.progressAllTime).toBeGreaterThan(0);
  });
});
