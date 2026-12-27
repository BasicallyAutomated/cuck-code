/**
 * Deleting a coding project leaves nothing of its own behind (measured on apphost, 2026-11-25: after a delete,
 * published pages and their stored bundles, attention items, supervisor targets, check-budget plans and runs and the
 * file-state ledger still named the deleted project). Through the real routes, local mode, two projects:
 *
 *   gone     the doomed project's pages (bundle folder on disk too), live preview, attention items, supervisor targets,
 *            check-budget rows and file state are deleted, and the answer lists them per module;
 *   kept     the AI spend ledger and the data trail rows stay, and the spend report shows them under the project's last
 *            known name, marked deleted, without failing;
 *   control  the other project's rows and bundle are untouched;
 *   repair   orphans an earlier delete left (planted for a project that never existed) go at boot, once, idempotently.
 */
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CodeProjectDeleted, CostReport } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { acceptanceModule } from '../acceptance/module.ts';
import { accountsModule } from '../accounts/module.ts';
import { fleetModule } from '../fleet/module.ts';
import { qualityModule } from '../quality/module.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID } from '../auth/local.ts';
import { attentionModule } from '../attention/module.ts';
import { checkBudgetModule } from '../check-budget/module.ts';
import { recordTrail } from '../governance/store.ts';
import { LOCAL_MODULES } from '../index.ts';
import { insertLedgerRow } from '../ledger/repo.ts';
import { previewsModule } from '../previews/module.ts';
import { supervisorModule } from '../supervisor/module.ts';

const TOKEN = 'local-delete-complete-token-0123456789abcdef';
const BUILDS = '.cc-builds';

describe('a deleted project takes every module’s rows with it, and keeps its spend', () => {
  let t: TestServer;
  let root: string;
  let doomed = '';
  let kept = '';
  const pages = new Map<string, string>();

  const call = async <T>(method: string, url: string, body?: unknown): Promise<T> => {
    const response = await t.request(method, url, { token: TOKEN, ...(body === undefined ? {} : { body }) });
    expect(response.statusCode, response.body).toBe(200);
    return response.json<T>();
  };
  const db = () => t.built.services.db;
  const count = async (table: string, column: string, id: string): Promise<number> =>
    Number(
      (
        await sql<{
          n: unknown;
        }>`select count(*) as n from ${sql.table(table)} where ${sql.ref(column)} = ${id}`.execute(db())
      ).rows[0]?.n ?? 0,
    );
  const exists = (target: string) =>
    stat(target).then(
      () => true,
      () => false,
    );

  /** One row (and a bundle on disk) in every module that names a project. */
  async function seed(projectId: string): Promise<string> {
    const now = t.now();
    const pageId = randomUUID();
    await sql`insert into preview_pages (id, project_id, name, created_by) values (${pageId}, ${projectId}, 'Page', ${LOCAL_USER_ID})`.execute(
      db(),
    );
    await sql`insert into preview_versions (page_id, version, bytes, files, check_json, created_by) values (${pageId}, 1, 10, 1, '{}', ${LOCAL_USER_ID})`.execute(
      db(),
    );
    await sql`insert into preview_live (project_id, port, updated_by) values (${projectId}, 4000, ${LOCAL_USER_ID})`.execute(
      db(),
    );
    const bundle = path.join(root, BUILDS, pageId, '1');
    await mkdir(bundle, { recursive: true });
    await writeFile(path.join(bundle, 'index.html'), '<h1>built</h1>');
    await writeFile(`${bundle}.manifest.json`, '[]');
    pages.set(projectId, path.join(root, BUILDS, pageId));
    await sql`insert into attention_items (id, user_id, org_id, kind, dedupe_key, project_id, source, title, created_at)
      values (${randomUUID()}, ${LOCAL_USER_ID}, ${LOCAL_ORG_ID}, 'review', ${randomUUID()}, ${projectId}, '{"kind":"session","sessionId":"s"}', 'Look', ${now})`.execute(
      db(),
    );
    await sql`insert into supervisor_targets (target_key, user_id, org_id, project_id, target, updated_at)
      values (${randomUUID()}, ${LOCAL_USER_ID}, ${LOCAL_ORG_ID}, ${projectId}, '{"kind":"session"}', ${now})`.execute(
      db(),
    );
    await sql`insert into check_budget_plans (org_id, project_id, session_id, task_id, plan, summary, created_at)
      values (${LOCAL_ORG_ID}, ${projectId}, ${randomUUID()}, 't1', '{}', 'plan', ${now})`.execute(db());
    for (const caught of [0, 1]) {
      await sql`insert into check_budget_runs (id, org_id, project_id, kind, caught, required, at)
        values (${randomUUID()}, ${LOCAL_ORG_ID}, ${projectId}, 'reviewer', ${caught}, 1, ${now})`.execute(db());
    }
    await sql`insert into code_file_state (id, org_id, project_id, session_id, turn_id, path, op, why, seq, at)
      values (${randomUUID()}, ${LOCAL_ORG_ID}, ${projectId}, 's1', 'turn', 'a.ts', 'created', 'because', 1, ${now})`.execute(
      db(),
    );
    // Three of the nine modules given their release on 2026-11-26 (../code/project-rows.ts › projectRowsCleanup).
    await sql`insert into quality_settings (org_id, project_id, switches, updated_at)
      values (${LOCAL_ORG_ID}, ${projectId}, '{}', ${now})`.execute(db());
    await sql`insert into fleet_learned_requests (project_id, command, peak_memory_bytes, peak_cores, updated_at)
      values (${projectId}, 'pnpm test', 1024, 1, ${now})`.execute(db());
    await sql`insert into ai_claude_session_engines (org_id, project_id, user_id, use_claude, updated_at)
      values (${LOCAL_ORG_ID}, ${projectId}, ${LOCAL_USER_ID}, 1, ${now})`.execute(db());
    return pageId;
  }
  const rowsOf = async (projectId: string): Promise<Record<string, number>> => ({
    preview_pages: await count('preview_pages', 'project_id', projectId),
    preview_live: await count('preview_live', 'project_id', projectId),
    attention_items: await count('attention_items', 'project_id', projectId),
    supervisor_targets: await count('supervisor_targets', 'project_id', projectId),
    check_budget_plans: await count('check_budget_plans', 'project_id', projectId),
    check_budget_runs: await count('check_budget_runs', 'project_id', projectId),
    code_file_state: await count('code_file_state', 'project_id', projectId),
    quality_settings: await count('quality_settings', 'project_id', projectId),
    fleet_learned_requests: await count('fleet_learned_requests', 'project_id', projectId),
    ai_claude_session_engines: await count('ai_claude_session_engines', 'project_id', projectId),
  });
  const ZERO = {
    preview_pages: 0,
    preview_live: 0,
    attention_items: 0,
    supervisor_targets: 0,
    check_budget_plans: 0,
    check_budget_runs: 0,
    code_file_state: 0,
    quality_settings: 0,
    fleet_learned_requests: 0,
    ai_claude_session_engines: 0,
  };

  const history = async (projectId: string): Promise<void> => {
    await insertLedgerRow(db(), {
      id: randomUUID(),
      orgId: LOCAL_ORG_ID,
      userId: LOCAL_USER_ID,
      projectId,
      role: 'coder',
      feature: 'agent',
      outcome: 'ok',
      accountId: null,
      accountLabel: null,
      modelId: 'anthropic/claude-sonnet-5-5',
      tier: 'strong',
      reason: null,
      hops: [],
      inputTokens: 1,
      outputTokens: 1,
      costUsd: 0.5,
      costGap: null,
      at: t.now(),
      context: { kind: 'session', projectId, sessionId: randomUUID() },
    });
    await recordTrail(db(), [
      {
        orgId: LOCAL_ORG_ID,
        userId: LOCAL_USER_ID,
        projectId,
        surface: 'session',
        destinationKind: 'ai-vendor',
        destination: 'anthropic',
        outcome: 'sent',
        at: t.now(),
      },
    ]);
  };

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-delete-complete-'));
    t = await testServer({ LOCAL_TOKEN: TOKEN, PROJECTS_ROOT: root }, LOCAL_MODULES);
    doomed = (
      await call<{ id: string }>('POST', '/v1/code/projects', { name: 'Doomed app', source: { kind: 'empty' } })
    ).id;
    kept = (await call<{ id: string }>('POST', '/v1/code/projects', { name: 'Kept app', source: { kind: 'empty' } }))
      .id;
    await call('POST', `/v1/code/projects/${doomed}/sessions`, { toolHost: 'server', permissionMode: 'ask' });
    await seed(doomed);
    await seed(kept);
    await history(doomed);
    await history(kept);
  }, 60_000);
  afterAll(async () => {
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  it('deletes the project: every module’s rows and the bundle on disk go, listed per module', async () => {
    expect((await rowsOf(doomed))['preview_pages']).toBe(1);
    const bundle = pages.get(doomed) ?? '';
    expect(await exists(bundle)).toBe(true);
    const deleted = await call<CodeProjectDeleted>('DELETE', `/v1/code/projects/${doomed}`);
    expect(deleted.removed).toMatchObject({
      previews: { preview_pages: 1, preview_versions: 1, preview_live: 1 },
      attention: { attention_items: 1 },
      supervisor: { supervisor_targets: 1 },
      'check-budget': { check_budget_plans: 1, check_budget_runs: 2 },
      acceptance: { code_file_state: 1 },
      quality: { quality_settings: 1 },
      fleet: { fleet_learned_requests: 1 },
      accounts: { ai_claude_session_engines: 1 },
    });
    expect(await rowsOf(doomed)).toEqual(ZERO);
    expect(await exists(bundle)).toBe(false);
  });

  it('keeps the other project’s rows and bundle (negative control)', async () => {
    expect(await rowsOf(kept)).toEqual({
      preview_pages: 1,
      preview_live: 1,
      attention_items: 1,
      supervisor_targets: 1,
      check_budget_plans: 1,
      check_budget_runs: 2,
      code_file_state: 1,
      quality_settings: 1,
      fleet_learned_requests: 1,
      ai_claude_session_engines: 1,
    });
    expect(await exists(pages.get(kept) ?? '')).toBe(true);
  });

  it('keeps the ledger and the data trail, and the spend report names the deleted project', async () => {
    expect(await count('ai_ledger', 'project_id', doomed)).toBe(1);
    expect(await count('data_trail', 'project_id', doomed)).toBe(1);
    const report = await call<CostReport>('GET', '/v1/governance/costs');
    const line = report.features.find((feature) => feature.projectId === doomed);
    expect(line).toMatchObject({ deletedProject: { name: 'Doomed app' }, calls: 1, costUsd: 0.5, sessions: [] });
    // Only the kept project's row (its session is a made-up id) is outside; the deleted one's moved to its own line.
    expect(report.outsideSessions.calls).toBe(1);
    // A project that still exists is not marked.
    expect(report.features.find((feature) => feature.projectId === kept)?.deletedProject).toBeUndefined();
  });

  it('the boot repair removes the orphans an earlier delete left, once, and nothing else', async () => {
    const ghost = randomUUID();
    const pageId = await seed(ghost);
    const bundle = pages.get(ghost) ?? '';
    expect(await exists(bundle)).toBe(true);
    for (let pass = 0; pass < 2; pass += 1) {
      for (const module of [
        previewsModule,
        attentionModule,
        supervisorModule,
        checkBudgetModule,
        acceptanceModule,
        qualityModule,
        fleetModule,
        accountsModule,
      ]) {
        await module.afterMigrate?.(t.built.services);
      }
      expect(await rowsOf(ghost), `pass ${String(pass)}`).toEqual(ZERO);
    }
    expect(await exists(bundle), pageId).toBe(false);
    expect((await rowsOf(kept))['preview_pages']).toBe(1);
    expect((await rowsOf(kept))['check_budget_runs']).toBe(2);
    expect(await exists(pages.get(kept) ?? '')).toBe(true);
  });
});
