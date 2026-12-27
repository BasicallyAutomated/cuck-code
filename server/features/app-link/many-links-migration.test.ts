/**
 * Accounts phase 4b, the data (./migrations/0010_app_link_many.sql, ../machines/migrations/0013_hub_agents_per_link.sql):
 * a database with one link and its rows (made at the schema before 4b) is migrated, and
 *
 *  - the link keeps its id 'link' and every value; its setting, jobs, hand-offs, turns, work, publishes, imports, cards
 *    and agents become the link 'link''s, with every value kept;
 *  - a second link can be stored beside it (a fresh id), but never the same hub address or install twice;
 *  - each link has its own setting, its own job for one project, its own task ids, work ids and report numbers, its own
 *    publish and import ids, and its own agents (the same agent id on two links is two rows).
 */
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrationSources } from '../../core/app.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID } from '../../core/auth/principal.ts';
import { createDb, type DbHandle } from '../../core/db/port.ts';
import type { MigrationSource } from '../../core/db/migrate.ts';
import { LOCAL_MODULES } from '../index.ts';

const PROJECT = '7d3c5a10-0000-4000-8000-0000000000aa';
const SESSION = '7d3c5a10-0000-4000-8000-0000000000bb';
const T0 = '2026-12-01T10:00:00.000Z';

/** The module's migrations folder with only the files up to `last` (the schema before accounts phase 4b). */
function upTo(source: MigrationSource, last: string, into: string): MigrationSource {
  const dir = join(into, source.module);
  mkdirSync(dir, { recursive: true });
  const from = fileURLToPath(source.dir);
  for (const file of readdirSync(from))
    if (file.endsWith('.sql') && file.slice(0, 4) <= last) copyFileSync(join(from, file), join(dir, file));
  return { module: source.module, dir: pathToFileURL(`${dir}/`) };
}

describe('many links: the migration (accounts phase 4b)', () => {
  let dir: string;
  let handle: DbHandle;
  const rows = async <T>(query: ReturnType<typeof sql<T>>): Promise<T[]> => (await query.execute(handle.db)).rows;
  const run = (query: ReturnType<typeof sql>) => query.execute(handle.db);

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'many-links-migration-'));
    handle = createDb({ url: join(dir, 'local.db') });
    const full = migrationSources(LOCAL_MODULES);
    const before = full.map((source) =>
      source.module === 'app-link'
        ? upTo(source, '0009', join(dir, 'before'))
        : source.module === 'machines'
          ? upTo(source, '0012', join(dir, 'before'))
          : source,
    );
    await handle.migrate(before);
    // The one link of a 4a app, and a row of every kind it kept.
    await run(sql`insert into app_links (id, install_id, hub_url, hub_name, owner_name, linked_by_user_id, hub_version,
        hub_api_version, capabilities, heartbeat_ms, public_key, private_key_sealed, up_seq, paired_at, last_contact_at)
      values ('link', 'install-1', 'https://hub-a.example', 'Hub A', 'Alex', ${LOCAL_USER_ID}, '1.0.0', '2.11',
        '["hostedUi"]', 1000, 'pk', 'sealed', 7, ${T0}, ${T0})`);
    await run(sql`insert into app_link_settings (id, hosted_ui) values ('settings', 0)`);
    await run(sql`insert into code_projects (id, scope, org_id, owner_id, created_by, name, permission_mode, settings,
        created_at, updated_at) values (${PROJECT}, 'org', ${LOCAL_ORG_ID}, null, ${LOCAL_USER_ID}, 'Site', 'ask', '{}',
        ${T0}, ${T0})`);
    await run(sql`insert into app_link_project_jobs (project_id, launch_site_job_id, business_id, linked_by, linked_at)
      values (${PROJECT}, 'job-a', 'biz-a', 'hub', ${T0})`);
    await run(sql`insert into app_link_handoffs (hub_task_id, project_id, session_id, message_id, title, handed_by,
        handed_at) values ('task-1', ${PROJECT}, ${SESSION}, 'm1', 'Fix it', 'hub', ${T0})`);
    await run(sql`insert into app_link_turns (run_key, session_id, project_id, started_at, seq)
      values ('run-1', ${SESSION}, ${PROJECT}, ${T0}, 1)`);
    await run(sql`insert into app_link_work (work_id, hub_task_id, project_id, session_id, title, goal, state, turn_id,
        attempts, max_attempts, seq, created_at, updated_at) values ('work-1', 'task-1', ${PROJECT}, ${SESSION}, 'Fix it',
        'It works', 'reported', 'm1', 1, 3, 1, ${T0}, ${T0})`);
    await run(sql`insert into app_link_publishes (publish_id, project_id, title, state, phase, pieces_sent,
        pieces_total, reported_failure, started_at, updated_at, organizations) values ('pub-1', ${PROJECT}, 'Site',
        'delivered', 'done', 3, 3, 0, ${T0}, ${T0}, '[{"id":"o","name":"O"}]')`);
    await run(sql`insert into app_link_hub_imports (import_id, local_import_id, name, state, reported, started_at,
        updated_at) values ('imp-1', 'local-1', 'Repo', 'imported', 1, ${T0}, ${T0})`);
    await run(sql`insert into app_link_hub_cards (id, kind, session_id, ref_id, part_json, status, created_at,
        updated_at) values ('hub-approval-ap1', 'approval', ${SESSION}, 'ap1', '{}', 'waiting', ${T0}, ${T0})`);
    await run(sql`insert into hub_people (link_id, subject, user_id, origin) values ('link', 'sub-1', ${LOCAL_USER_ID},
        'linked')`);
    await run(sql`insert into machines (id, owner_id, name, os, arch, tool_host_version, protocol, fingerprint)
      values ('hub-aaaaaaaaaaaaaaaaaaaaaaaa', ${LOCAL_USER_ID}, 'Agent', 'linux', 'agent', 'agent', '1.2', 'fp')`);
    await run(sql`insert into machine_hub_agents (agent_id, machine_id, max_level, offered_at, business_id)
      values ('agent-1', 'hub-aaaaaaaaaaaaaaaaaaaaaaaa', 'direct', ${T0}, 'biz-a')`);
    await handle.migrate(full);
  });

  afterAll(async () => {
    await handle.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('keeps the first link as the link "link", with every value it had', async () => {
    expect(
      await rows(sql`select id, install_id, hub_url, hub_name, owner_name, linked_by_user_id, hub_api_version,
        capabilities, heartbeat_ms, up_seq, public_key, private_key_sealed from app_links`),
    ).toEqual([
      {
        id: 'link',
        install_id: 'install-1',
        hub_url: 'https://hub-a.example',
        hub_name: 'Hub A',
        owner_name: 'Alex',
        linked_by_user_id: LOCAL_USER_ID,
        hub_api_version: '2.11',
        capabilities: ['hostedUi'],
        heartbeat_ms: 1000,
        up_seq: 7,
        public_key: 'pk',
        private_key_sealed: 'sealed',
      },
    ]);
    expect(await rows(sql`select link_id, hosted_ui from app_link_settings`)).toEqual([
      { link_id: 'link', hosted_ui: 0 },
    ]);
    expect(await rows(sql`select link_id, subject from hub_people`)).toEqual([{ link_id: 'link', subject: 'sub-1' }]);
  });

  it('makes every per-link row of before the first link’s, every value kept', async () => {
    expect(
      await rows(sql`select link_id, project_id, launch_site_job_id, business_id from app_link_project_jobs`),
    ).toEqual([{ link_id: 'link', project_id: PROJECT, launch_site_job_id: 'job-a', business_id: 'biz-a' }]);
    expect(await rows(sql`select link_id, hub_task_id, title from app_link_handoffs`)).toEqual([
      { link_id: 'link', hub_task_id: 'task-1', title: 'Fix it' },
    ]);
    expect(await rows(sql`select link_id, run_key, seq from app_link_turns`)).toEqual([
      { link_id: 'link', run_key: 'run-1', seq: 1 },
    ]);
    expect(await rows(sql`select link_id, work_id, state, seq, max_attempts from app_link_work`)).toEqual([
      { link_id: 'link', work_id: 'work-1', state: 'reported', seq: 1, max_attempts: 3 },
    ]);
    expect(
      await rows(sql`select link_id, publish_id, state, pieces_sent, organizations from app_link_publishes`),
    ).toEqual([
      {
        link_id: 'link',
        publish_id: 'pub-1',
        state: 'delivered',
        pieces_sent: 3,
        organizations: '[{"id":"o","name":"O"}]',
      },
    ]);
    expect(await rows(sql`select link_id, import_id, local_import_id from app_link_hub_imports`)).toEqual([
      { link_id: 'link', import_id: 'imp-1', local_import_id: 'local-1' },
    ]);
    expect(await rows(sql`select link_id, id, ref_id, status from app_link_hub_cards`)).toEqual([
      { link_id: 'link', id: 'hub-approval-ap1', ref_id: 'ap1', status: 'waiting' },
    ]);
    expect(
      await rows(sql`select link_id, agent_id, machine_id, max_level, business_id from machine_hub_agents`),
    ).toEqual([
      {
        link_id: 'link',
        agent_id: 'agent-1',
        machine_id: 'hub-aaaaaaaaaaaaaaaaaaaaaaaa',
        max_level: 'direct',
        business_id: 'biz-a',
      },
    ]);
  });

  it('stores a second link beside the first, but never the same hub or install twice', async () => {
    const insert = (id: string, install: string, url: string) =>
      run(sql`insert into app_links (id, install_id, hub_url, hub_name, owner_name, hub_version, hub_api_version,
          capabilities, heartbeat_ms, public_key, private_key_sealed, paired_at)
        values (${id}, ${install}, ${url}, 'Hub', 'Owner', '1.0.0', '2.11', '[]', 1000, 'pk', 'sealed', ${T0})`);
    await insert('9b1c', 'install-2', 'https://hub-b.example');
    expect((await rows(sql<{ id: string }>`select id from app_links order by id`)).map((row) => row.id)).toEqual([
      '9b1c',
      'link',
    ]);
    await expect(insert('9b1d', 'install-3', 'https://hub-a.example')).rejects.toThrow(/unique/i);
    await expect(insert('9b1e', 'install-1', 'https://hub-c.example')).rejects.toThrow(/unique/i);
    await expect(insert('link', 'install-4', 'https://hub-d.example')).rejects.toThrow(/unique/i);
  });

  it('keeps each link’s own setting, job, task, work number, publish, import and agent', async () => {
    await run(sql`insert into app_link_settings (link_id, hosted_ui) values ('9b1c', 1)`);
    expect(await rows(sql`select link_id, hosted_ui from app_link_settings order by link_id`)).toEqual([
      { link_id: '9b1c', hosted_ui: 1 },
      { link_id: 'link', hosted_ui: 0 },
    ]);
    // The same project on a job of each hub; the same task, work and report number of each hub.
    await run(sql`insert into app_link_project_jobs (link_id, project_id, launch_site_job_id, business_id, linked_by,
        linked_at) values ('9b1c', ${PROJECT}, 'job-b', 'biz-b', 'hub', ${T0})`);
    await run(sql`insert into app_link_handoffs (link_id, hub_task_id, project_id, session_id, message_id, title,
        handed_by, handed_at) values ('9b1c', 'task-1', ${PROJECT}, ${SESSION}, 'm2', 'Other', 'hub', ${T0})`);
    await run(sql`insert into app_link_work (link_id, work_id, hub_task_id, project_id, session_id, title, goal, state,
        turn_id, attempts, max_attempts, seq, created_at, updated_at) values ('9b1c', 'work-1', 'task-1', ${PROJECT},
        ${SESSION}, 'Other', 'Done', 'reporting', 'm2', 1, 3, 1, ${T0}, ${T0})`);
    await run(sql`insert into app_link_publishes (link_id, publish_id, project_id, title, state, phase, pieces_sent,
        pieces_total, reported_failure, started_at, updated_at) values ('9b1c', 'pub-1', ${PROJECT}, 'Site', 'building',
        'building', 0, 0, 0, ${T0}, ${T0})`);
    await run(sql`insert into app_link_hub_imports (link_id, import_id, local_import_id, name, state, reported,
        started_at, updated_at) values ('9b1c', 'imp-1', 'local-2', 'Repo', 'fetching', 0, ${T0}, ${T0})`);
    await run(sql`insert into machines (id, owner_id, name, os, arch, tool_host_version, protocol, fingerprint)
      values ('hub-bbbbbbbbbbbbbbbbbbbbbbbb', ${LOCAL_USER_ID}, 'Agent', 'linux', 'agent', 'agent', '1.2', 'fp')`);
    await run(sql`insert into machine_hub_agents (link_id, agent_id, machine_id, max_level, offered_at)
      values ('9b1c', 'agent-1', 'hub-bbbbbbbbbbbbbbbbbbbbbbbb', 'sandbox', ${T0})`);
    for (const table of [
      'app_link_project_jobs',
      'app_link_handoffs',
      'app_link_work',
      'app_link_publishes',
      'app_link_hub_imports',
      'machine_hub_agents',
    ]) {
      const counts = await rows(sql<{
        link_id: string;
        n: number;
      }>`select link_id, count(*) as n from ${sql.table(table)}
          group by link_id order by link_id`);
      expect(counts, table).toEqual([
        { link_id: '9b1c', n: 1 },
        { link_id: 'link', n: 1 },
      ]);
    }
    // Twice on one link is still refused: one job per project, one row per task, work id, report number and agent.
    await expect(
      run(sql`insert into app_link_project_jobs (link_id, project_id, launch_site_job_id, business_id, linked_by,
          linked_at) values ('9b1c', ${PROJECT}, 'job-c', 'biz-b', 'hub', ${T0})`),
    ).rejects.toThrow(/unique/i);
    await expect(
      run(sql`insert into app_link_work (link_id, work_id, hub_task_id, project_id, session_id, title, goal, state,
          turn_id, attempts, max_attempts, seq, created_at, updated_at) values ('9b1c', 'work-2', 'task-2', ${PROJECT},
          ${SESSION}, 'Other', 'Done', 'reporting', 'm3', 1, 3, 1, ${T0}, ${T0})`),
    ).rejects.toThrow(/unique/i);
    await expect(
      run(sql`insert into machine_hub_agents (link_id, agent_id, machine_id, max_level, offered_at)
        values ('9b1c', 'agent-1', 'hub-aaaaaaaaaaaaaaaaaaaaaaaa', 'none', ${T0})`),
    ).rejects.toThrow(/unique/i);
  });
});
