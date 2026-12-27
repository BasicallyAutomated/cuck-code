/**
 * Closing a plan through the server (2026-11-29): the person's close ends the session's plan record as `closed` with its open
 * steps left open, and marks the project's plan document closed with a status line (a new version, nothing deleted),
 * so the session-end gate asks for no more progress (`planKeptFrom`). A second close is refused: nothing is open.
 * Negative control: the same document before the close is a kept plan, and the plan record is the open plan.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PlanRecord } from '@cuckcode/agent-runtime';
import type { CodeSession, CodeSessionPlan, ProjectDocumentDetail } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { localPrincipal } from '../auth/local.ts';
import { LOCAL_MODULES } from '../index.ts';
import { planKeptFrom } from '../sessions/session-end.ts';
import { harnessFilesFor } from './files.ts';

const TOKEN = randomBytes(24).toString('hex');
const DOCUMENT = '# Price cache\n\n## Progress\n\n- [x] a: the cache\n- [ ] b: read through it\n';

describe('closing a plan', () => {
  let t: TestServer;
  let root: string;
  let projectId: string;

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-plan-close-'));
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

  async function plans() {
    const principal = await localPrincipal(t.built.services.db, t.built.services.now());
    const harness = harnessFilesFor(t.built.services, principal, projectId);
    if (harness === null) throw new Error('no harness files');
    return harness;
  }

  /** A session with an approved two-step plan, step a done and b open. */
  async function sessionWithPlan(): Promise<string> {
    const session = await call<CodeSession>('POST', `/v1/code/projects/${projectId}/sessions`, {
      title: 'Price cache',
      toolHost: 'server',
      permissionMode: 'auto',
    });
    const now = Date.now();
    const step = (id: string, title: string) => ({
      id,
      title,
      files: [{ path: `${id}.txt`, isNew: true }],
      reuses: [],
      check: `${id}.txt exists`,
      laneId: null,
      estimate: null,
    });
    const plan: PlanRecord = {
      id: randomUUID(),
      projectId,
      sessionId: session.id,
      version: 1,
      document: {
        title: 'Price cache',
        context: 'Cache the prices.',
        decisions: [],
        steps: [step('a', 'the cache'), step('b', 'read through it')],
        lanes: [],
        risks: [],
        assumptions: [],
        knownUnknowns: [],
      },
      status: 'approved',
      critique: { ok: true, problems: [] },
      approvedStepIds: ['a', 'b'],
      progress: { a: 'done', b: 'pending' },
      deviations: [],
      createdAt: now,
      updatedAt: now,
    };
    const harness = await plans();
    try {
      await harness.plans.save(plan);
    } finally {
      await harness.close();
    }
    return session.id;
  }

  it('ends the plan closed with its open step left open, and marks the plan document closed', async () => {
    const id = await sessionWithPlan();
    await call('PUT', `/v1/code/projects/${projectId}/documents/plan`, { body: DOCUMENT, baseVersion: null });
    // Negative control: before the close, the document is a plan the end gate holds the turn to.
    expect(planKeptFrom([{ body: DOCUMENT }])).toBe(true);

    const answer = await call<CodeSessionPlan>('POST', `/v1/code/sessions/${id}/plan/actions`, { action: 'close' });
    expect(answer.plan?.status).toBe('closed');
    expect(answer.plan?.closure?.leftOpen).toEqual(['b']);
    expect(answer.plan?.progress).toEqual({ a: 'done', b: 'pending' });
    expect(answer.plan?.markdown).toContain('- b. read through it (pending)');
    expect(answer.planDocumentClosed).toBe(true);

    const doc = await call<ProjectDocumentDetail>('GET', `/v1/code/projects/${projectId}/documents/plan`);
    const body = doc.current?.body ?? '';
    expect(body.split('\n')[2]).toMatch(/^Status: closed on \d{4}-\d{2}-\d{2} by the person: set aside, not finished/);
    expect(body).toContain('b "read through it"');
    // Nothing of it is lost: the Progress is still there, and the open version is the one before.
    expect(body).toContain('- [ ] b: read through it');
    expect(doc.versions.map((version) => version.version)).toEqual([2, 1]);
    expect(planKeptFrom([{ body }])).toBe(false);

    // The plan holds the session's work no more: it is the session's latest plan, not its open one.
    const harness = await plans();
    try {
      expect(await harness.plans.current(id)).toBeNull();
      expect((await harness.plans.latest(id))?.status).toBe('closed');
    } finally {
      await harness.close();
    }
    const read = await call<CodeSessionPlan>('GET', `/v1/code/sessions/${id}/plan`);
    expect(read.plan?.status).toBe('closed');

    // Nothing is open any more: a second close is refused.
    const again = await t.request('POST', `/v1/code/sessions/${id}/plan/actions`, {
      token: TOKEN,
      body: { action: 'close' },
    });
    expect(again.statusCode).toBe(400);
    expect(again.body).toContain('There is no open plan to close.');
  });
});
