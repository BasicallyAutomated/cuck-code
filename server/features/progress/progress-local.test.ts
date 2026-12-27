/**
 * The live progress board in LOCAL mode (L.7, A2b.18), on SQLite with the local app's modules and its one person: the
 * project's LEDGER.md is read through the project's own files and folded into a board (totals, groups, blocked
 * lines); the durable queue's counts come from its table on SQLite (the queue module is local since L.6), and the
 * attention module's open questions too. Answering a question and other people are ./progress.test.ts on the old hosted database.
 * The knowledge read (../knowledge) answers an empty project on SQLite too.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CodeKnowledge, ProgressView } from '../../../src/api/contract/index.ts';
import { withTenant } from '../../core/db/tenancy.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID, localPrincipal } from '../auth/local.ts';
import { openForCode } from '../code/workspace.ts';
import { LOCAL_MODULES } from '../index.ts';

const TOKEN = 'local-progress-token-0123456789abcdef01234';
const LEDGER = `# Test plan

#### A2: The agent
- [x] **A2.1** Done line (W3)
- [ ] **A2.2** Not done yet (W3)
`;

describe('progress board (local mode, sqlite)', () => {
  let t: TestServer;
  let root: string;
  let projectId = '';
  const call = async <T>(method: string, url: string, body?: unknown, status = 200): Promise<T> => {
    const response = await t.request(method, url, { token: TOKEN, ...(body === undefined ? {} : { body }) });
    expect(response.statusCode, response.body).toBe(status);
    return (response.body === '' ? null : response.json<T>()) as T;
  };

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-progress-local-'));
    t = await testServer({ LOCAL_TOKEN: TOKEN, PROJECTS_ROOT: root }, LOCAL_MODULES);
    projectId = (await call<{ id: string }>('POST', '/v1/code/projects', { name: 'Plan', source: { kind: 'empty' } }))
      .id;
    const principal = await localPrincipal(t.handle.db, new Date());
    const open = await withTenant(t.built.services.db, { userId: LOCAL_USER_ID, orgId: LOCAL_ORG_ID }, (db) =>
      openForCode(db, t.built.services, principal, projectId, 'work'),
    );
    await mkdir(open.dir, { recursive: true });
    await writeFile(path.join(open.dir, 'LEDGER.md'), LEDGER);
  }, 60_000);
  afterAll(async () => {
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  it('folds LEDGER.md into a board, with the queue and the questions read on SQLite', async () => {
    const view = await call<ProgressView>('GET', `/v1/code/projects/${projectId}/progress`);
    expect(view.plans.map((plan) => plan.path)).toEqual(['LEDGER.md']);
    expect(view.board?.totals).toMatchObject({ done: 1 });
    expect(view.board?.queue).toEqual({ queued: 0, running: 0 });
    expect(view.board?.questions).toEqual([]);
  });

  it('the knowledge of an empty project reads as empty', async () => {
    const knowledge = await call<CodeKnowledge>('GET', `/v1/code/projects/${projectId}/knowledge`);
    expect(knowledge).toMatchObject({ invariants: [], tripwires: [] });
  });
});
