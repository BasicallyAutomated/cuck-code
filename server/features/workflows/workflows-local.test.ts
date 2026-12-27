/**
 * Workflows in LOCAL mode (L.6; SQLite, the app's one person): versions are saved and read back, a version names what
 * changed, two versions diff line by line, a version is promoted into the app's library and found there, placement
 * policies save as versions, and the harnesses list answers. Running a workflow (its code and checks in a sandbox
 * on this machine) is ../work-queue/verify-local-queue.test.ts's; the old hosted build's runner and mutants are
 * ./verify-workflows.ts's.
 */
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  CodeHarnessList,
  CodePlacementPolicy,
  CodePlacementPolicyList,
  CodeWorkflow,
  CodeWorkflowDiff,
  CodeWorkflowLibrary,
  CodeWorkflowList,
  CodeWorkflowSource,
} from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_MODULES } from '../index.ts';

const TOKEN = randomBytes(24).toString('hex');
const V1 = 'export default async function (wf) {\n  return 1;\n}\n';
const V2 = 'export default async function (wf) {\n  const two = 2;\n  return two;\n}\n';

describe('workflows (local mode, sqlite)', () => {
  let t: TestServer;
  let root: string;
  let projectId: string;

  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- a JSON reply's type is the caller's to assert
  const call = async <T>(method: string, url: string, body?: unknown) => {
    const response = await t.request(method, url, { token: TOKEN, ...(body === undefined ? {} : { body }) });
    return { status: response.statusCode, body: response.body, json: () => response.json<T>() };
  };
  const ok = async <T>(method: string, url: string, body?: unknown) => {
    const answer = await call<T>(method, url, body);
    if (answer.status !== 200) throw new Error(`${method} ${url}: ${String(answer.status)} ${answer.body}`);
    return answer.json();
  };

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-workflows-local-'));
    t = await testServer({ LOCAL_TOKEN: TOKEN, PROJECTS_ROOT: root }, LOCAL_MODULES);
    projectId = (await ok<{ id: string }>('POST', '/v1/code/projects', { name: 'Flows', source: { kind: 'empty' } }))
      .id;
  });
  afterAll(async () => {
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  it('saves versions, refuses one with no note, reads and diffs them, and promotes one', async () => {
    const first = await ok<CodeWorkflow>('POST', `/v1/code/projects/${projectId}/workflows`, {
      name: 'count',
      description: 'Answers a number.',
      source: V1,
      note: 'the first version of it',
    });
    const noNote = await call('POST', `/v1/code/projects/${projectId}/workflows`, {
      name: 'count',
      description: 'Answers a number.',
      source: V2,
      note: '',
    });
    expect(noNote.status).toBe(400);
    const second = await ok<CodeWorkflow>('POST', `/v1/code/projects/${projectId}/workflows`, {
      name: 'count',
      description: 'Answers a number.',
      source: V2,
      note: 'names the number before returning it',
    });
    expect(second.id).toBe(first.id);
    expect(second.latestVersion).toBe(2);
    const list = await ok<CodeWorkflowList>('GET', `/v1/code/projects/${projectId}/workflows`);
    expect(list.canWork).toBe(true);
    expect(list.workflows.map((workflow) => workflow.name)).toEqual(['count']);
    const source = await ok<CodeWorkflowSource>(
      'GET',
      `/v1/code/projects/${projectId}/workflows/${first.id}/versions/1`,
    );
    expect(source.source).toBe(V1);
    const diff = await ok<CodeWorkflowDiff>('GET', `/v1/code/projects/${projectId}/workflows/${first.id}/diff/1`);
    expect(diff.added).toBeGreaterThan(0);
    expect(diff.lines.some((line) => line.op === 'add' && line.text.includes('const two'))).toBe(true);
    await ok('POST', `/v1/code/projects/${projectId}/workflows/${first.id}/promote`, { scope: 'org', version: 2 });
    const library = await ok<CodeWorkflowLibrary>('GET', '/v1/code/workflow-library');
    expect(JSON.stringify(library)).toContain('count');
  });

  it('saves placement policies as versions and lists the harnesses', async () => {
    const policy = await ok<CodePlacementPolicy>('POST', `/v1/code/projects/${projectId}/placement-policies`, {
      name: 'here',
      rules: [],
      fallback: null,
      note: 'runs everything on this machine',
    });
    expect(policy.name).toBe('here');
    const policies = await ok<CodePlacementPolicyList>('GET', `/v1/code/projects/${projectId}/placement-policies`);
    expect(policies.policies.map((entry) => entry.name)).toContain('here');
    const harnesses = await ok<CodeHarnessList>('GET', `/v1/code/projects/${projectId}/harnesses`);
    expect(Array.isArray(harnesses.harnesses)).toBe(true);
  });
});
