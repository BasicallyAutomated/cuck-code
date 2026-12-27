/**
 * Approving a plan is the go-ahead to build (2026-11-27, the refactor round): a session still in Plan mode, where
 * nothing but the plan can be written, moves to Ask (every write still asks the person), the answer says so for the
 * mode picker, and the agent's note says it may now write. A session already out of Plan mode keeps its mode.
 * Negative control: before this, the session stayed in Plan mode and the agent, told to build, had no write tool.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PlanRecord } from '@cuckcode/agent-runtime';
import type { CodeSession, CodeSessionPlan } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { localPrincipal } from '../auth/local.ts';
import { LOCAL_MODULES } from '../index.ts';
import { harnessFilesFor } from './files.ts';

const TOKEN = randomBytes(24).toString('hex');

describe('approving a plan leaves Plan mode', () => {
  let t: TestServer;
  let root: string;
  let projectId: string;

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-plan-approval-mode-'));
    t = await testServer({ LOCAL_TOKEN: TOKEN, PROJECTS_ROOT: root }, LOCAL_MODULES);
    projectId = (await call<{ id: string }>('POST', '/v1/code/projects', { name: 'Plans', source: { kind: 'empty' } }))
      .id;
  });
  afterAll(async () => {
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  async function call<T>(method: string, url: string, body?: unknown): Promise<T> {
    const response = await t.request(method, url, { token: TOKEN, ...(body === undefined ? {} : { body }) });
    expect(response.statusCode, response.body).toBe(200);
    return response.json<T>();
  }

  /** A session in `mode` with a critiqued plan waiting for the person. */
  async function sessionWithPlan(mode: string): Promise<string> {
    const session = await call<CodeSession>('POST', `/v1/code/projects/${projectId}/sessions`, {
      title: `In ${mode}`,
      toolHost: 'server',
      permissionMode: mode,
    });
    const principal = await localPrincipal(t.built.services.db, t.built.services.now());
    const harness = harnessFilesFor(t.built.services, principal, projectId);
    if (harness === null) throw new Error('no harness files');
    const now = Date.now();
    const plan: PlanRecord = {
      id: randomUUID(),
      projectId,
      sessionId: session.id,
      version: 1,
      document: {
        title: 'Two steps',
        context: 'A small change.',
        decisions: [],
        steps: [
          {
            id: 'a',
            title: 'First',
            files: [{ path: 'a.txt', isNew: true }],
            reuses: [],
            check: 'a.txt exists',
            laneId: null,
            estimate: null,
          },
          {
            id: 'b',
            title: 'Second',
            files: [{ path: 'b.txt', isNew: true }],
            reuses: [],
            check: 'b.txt exists',
            laneId: null,
            estimate: null,
          },
        ],
        lanes: [],
        risks: [],
        assumptions: [],
        knownUnknowns: [],
      },
      status: 'critiqued',
      critique: { ok: true, problems: [] },
      approvedStepIds: [],
      progress: {},
      deviations: [],
      createdAt: now,
      updatedAt: now,
    };
    try {
      await harness.plans.save(plan);
    } finally {
      await harness.close();
    }
    return session.id;
  }

  it('a session in Plan mode moves to Ask, and the answer says so', async () => {
    const id = await sessionWithPlan('plan');
    const answer = await call<CodeSessionPlan>('POST', `/v1/code/sessions/${id}/plan/actions`, {
      action: 'approve',
      steps: 'all',
    });
    expect(answer.plan?.status).toBe('approved');
    expect(answer.permissionMode).toBe('ask');
    expect((await call<CodeSession>('GET', `/v1/code/sessions/${id}`)).permissionMode).toBe('ask');
  });

  it('a session already out of Plan mode keeps its mode', async () => {
    const id = await sessionWithPlan('auto');
    const answer = await call<CodeSessionPlan>('POST', `/v1/code/sessions/${id}/plan/actions`, {
      action: 'approve',
      steps: 'all',
    });
    expect(answer.plan?.status).toBe('approved');
    expect(answer.permissionMode).toBeUndefined();
    expect((await call<CodeSession>('GET', `/v1/code/sessions/${id}`)).permissionMode).toBe('auto');
  });
});
