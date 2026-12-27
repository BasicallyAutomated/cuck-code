/**
 * The definition of done in LOCAL mode (L.6; SQLite, the app's one person): versions are written in order and a stale
 * edit is refused (the unique key on SQLite as on the old hosted database), /init's draft is proposed, accepted as the next version
 * and dropped, and the verifier's verdicts are read back. The old hosted build's isolation between people and organisations is
 * ./verify-done.test.ts's.
 */
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CodeDoneView } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_MODULES } from '../index.ts';
import { recordVerdict } from './service.ts';

const TOKEN = randomBytes(24).toString('hex');
const mutation = { enabled: false, maxMutants: 5, timeoutMs: 60_000 };

describe('the definition of done (local mode, sqlite)', () => {
  let t: TestServer;
  let root: string;
  let projectId: string;

  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- a JSON reply's type is the caller's to assert
  const call = async <T>(method: string, url: string, body?: unknown) => {
    const response = await t.request(method, url, { token: TOKEN, ...(body === undefined ? {} : { body }) });
    return { status: response.statusCode, body: response.body, json: () => response.json<T>() };
  };

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-done-local-'));
    t = await testServer({ LOCAL_TOKEN: TOKEN, PROJECTS_ROOT: root }, LOCAL_MODULES);
    const project = await call<{ id: string }>('POST', '/v1/code/projects', {
      name: 'Done',
      source: { kind: 'empty' },
    });
    expect(project.status, project.body).toBe(200);
    projectId = project.json().id;
  });
  afterAll(async () => {
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  it('writes versions in order and refuses a stale edit', async () => {
    const empty = await call<CodeDoneView>('GET', `/v1/code/projects/${projectId}/done`);
    expect(empty.status, empty.body).toBe(200);
    expect(empty.json().definition).toBeNull();
    expect(empty.json().canEdit).toBe(true);
    const first = await call<CodeDoneView>('PUT', `/v1/code/projects/${projectId}/done`, {
      checks: [{ kind: 'tests', id: 'unit', command: 'pnpm test', filter: null }],
      required: ['unit'],
      mutation,
      baseVersion: null,
    });
    expect(first.status, first.body).toBe(200);
    expect(first.json().versions.map((version) => version.version)).toEqual([1]);
    const second = await call<CodeDoneView>('PUT', `/v1/code/projects/${projectId}/done`, {
      checks: [
        { kind: 'tests', id: 'unit', command: 'pnpm test', filter: null },
        { kind: 'build', id: 'build', command: 'pnpm build' },
      ],
      required: ['unit', 'build'],
      mutation,
      baseVersion: 1,
    });
    expect(second.status, second.body).toBe(200);
    expect(second.json().definition?.checks.map((check) => check.id)).toEqual(['unit', 'build']);
    const stale = await call('PUT', `/v1/code/projects/${projectId}/done`, {
      checks: [],
      required: [],
      mutation,
      baseVersion: 1,
    });
    expect(stale.status, stale.body).toBe(409);
  });

  it("proposes /init's draft, accepts it as the next version, and drops one", async () => {
    const proposed = await call<CodeDoneView>('POST', `/v1/code/projects/${projectId}/done/proposal`, {
      commands: [{ purpose: 'test', command: 'pnpm vitest run', proven: true, note: null }],
    });
    expect(proposed.status, proposed.body).toBe(200);
    expect(proposed.json().proposal).not.toBeNull();
    const accepted = await call<CodeDoneView>('POST', `/v1/code/projects/${projectId}/done/proposal/accept`);
    expect(accepted.status, accepted.body).toBe(200);
    expect(accepted.json().proposal).toBeNull();
    expect(accepted.json().versions[0]?.source).toBe('prover');
    expect(accepted.json().versions[0]?.version).toBe(3);
    await call('POST', `/v1/code/projects/${projectId}/done/proposal`, {
      commands: [{ purpose: 'build', command: 'pnpm build', proven: true, note: null }],
    });
    const dropped = await call<CodeDoneView>('DELETE', `/v1/code/projects/${projectId}/done/proposal`);
    expect(dropped.status, dropped.body).toBe(200);
    expect(dropped.json().proposal).toBeNull();
    expect(dropped.json().versions.length).toBe(3);
  });

  it("keeps the verifier's verdicts", async () => {
    await recordVerdict(t.built.services, {
      projectId,
      taskId: 'task-1',
      sessionId: null,
      report: { definitionVersion: 3, results: [], mutation: null, agrees: true } as unknown as Parameters<
        typeof recordVerdict
      >[1]['report'],
    });
    const view = await call<CodeDoneView>('GET', `/v1/code/projects/${projectId}/done`);
    expect(view.json().verdicts.map((verdict) => [verdict.taskId, verdict.agrees])).toEqual([['task-1', true]]);
  });
});
