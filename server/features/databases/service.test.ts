/**
 * The databases store (./service.ts, rules in ./access.ts) on the real engine's tables: an organisation's databases
 * and deployments, their many-to-many links to its projects, their notes, who may see and manage them, and that no
 * secret is ever kept or answered.
 */
import { randomUUID } from 'node:crypto';
import { mkdtemp, realpath, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CodeProject } from '../../../src/api/contract/index.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID, type Principal } from '../../core/auth/principal.ts';
import { databaseTarget } from '../../core/config.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { addOrg, addPerson, personPrincipal } from '../../test/people.ts';
import * as store from './service.ts';

describe('databases and deployments (the store)', () => {
  let t: TestServer;
  let root: string;
  let me: Principal;
  let sqliteFile: string;
  let project: CodeProject;
  let second: CodeProject;
  const env = () => ({ db: t.handle.db, services: t.built.services });
  const reject = async (work: Promise<unknown>): Promise<string> => {
    try {
      await work;
    } catch (error) {
      return (error as { code?: string }).code ?? String(error);
    }
    return 'no error';
  };
  const newProject = async (name: string): Promise<CodeProject> => {
    const created = await t.request('POST', '/v1/code/projects', { body: { name, source: { kind: 'empty' } } });
    expect(created.statusCode, created.body).toBe(200);
    return created.json<CodeProject>();
  };

  beforeAll(async () => {
    root = await realpath(await mkdtemp(path.join(tmpdir(), 'cc-databases-')));
    t = await testServer({ PROJECTS_ROOT: path.join(root, 'projects') });
    me = await personPrincipal(t.handle.db, LOCAL_USER_ID, new Date(), LOCAL_ORG_ID);
    sqliteFile = path.join(root, 'shop.db');
    const file = new DatabaseSync(sqliteFile);
    file.exec('create table users (id integer primary key, email text)');
    file.close();
    await sql`insert into machines (id, owner_id, name, os, arch, tool_host_version, protocol, fingerprint)
      values ('db-box', ${LOCAL_USER_ID}, 'DB box', 'linux', 'x64', '1', '1', 'fp')`.execute(t.handle.db);
    const credential = await t.request('POST', '/v1/credentials', {
      body: {
        name: 'SHOP_PG',
        type: 'secret',
        fields: { value: 'postgresql://shop:hunter2-very-secret@db.internal/shop' },
        rules: { projectIds: null, tools: ['exec'], hosts: [], trusted: false, fillAnywhere: false },
      },
    });
    expect(credential.statusCode, credential.body).toBe(200);
    project = await newProject('shop');
    second = await newProject('admin-site');
  });
  afterAll(async () => t.close());

  it('adds a SQLite file and a PostgreSQL database by credential name; neither keeps a secret', async () => {
    const lite = await store.createDatabase(env(), me, {
      name: 'Shop file',
      engine: 'sqlite',
      filePath: sqliteFile,
      notes: 'WAL mode',
    });
    expect(lite).toMatchObject({
      orgId: LOCAL_ORG_ID,
      engine: 'sqlite',
      filePath: sqliteFile,
      notes: 'WAL mode',
      projectIds: [],
    });
    const pg = await store.createDatabase(env(), me, {
      name: 'Shop',
      engine: 'postgres',
      machineId: 'db-box',
      machineFolder: '/srv/work',
      credentialName: 'SHOP_PG',
    });
    expect(pg).toMatchObject({ machineId: 'db-box', credentialName: 'SHOP_PG', credentialOwnerId: LOCAL_USER_ID });
    const rows = await sql<Record<string, unknown>>`select * from linked_databases`.execute(t.handle.db);
    expect(JSON.stringify(rows.rows)).not.toContain('hunter2');
    expect(JSON.stringify(await store.listDatabases(env(), me))).not.toContain('hunter2');
    expect((await store.listDatabases(env(), me)).map((each) => each.name)).toEqual(['Shop', 'Shop file']);
  });

  it('refuses what is not a database it may open', async () => {
    const add = (input: Partial<store.DatabaseInput>) =>
      reject(store.createDatabase(env(), me, { name: randomUUID().slice(0, 8), engine: 'sqlite', ...input }));
    expect(await add({ filePath: 'relative.db' })).toBe('validation');
    expect(await add({ filePath: path.join(root, 'missing.db') })).toBe('validation');
    const text = path.join(root, 'notes.txt');
    await writeFile(text, 'not sqlite at all, just words');
    expect(await add({ filePath: text })).toBe('validation');
    // This app's own database is never linkable.
    expect(await add({ filePath: databaseTarget(t.built.services.config).url })).toBe('forbidden');
    const pg = {
      engine: 'postgres',
      machineId: 'db-box',
      machineFolder: '/srv/work',
      credentialName: 'SHOP_PG',
    } as const;
    expect(await add({ ...pg, credentialName: 'NOT_MINE' })).toBe('validation');
    expect(await add({ ...pg, machineId: 'no-such-box' })).toBe('validation');
    expect(await add({ ...pg, machineFolder: 'relative' })).toBe('validation');
    expect(await add({ name: 'Shop', filePath: sqliteFile })).toBe('conflict');
  });

  it('links many to many: a database serves several projects, a project links several databases', async () => {
    const [shop, file] = [...(await store.listDatabases(env(), me))];
    if (shop === undefined || file === undefined) throw new Error('no databases');
    await store.linkDatabase(env(), me, shop.id, project.id, true);
    await store.linkDatabase(env(), me, shop.id, second.id, true);
    const linked = await store.linkDatabase(env(), me, file.id, project.id, true);
    expect(linked.projectIds).toEqual([project.id]);
    expect((await store.getDatabase(env(), me, shop.id)).projectIds).toEqual([project.id, second.id]);
    // Linking twice keeps one link.
    expect((await store.linkDatabase(env(), me, shop.id, project.id, true)).projectIds).toHaveLength(2);
    const resources = await store.projectResources(env(), me, project.id);
    expect(resources.databases.map((each) => each.name)).toEqual(['Shop', 'Shop file']);
    expect((await store.linkDatabase(env(), me, shop.id, second.id, false)).projectIds).toEqual([project.id]);
    expect((await store.projectResources(env(), me, second.id)).databases).toEqual([]);
    expect(await reject(store.linkDatabase(env(), me, shop.id, randomUUID(), true))).toBe('not_found');
  });

  it('keeps deployments of the deploy desk by target id, with notes, linked to projects', async () => {
    const hub = await store.createDeployment(env(), me, {
      targetId: 'shophub',
      url: 'https://shop.example',
      notes: 'Restart the worker after.',
    });
    const casa = await store.createDeployment(env(), me, { targetId: 'home-lab' });
    await store.linkDeployment(env(), me, hub.id, project.id, true);
    await store.linkDeployment(env(), me, casa.id, project.id, true);
    expect((await store.projectResources(env(), me, project.id)).deployments.map((each) => each.targetId)).toEqual([
      'home-lab',
      'shophub',
    ]);
    const noted = await store.updateDeployment(env(), me, casa.id, { notes: 'Never on Fridays.' });
    expect(noted.notes).toBe('Never on Fridays.');
    expect(await reject(store.createDeployment(env(), me, { targetId: 'shophub' }))).toBe('conflict');
    expect(await reject(store.createDeployment(env(), me, { targetId: 'Bad Id' }))).toBe('validation');
    expect(await reject(store.updateDeployment(env(), me, casa.id, { url: 'javascript:alert(1)' }))).toBe('validation');
    await store.deleteDeployment(env(), me, casa.id);
    expect((await store.listDeployments(env(), me)).map((each) => each.targetId)).toEqual(['shophub']);
  });

  it('is the organisation’s: members see, managers change, anyone else finds nothing', async () => {
    const org = await addOrg(t.handle.db, 'Team');
    await sql`insert into org_members (org_id, user_id, role_id) values (${org}, ${LOCAL_USER_ID}, 'owner')`.execute(
      t.handle.db,
    );
    const memberId = await addPerson(t.handle.db, { name: 'Member', orgs: [{ orgId: org, role: 'member' }] });
    const guestId = await addPerson(t.handle.db, { name: 'Guest', orgs: [{ orgId: org, role: 'guest' }] });
    const owner = await personPrincipal(t.handle.db, LOCAL_USER_ID, new Date(), org);
    const member = await personPrincipal(t.handle.db, memberId, new Date(), org);
    const guest = await personPrincipal(t.handle.db, guestId, new Date(), org);
    const made = await store.createDeployment(env(), owner, { targetId: 'team-site', notes: 'Team notes' });
    expect((await store.listDeployments(env(), member)).map((each) => each.notes)).toEqual(['Team notes']);
    expect((await store.listDeployments(env(), guest)).map((each) => each.targetId)).toEqual(['team-site']);
    expect(await reject(store.updateDeployment(env(), member, made.id, { notes: 'x' }))).toBe('forbidden');
    expect(await reject(store.createDeployment(env(), member, { targetId: 'mine' }))).toBe('forbidden');
    // A member is no admin of this app: no SQLite file of this machine.
    expect(
      await reject(store.createDatabase(env(), member, { name: 'f', engine: 'sqlite', filePath: sqliteFile })),
    ).toBe('forbidden');
    // The personal organisation's rows are not the team's, and the team's are not the personal view's.
    expect((await store.listDatabases(env(), owner)).map((each) => each.name)).toEqual([]);
    expect((await store.listDeployments(env(), me)).map((each) => each.targetId)).toEqual(['shophub']);
    expect(await reject(store.getDeployment(env(), me, made.id))).toBe('not_found');
    // A project of another organisation is never linked.
    expect(await reject(store.linkDeployment(env(), owner, made.id, project.id, true))).toBe('validation');
  });

  it('removing a database removes its links, never the projects', async () => {
    const file = (await store.listDatabases(env(), me)).find((each) => each.engine === 'sqlite');
    if (file === undefined) throw new Error('no file');
    await store.deleteDatabase(env(), me, file.id);
    expect((await store.projectResources(env(), me, project.id)).databases.map((each) => each.name)).toEqual(['Shop']);
  });
});
