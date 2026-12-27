/**
 * The supervisor's turns wait for the session they go to (found 2026-11-29 on apphost, one session: its nudge
 * was queued while the turn ran and failed 6 ms later, "This session is already answering."; its restart stopped the
 * live turn and queued "Continue from where you stopped…", which failed 8 ms later the same way, the stop not finished
 * yet, and the session was left stopped with its work lost). The real queue, its real worker and the real reply, on
 * a scripted model; the turn they wait on is a live turn that takes its time to end:
 *
 *  - restart: the continue turn runs once the stopped turn has ended, and finishes (the negative control: failed,
 *    "already answering");
 *  - nudge: the status check waits in the queue while the session answers, never failed and never dropped, and runs
 *    once the turn ends.
 */
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { ModelPort } from '@cuckcode/agent-runtime';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createMemoryToolHost } from '../../../packages/tool-host/src/memory/index.ts';
import { LOCAL_ORG_ID } from '../../core/auth/principal.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { setSessionHosting } from '../sessions/hosting.ts';
import { liveTurnsOf } from '../sessions/live.ts';
import type { SessionTables } from '../sessions/store.ts';
import { workQueueDb } from '../work-queue/repo.ts';
import type { TargetSnapshot } from './checks.ts';
import { serverEffects } from './effects.ts';

const model: ModelPort = {
  async *stream() {
    await new Promise((resolve) => setTimeout(resolve, 5));
    yield { type: 'text.delta', text: 'Done.' };
    yield {
      type: 'done',
      stopReason: 'end_turn',
      modelId: 'scripted',
      tier: 'standard',
      usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 },
      hops: [],
    };
  },
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('the supervisor’s turns wait for the session’s running turn', () => {
  let t: TestServer;
  let root: string;
  let projectId: string;

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-supervisor-answering-'));
    t = await testServer({ PROJECTS_ROOT: root });
    await t.request('GET', '/health');
    const host = createMemoryToolHost({ files: {} });
    setSessionHosting(t.built.services, {
      model: () => model,
      toolHost: () => Promise.resolve({ host, dispose: () => Promise.resolve() }),
    });
    const project = await t.request('POST', '/v1/code/projects', { body: { name: 'Wait', source: { kind: 'empty' } } });
    projectId = project.json<{ id: string }>().id;
  });
  afterAll(async () => {
    setSessionHosting(t.built.services, null);
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  /** A session answering a reply now: a live turn of its own that ends only when `finish` is called. */
  async function answering() {
    const made = await t.request('POST', `/v1/code/projects/${projectId}/sessions`, {
      body: { toolHost: 'server', permissionMode: 'acceptEdits' },
    });
    const sessionId = made.json<{ id: string }>().id;
    const runKey = `run-${randomUUID()}`;
    const live = liveTurnsOf(t.built.services);
    const controller = live.open(runKey, sessionId, { userId: t.local.userId, orgId: LOCAL_ORG_ID });
    const ended = { at: 0 };
    const finish = () => {
      ended.at = Date.now();
      live.end(runKey);
    };
    const snapshot: TargetSnapshot = {
      key: `session:${sessionId}`,
      target: { kind: 'session', sessionId },
      owner: { userId: t.local.userId, orgId: LOCAL_ORG_ID },
      projectId,
      sessionId,
      title: 'The answering session',
      goal: 'Write the report',
      running: true,
      lastEventAt: t.now().getTime(),
      toolSteps: [],
      prompts: [],
      windowSpendUsd: 0,
      progressInWindow: 0,
      progressAllTime: 0,
      queuedSince: null,
      modelId: null,
      tier: null,
    };
    return { sessionId, controller, finish, ended, snapshot };
  }

  const runOf = (dedupeKey: string) =>
    workQueueDb(t.built.services.db)
      .selectFrom('work_runs')
      .select(['state', 'error'])
      .where('dedupe_key', '=', dedupeKey)
      .executeTakeFirstOrThrow();

  async function settled(dedupeKey: string) {
    for (let i = 0; i < 300; i += 1) {
      const run = await runOf(dedupeKey);
      if (run.state === 'done' || run.state === 'failed') return run;
      await sleep(50);
    }
    throw new Error(`the run ${dedupeKey} did not settle`);
  }

  /** The session's saved turns whose input starts with `start`. */
  const turnsStarting = async (sessionId: string, start: string) =>
    (
      await t.built.services.db
        .$extendTables<SessionTables>()
        .selectFrom('agent_turns')
        .select(['status', 'started_at', 'turn'])
        .where('session_id', '=', sessionId)
        .execute()
    ).filter((row) => {
      const turn = (typeof row.turn === 'string' ? JSON.parse(row.turn) : row.turn) as { input?: string };
      return turn.input?.startsWith(start) === true;
    });

  it('restart: the continue turn runs once the stopped turn has ended, and finishes', async () => {
    const s = await answering();
    // The engine takes its time to stop (Claude Code's process is killed, its run cleaned up).
    s.controller.signal.addEventListener('abort', () => setTimeout(s.finish, 400), { once: true });
    const eventId = randomUUID();
    const action = await serverEffects(t.built.services).restart({
      snapshot: s.snapshot,
      eventId,
      evidence: 'the same Edit call 5 times in the last 30 steps',
      attentionId: randomUUID(),
    });
    expect(action?.kind).toBe('restart_from_checkpoint');
    expect(s.controller.signal.aborted, 'the live turn was stopped').toBe(true);
    const run = await settled(`supervisor:restart:${eventId}`);
    expect(run.error, 'never "This session is already answering."').toBeNull();
    expect(run.state).toBe('done');
    // The restart's turn opens as the supervisor's status check with its reason (2026-12-20), never as the
    // person's message sent again.
    const [continued] = await turnsStarting(
      s.sessionId,
      'Status check from the supervisor: the same Edit call 5 times in the last 30 steps. It stopped this reply and started it again.',
    );
    expect(continued?.status).toBe('done');
    expect(continued?.started_at.getTime() ?? 0, 'after the stopped turn ended').toBeGreaterThanOrEqual(s.ended.at);
  });

  it('nudge: the status check waits while the session answers, then runs after the turn', async () => {
    const s = await answering();
    const eventId = randomUUID();
    const action = await serverEffects(t.built.services).nudge({
      snapshot: s.snapshot,
      eventId,
      evidence: 'no events for 12 minutes while running',
      attentionId: randomUUID(),
    });
    expect(action?.kind).toBe('nudge');
    // Past two of the worker's polls, the session still answering: the nudge waits, unclaimed and unfailed.
    await sleep(2_500);
    expect(await runOf(`supervisor:nudge:${eventId}`)).toEqual({ state: 'queued', error: null });
    s.finish();
    const run = await settled(`supervisor:nudge:${eventId}`);
    expect(run).toEqual({ state: 'done', error: null });
    const [nudged] = await turnsStarting(s.sessionId, 'Status check from the supervisor');
    expect(nudged?.status).toBe('done');
    expect(nudged?.started_at.getTime() ?? 0).toBeGreaterThanOrEqual(s.ended.at);
  });
});
