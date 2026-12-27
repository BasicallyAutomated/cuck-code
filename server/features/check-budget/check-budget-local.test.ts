/**
 * The check budget in LOCAL mode (L.6; SQLite, per app or project): a project level and a session level layer
 * (the session's wins for its own tasks), a task's plan is kept once per task (re-planning replaces it) and listed for
 * its session, and a recorded run counts in the view. The old hosted build's isolation and the planner's mutants are
 * ./check-budget.test.ts's and ./verify-check-budget.test.ts's.
 */
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CheckBudgetView, CheckPlanList } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_ORG_ID } from '../auth/local.ts';
import { LOCAL_MODULES } from '../index.ts';
import { planTask, recordRun } from './plans.ts';

const TOKEN = randomBytes(24).toString('hex');
const SESSION = 'local-session-1';

describe('the check budget (local mode, sqlite)', () => {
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
    root = await mkdtemp(path.join(tmpdir(), 'cc-check-budget-local-'));
    t = await testServer({ LOCAL_TOKEN: TOKEN, PROJECTS_ROOT: root }, LOCAL_MODULES);
    projectId = (await call<{ id: string }>('POST', '/v1/code/projects', { name: 'Checks', source: { kind: 'empty' } }))
      .id;
  });
  afterAll(async () => {
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  it('layers a session level over the project level', async () => {
    const start = await call<CheckBudgetView>('GET', `/v1/code/projects/${projectId}/check-budget`);
    expect(start.canChange).toBe(true);
    expect(start.levels.project).toBeNull();
    const project = await call<CheckBudgetView>('PUT', `/v1/code/projects/${projectId}/check-budget/levels`, {
      scope: 'project',
      preset: 'conservative',
      switches: { reviewer: 'off' },
    });
    expect(project.preset).toBe('conservative');
    expect(project.presetFrom).toBe('project');
    const session = await call<CheckBudgetView>('PUT', `/v1/code/projects/${projectId}/check-budget/levels`, {
      scope: 'session',
      scopeId: SESSION,
      preset: 'full',
      switches: {},
    });
    expect(session.preset).toBe('full');
    expect(session.presetFrom).toBe('session');
    const projectOnly = await call<CheckBudgetView>('GET', `/v1/code/projects/${projectId}/check-budget`);
    expect(projectOnly.preset).toBe('conservative');
    expect(projectOnly.switches.find((entry) => entry.kind === 'reviewer')?.value).toBe('off');
  });

  it("keeps one plan per task, lists the session's plans, and counts a recorded run", async () => {
    const input = {
      orgId: LOCAL_ORG_ID,
      projectId,
      sessionId: SESSION,
      subagentId: null,
      taskId: 'task-1',
      workflowId: null,
      signals: {
        files: ['src/a.ts'],
        linesChanged: 40,
        tripwireIds: [],
        earlierFailures: 0,
        riskyActions: [],
        proofRequires: [],
        addsTests: true,
      },
      classified: null,
    } as const;
    await planTask(t.handle.db, input, t.now());
    await planTask(t.handle.db, { ...input, signals: { ...input.signals, linesChanged: 400 } }, t.now());
    const plans = await call<CheckPlanList>(
      'GET',
      `/v1/code/projects/${projectId}/check-budget/plans?sessionId=${SESSION}`,
    );
    expect(plans.data.map((plan) => plan.taskId)).toEqual(['task-1']);
    await recordRun(
      t.handle.db,
      {
        orgId: LOCAL_ORG_ID,
        projectId,
        kind: 'reviewer',
        sessionId: SESSION,
        taskId: 'task-1',
        caught: true,
        required: false,
      },
      t.now(),
    );
    const view = await call<CheckBudgetView>('GET', `/v1/code/projects/${projectId}/check-budget`);
    expect(view.spend.find((entry) => entry.kind === 'reviewer')?.runs).toBe(1);
  });
});
