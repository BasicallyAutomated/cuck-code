/**
 * Project areas and session focus, the schema half (cc/areas): `code_project_areas` (projects-migrations/0002) holds
 * one row per (project, path), refuses a path that is absolute, climbs out or ends in a slash, and a kind or status
 * outside the contract's lists; `agent_sessions` gains `focus_path` and `area_id` (sessions migration 0007), and
 * deleting an area clears the sessions focused on it.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CodeProject } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';

describe('project areas and session focus (schema)', () => {
  let t: TestServer;
  let root: string;
  let projectId: string;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'areas-root-'));
    t = await testServer({ PROJECTS_ROOT: root });
    const response = await t.request('POST', '/v1/code/projects', {
      token: t.local.accessToken,
      body: { name: 'Monorepo', source: { kind: 'empty' } },
    });
    projectId = response.json<CodeProject>().id;
  });
  afterAll(async () => {
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  const insert = (path: string, extra: { kind?: string; status?: string } = {}) =>
    sql`insert into code_project_areas (project_id, path, name, kind, status, source)
      values (${projectId}, ${path}, ${path}, ${extra.kind ?? 'plugin'}, ${extra.status ?? 'suggested'}, ${'workspace'})`.execute(
      t.handle.db,
    );

  it('keeps one row per project and path, with the defaults filled in', async () => {
    await insert('plugins/tabletop');
    await expect(insert('plugins/tabletop')).rejects.toThrow(/unique/i);
    const rows = await sql<{ id: string; status: string; promoted_project_id: string | null; created_at: string }>`
      select id, status, promoted_project_id, created_at from code_project_areas where project_id = ${projectId}`.execute(
      t.handle.db,
    );
    expect(rows.rows).toHaveLength(1);
    expect(rows.rows[0]).toMatchObject({ status: 'suggested', promoted_project_id: null });
    expect(rows.rows[0]?.id).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('refuses a path outside the stored form and values outside the contract', async () => {
    for (const bad of ['/plugins/x', 'plugins/x/', '../x', 'plugins/../x', './x', 'a\\b', '']) {
      await expect(insert(bad), bad).rejects.toThrow(/constraint/i);
    }
    await expect(insert('apps/web', { kind: 'library' })).rejects.toThrow(/constraint/i);
    await expect(insert('apps/web', { status: 'maybe' })).rejects.toThrow(/constraint/i);
  });

  it('stores a session focus and clears area_id when the area goes', async () => {
    await insert('apps/server', { kind: 'app', status: 'confirmed' });
    const area = await sql<{
      id: string;
    }>`select id from code_project_areas where project_id = ${projectId} and path = 'apps/server'`.execute(t.handle.db);
    const areaId = area.rows[0]?.id ?? '';
    const sessionId = randomUUID();
    const user = await sql<{ id: string }>`select id from users limit 1`.execute(t.handle.db);
    await sql`insert into agent_sessions (id, user_id, project_id, profile, mode, ledger, created_at, updated_at, focus_path, area_id)
      values (${sessionId}, ${user.rows[0]?.id ?? ''}, ${projectId}, 'code', 'ask', ${'{}'}, ${new Date().toISOString()},
        ${new Date().toISOString()}, ${'apps/server/src'}, ${areaId})`.execute(t.handle.db);
    await sql`delete from code_project_areas where id = ${areaId}`.execute(t.handle.db);
    const session = await sql<{ focus_path: string | null; area_id: string | null }>`
      select focus_path, area_id from agent_sessions where id = ${sessionId}`.execute(t.handle.db);
    expect(session.rows[0]).toEqual({ focus_path: 'apps/server/src', area_id: null });
  });
});
