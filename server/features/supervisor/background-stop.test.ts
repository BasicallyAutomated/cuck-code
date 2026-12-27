/**
 * While a session's engine runs background agents of its own, the supervisor never stops its turn (found 2026-11-29
 * on apphost: a `looping` signal climbed to restart_from_checkpoint, the live turn was stopped and its nine-lane
 * workflow died with it). The real pass, the real effects and a live turn: a rung that would stop the turn goes to the
 * person (`reassign`, an inbox item and a notification) and the turn keeps running. Negative control: the same
 * session with no background work is restarted, its turn stopped.
 */
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LOCAL_ORG_ID } from '../../core/auth/principal.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { liveTurnsOf } from '../sessions/live.ts';
import { workQueueOf } from '../work-queue/state.ts';
import type { TargetSnapshot } from './checks.ts';
import { supervisorDb } from './repo.ts';
import { DEFAULT_THRESHOLDS } from './rules.ts';
import { superviseTarget } from './service.ts';

const MINUTE = 60_000;

describe('the supervisor and a turn whose background agents are at work', () => {
  let t: TestServer;
  let root: string;
  let projectId: string;

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-supervisor-background-'));
    t = await testServer({ PROJECTS_ROOT: root });
    await t.request('GET', '/health');
    // A restart queues a "continue" turn: nothing here runs it (the turn is what this test watches, not its answer).
    await workQueueOf(t.built.services).runner?.stop();
    const project = await t.request('POST', '/v1/code/projects', {
      body: { name: 'Lanes', source: { kind: 'empty' } },
    });
    projectId = project.json<{ id: string }>().id;
  });
  afterAll(async () => {
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  /** A session whose live turn repeats its own call (looping), its ladder at the nudge taken six minutes ago. */
  async function loopingSession(background: boolean) {
    const services = t.built.services;
    const made = await t.request('POST', `/v1/code/projects/${projectId}/sessions`, {
      body: { toolHost: 'server', permissionMode: 'acceptEdits' },
    });
    const sessionId = made.json<{ id: string }>().id;
    const live = liveTurnsOf(services);
    const runKey = `run-${randomUUID()}`;
    const controller = live.open(runKey, sessionId, { userId: t.local.userId, orgId: LOCAL_ORG_ID });
    const now = t.now().getTime();
    if (background) live.setBackground(sessionId, true, now - 3 * MINUTE);
    const key = `session:${sessionId}`;
    await supervisorDb(services.db)
      .insertInto('supervisor_targets')
      .values({
        target_key: key,
        user_id: t.local.userId,
        org_id: LOCAL_ORG_ID,
        project_id: projectId,
        session_id: sessionId,
        target: JSON.stringify({ kind: 'session', sessionId }),
        signal: 'looping',
        last_action: 'nudge',
        last_action_at: new Date(now - 6 * MINUTE),
        health: 'amber',
        judged_at: null,
        model_override: null,
        hold_attention_id: null,
        updated_at: new Date(now - 6 * MINUTE),
      })
      .execute();
    const snapshot: TargetSnapshot = {
      key,
      target: { kind: 'session', sessionId },
      owner: { userId: t.local.userId, orgId: LOCAL_ORG_ID },
      projectId,
      sessionId,
      title: 'The lanes session',
      goal: 'Build the nine lanes',
      running: true,
      lastEventAt: now,
      waitingOnPerson: false,
      backgroundSince: live.backgroundSince(sessionId),
      toolSteps: Array.from({ length: 5 }, () => ({
        name: 'Bash',
        key: '{"target":"ls"}',
        error: null,
        by: null,
        at: now,
      })),
      prompts: [],
      windowSpendUsd: 0,
      progressInWindow: 1,
      progressAllTime: 1,
      queuedSince: null,
      modelId: null,
      tier: null,
    };
    return { sessionId, runKey, controller, snapshot };
  }

  it('hands the session to its person instead of stopping it, and the turn keeps running', async () => {
    const s = await loopingSession(true);
    try {
      const step = await superviseTarget(t.built.services, s.snapshot, DEFAULT_THRESHOLDS);
      expect(step?.signal.kind, 'the loop is still seen').toBe('looping');
      expect(step?.action.kind, 'the person is told, nothing is stopped').toBe('reassign');
      expect(s.controller.signal.aborted, 'the turn and its background agents keep running').toBe(false);
      expect(liveTurnsOf(t.built.services).running(s.sessionId)).toBe(s.runKey);
      const target = await supervisorDb(t.built.services.db)
        .selectFrom('supervisor_targets')
        .select(['last_action', 'hold_attention_id', 'health'])
        .where('target_key', '=', s.snapshot.key)
        .executeTakeFirstOrThrow();
      expect(target.last_action).toBe('reassign');
      expect(target.health).toBe('red');
      expect(target.hold_attention_id, 'an inbox item holds it for the person').not.toBeNull();
    } finally {
      liveTurnsOf(t.built.services).end(s.runKey);
    }
  });

  it('control: with no background work, the same rung restarts it and the turn is stopped', async () => {
    const s = await loopingSession(false);
    try {
      const step = await superviseTarget(t.built.services, s.snapshot, DEFAULT_THRESHOLDS);
      expect(step?.action.kind).toBe('restart_from_checkpoint');
      expect(s.controller.signal.aborted).toBe(true);
    } finally {
      liveTurnsOf(t.built.services).end(s.runKey);
    }
  });
});
