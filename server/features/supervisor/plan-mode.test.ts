/**
 * The supervisor and a Plan-mode session (2026-12-01, "SlingShot Example", a Plan-mode chat on qwen3.8-27b): writing
 * files is off in Plan mode, so its progress is the plan, never code. The check is judged by Plan mode's measure, and
 * its nudge names the way out (submit_plan) instead of asking for code. And a turn with no trail yet is not judged:
 * the first pass after a turn began judged it 41 seconds in, still reasoning before its first call, and the empty
 * trail read "No recent steps have been recorded, so no progress has been made".
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ModelPort, ModelRequest } from '@cuckcode/agent-runtime';
import { LOCAL_ORG_ID } from '../../core/auth/principal.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { goalUnder } from '../sessions/system-notes.ts';
import { workQueueDb } from '../work-queue/repo.ts';
import { workQueueOf } from '../work-queue/state.ts';
import type { TargetSnapshot } from './checks.ts';
import { isProgressTool } from './checks.ts';
import { nudgeMessage } from './effects.ts';
import { modelJudgment, type JudgmentRequest } from './judgment.ts';
import { DEFAULT_THRESHOLDS } from './rules.ts';
import { superviseTarget } from './service.ts';
import { configureSupervisor } from './state.ts';

const MINUTE = 60_000;
const WAY_OUT = "You're in Plan mode: writing files is off. Put the change in submit_plan.";

describe('the status check in Plan mode', () => {
  it('names the way out (submit_plan) and never asks for code; the goal under it is still the person’s', () => {
    const goal = 'Make the ball curve add to the multiplier';
    const plan = nudgeMessage(goal, 'the same todo_write call 5 times in the last 5 steps', 'plan');
    expect(plan).toContain(WAY_OUT);
    expect(plan).toContain('submit_plan for the person to approve');
    expect(plan).not.toContain('then take that step');
    expect(goalUnder(plan)).toBe(goal);
    expect(goalUnder(nudgeMessage(plan, 'stuck', 'plan'))).toBe(goal);
    // Control: outside Plan mode the check asks for the next step, as before.
    const work = nudgeMessage(goal, 'stuck', 'acceptEdits');
    expect(work).not.toContain(WAY_OUT);
    expect(work).toContain('then take that step');
  });

  it('a submitted plan is progress', () => {
    expect(isProgressTool('submit_plan')).toBe(true);
    expect(isProgressTool('todo_write')).toBe(false);
  });

  it('the judgment of a Plan-mode session is told writing code is off', async () => {
    const asked: ModelRequest[] = [];
    const port: ModelPort = {
      async *stream(request) {
        await Promise.resolve();
        asked.push(request);
        yield { type: 'text.delta', text: 'on_track: reading the game before planning' };
        yield {
          type: 'done',
          stopReason: 'end_turn',
          usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 },
          modelId: 'scripted',
          tier: null,
          hops: [],
        };
      },
    };
    const request = (mode: 'plan' | 'acceptEdits'): JudgmentRequest => ({
      goal: 'Polish the slingshot game',
      trail: ['todo_write ok', 'read_file ok'],
      mode,
      ledger: { kind: 'session', projectId: 'p', sessionId: 's' },
      owner: { userId: 'u', orgId: null },
    });
    const judgment = modelJudgment(() => port);
    await judgment.judge(request('plan'), new AbortController().signal);
    await judgment.judge(request('acceptEdits'), new AbortController().signal);
    expect(asked[0]?.system).toContain('Plan mode: writing files is off');
    expect(asked[0]?.system).toContain('Never call it stuck or drifting for not writing code');
    expect(asked[1]?.system).not.toContain('Plan mode');
  });
});

describe('the supervisor pass over a Plan-mode session', () => {
  let t: TestServer;
  let root: string;
  let projectId: string;
  const judged: JudgmentRequest[] = [];

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-supervisor-plan-'));
    t = await testServer({ PROJECTS_ROOT: root });
    await t.request('GET', '/health');
    // The nudge is queued as a turn; nothing here runs it (its words are what this test reads).
    await workQueueOf(t.built.services).runner?.stop();
    configureSupervisor(t.built.services, {
      judgment: {
        judge(request) {
          judged.push(request);
          return Promise.resolve({
            verdict: 'stuck',
            reason: 'Only a todo list was written; no actual code has been implemented',
          });
        },
      },
    });
    const project = await t.request('POST', '/v1/code/projects', {
      body: { name: 'Slingshot', source: { kind: 'empty' } },
    });
    projectId = project.json<{ id: string }>().id;
  });
  afterAll(async () => {
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  async function session(mode: 'plan' | 'acceptEdits', turnMinutes: number, steps: number) {
    const made = await t.request('POST', `/v1/code/projects/${projectId}/sessions`, {
      body: { toolHost: 'server', permissionMode: mode },
    });
    const sessionId = made.json<{ id: string }>().id;
    const now = t.now().getTime();
    const snapshot: TargetSnapshot = {
      key: `session:${sessionId}`,
      target: { kind: 'session', sessionId },
      owner: { userId: t.local.userId, orgId: LOCAL_ORG_ID },
      projectId,
      sessionId,
      title: 'SlingShot Example',
      goal: 'Make the ball curve add to the multiplier',
      running: true,
      mode,
      turnStartedAt: now - turnMinutes * MINUTE,
      lastEventAt: now,
      toolSteps: Array.from({ length: steps }, (_, n) => ({
        name: n % 2 === 0 ? 'read_file' : 'todo_write',
        key: `{"n":${String(n)}}`,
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
    return { sessionId, snapshot };
  }

  const queuedInput = async (sessionId: string): Promise<string | null> => {
    const row = await workQueueDb(t.built.services.db)
      .selectFrom('work_runs')
      .select('work')
      .where(sql<string>`work ->> 'sessionId'`, '=', sessionId)
      .executeTakeFirst();
    if (row === undefined) return null;
    const work = (typeof row.work === 'string' ? JSON.parse(row.work) : row.work) as { input?: string };
    return work.input ?? null;
  };

  it('a turn still reasoning before its first call is not judged (no "no recent steps" verdict)', async () => {
    judged.length = 0;
    const s = await session('plan', 1, 0);
    const step = await superviseTarget(t.built.services, s.snapshot, DEFAULT_THRESHOLDS);
    expect(judged, 'nothing to judge yet').toHaveLength(0);
    expect(step).toBeNull();
    // Nor is a turn younger than one judgment slot, even with a step or two.
    const young = await session('plan', 1, 2);
    expect(await superviseTarget(t.built.services, young.snapshot, DEFAULT_THRESHOLDS)).toBeNull();
    expect(judged).toHaveLength(0);
  });

  it('judged stuck in Plan mode, the nudge names submit_plan and never asks for code', async () => {
    judged.length = 0;
    const s = await session('plan', 20, 6);
    const step = await superviseTarget(t.built.services, s.snapshot, DEFAULT_THRESHOLDS);
    expect(judged).toHaveLength(1);
    expect(judged[0]?.mode).toBe('plan');
    expect(step?.action.kind).toBe('nudge');
    const input = await queuedInput(s.sessionId);
    expect(input).toContain(WAY_OUT);
    expect(input).not.toContain('then take that step');
    // Control: the same verdict on a work-mode session asks for the next step.
    const work = await session('acceptEdits', 20, 6);
    await superviseTarget(t.built.services, work.snapshot, DEFAULT_THRESHOLDS);
    const workInput = await queuedInput(work.sessionId);
    expect(workInput).toContain('then take that step');
    expect(workInput).not.toContain(WAY_OUT);
  });
});
