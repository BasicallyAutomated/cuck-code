/**
 * The sandbox egress log's store on both dialects (L.8): the old hosted build on the old hosted database (row-level security), local mode on
 * SQLite (one person; the local guard). A runner's frame lands as rows of the project it names, the project's page
 * reads them newest first with the drops counted, a line naming no project the server could know is not kept, and
 * the writer prunes rows past the retention. The real proxy and runner path is ./verify-sandbox-egress.test.ts
 * (Docker) and, in local mode, ../runs/verify-local-runs.test.ts.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CodeProject, CodeProjectEgress } from '../../../src/api/contract/index.ts';
import type { EgressLogEntry } from '../../../runner/src/egress/log.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { record, RETENTION_DAYS } from './store.ts';

const entry = (projectId: string, host: string, overrides: Partial<EgressLogEntry> = {}): EgressLogEntry => ({
  requestId: randomUUID().slice(0, 12),
  sandboxId: 'sb-1',
  projectId,
  method: 'GET',
  host,
  port: 80,
  route: null,
  decision: 'refused',
  reason: 'not_allowed',
  status: 403,
  bytesUp: 120,
  bytesDown: 0,
  canary: null,
  startedAt: new Date().toISOString(),
  durationMs: 3,
  ...overrides,
});

describe(`the sandbox egress log`, () => {
  let t: TestServer;
  let token = '';
  let project: CodeProject;
  const egress = async (): Promise<CodeProjectEgress> => {
    const response = await t.request('GET', `/v1/code/projects/${project.id}/egress`, { token });
    expect(response.statusCode, response.body).toBe(200);
    return response.json<CodeProjectEgress>();
  };

  beforeAll(async () => {
    t = await testServer();
    token = t.local.accessToken;
    const made = await t.request('POST', '/v1/code/projects', {
      token,
      body: { name: 'Egress', source: { kind: 'empty' } },
    });
    expect(made.statusCode, made.body).toBe(200);
    project = made.json<CodeProject>();
  });
  afterAll(async () => {
    await t.close();
  });

  it('a runner frame lands as rows of its project; a line naming no known project is not kept; drops are counted', async () => {
    const kept = await record(t.built.services, 'runner-a', {
      entries: [
        entry(project.id, 'blocked.example'),
        entry(project.id, 'registry.npmjs.org', {
          decision: 'allowed',
          reason: 'allowed',
          status: 200,
          bytesDown: 900,
        }),
        entry('not-a-project', 'elsewhere.example'),
      ],
      dropped: 2,
    });
    expect(kept).toBe(2);
    const page = await egress();
    expect(page.enforcement).toBe('local');
    expect(page.items.map((item) => [item.host, item.decision, item.reason]).sort()).toEqual([
      ['blocked.example', 'refused', 'not_allowed'],
      ['registry.npmjs.org', 'allowed', 'allowed'],
    ]);
    const allowed = page.items.find((item) => item.decision === 'allowed');
    expect(allowed).toMatchObject({ port: 80, status: 200, bytesUp: 120, bytesDown: 900, canary: null });
    expect(typeof allowed?.startedAt).toBe('string');
    expect(page.dropped).toBe(2);
  });

  it('the writer prunes rows older than the retention', async () => {
    t.advance((RETENTION_DAYS + 1) * 86_400_000);
    await record(t.built.services, 'runner-a', {
      entries: [entry(project.id, 'later.example', { startedAt: t.now().toISOString() })],
      dropped: 0,
    });
    const page = await egress();
    expect(page.items.map((item) => item.host)).toEqual(['later.example']);
    expect(page.dropped).toBe(0);
  });
});
