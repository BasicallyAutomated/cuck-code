/**
 * The databases contract over HTTP (./routes.ts): add, list, change notes, link and unlink to projects, a project's
 * linked resources, the deploy desk's targets as choices, the organisation's role checks, and no secret in an answer.
 */
import { mkdtemp, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  CodeProject,
  LinkedDatabase,
  LinkedDatabaseList,
  LinkedDeployment,
  LinkedDeploymentList,
  ProjectResources,
} from '../../../src/api/contract/index.ts';
import { LOCAL_ORG_ID } from '../../core/auth/principal.ts';
import { forwardedPerson } from '../../core/http/client-ip.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { addPerson } from '../../test/people.ts';
import { deskSeams } from './views.ts';

describe('databases and deployments over HTTP', () => {
  let t: TestServer;
  let root: string;
  let project: CodeProject;
  let file: string;
  const ok = async <T>(
    method: string,
    url: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ): Promise<T> => {
    const answer = await t.request(method, url, { headers, ...(body === undefined ? {} : { body }) });
    expect(answer.statusCode, answer.body).toBe(200);
    return answer.json<T>();
  };

  beforeAll(async () => {
    root = await realpath(await mkdtemp(path.join(tmpdir(), 'cc-databases-http-')));
    t = await testServer({ PROJECTS_ROOT: path.join(root, 'projects') });
    deskSeams.targets = () => [
      { id: 'shophub', name: 'shop.example' },
      { id: 'home-lab', name: 'hub.example' },
    ];
    file = path.join(root, 'cache.db');
    const made = new DatabaseSync(file);
    made.exec('create table items (id integer primary key)');
    made.close();
    project = await ok<CodeProject>('POST', '/v1/code/projects', { name: 'autohub', source: { kind: 'empty' } });
  });
  afterAll(async () => {
    deskSeams.targets = null;
    await t.close();
  });

  it('adds a database, keeps its notes and links it to a project', async () => {
    const made = await ok<LinkedDatabase>('POST', '/v1/databases', { name: 'Cache', engine: 'sqlite', filePath: file });
    expect(made).toMatchObject({ name: 'Cache', engine: 'sqlite', filePath: file, notes: '', canManage: true });
    const noted = await ok<LinkedDatabase>('PATCH', `/v1/databases/${made.id}`, { notes: 'Rebuilt nightly.' });
    expect(noted.notes).toBe('Rebuilt nightly.');
    const linked = await ok<LinkedDatabase>('PUT', `/v1/databases/${made.id}/projects/${project.id}`);
    expect(linked.projectIds).toEqual([project.id]);
    const listed = await ok<LinkedDatabaseList>('GET', '/v1/databases');
    expect(listed.databases.map((each) => [each.name, each.projectIds])).toEqual([['Cache', [project.id]]]);
    const resources = await ok<ProjectResources>('GET', `/v1/code/projects/${project.id}/resources`);
    expect(resources.databases.map((each) => each.notes)).toEqual(['Rebuilt nightly.']);
    const unlinked = await ok<LinkedDatabase>('DELETE', `/v1/databases/${made.id}/projects/${project.id}`);
    expect(unlinked.projectIds).toEqual([]);
  });

  it('lists the deploy desk’s targets as choices and names a deployment from the desk', async () => {
    const hub = await ok<LinkedDeployment>('POST', '/v1/deployments', {
      targetId: 'shophub',
      url: 'https://shop.example',
      notes: 'Restart the queue worker after.',
    });
    expect(hub).toMatchObject({ name: 'shop.example', onDesk: true, canManage: true });
    const gone = await ok<LinkedDeployment>('POST', '/v1/deployments', { targetId: 'old-site' });
    expect(gone).toMatchObject({ name: 'old-site', onDesk: false });
    await ok('PUT', `/v1/deployments/${hub.id}/projects/${project.id}`);
    const list = await ok<LinkedDeploymentList>('GET', '/v1/deployments');
    expect(list.targets).toEqual([
      { id: 'shophub', name: 'shop.example', linked: true },
      { id: 'home-lab', name: 'hub.example', linked: false },
    ]);
    const resources = await ok<ProjectResources>('GET', `/v1/code/projects/${project.id}/resources`);
    expect(resources.deployments.map((each) => [each.targetId, each.notes])).toEqual([
      ['shophub', 'Restart the queue worker after.'],
    ]);
    expect((await t.request('DELETE', `/v1/deployments/${gone.id}`)).statusCode).toBe(200);
  });

  it('refuses bad input and answers another person’s organisation as not there', async () => {
    expect((await t.request('POST', '/v1/databases', { body: { name: 'x', engine: 'mysql' } })).statusCode).toBe(400);
    expect((await t.request('POST', '/v1/deployments', { body: { targetId: 'Not An Id' } })).statusCode).toBe(400);
    const stranger = await addPerson(t.handle.db, { name: 'Stranger' });
    const as = forwardedPerson(stranger) as Record<string, string>;
    const listed = await ok<LinkedDatabaseList>('GET', '/v1/databases', undefined, as);
    expect(listed.databases).toEqual([]);
    const id = (await ok<LinkedDatabaseList>('GET', '/v1/databases')).databases[0]?.id ?? '';
    expect((await t.request('PATCH', `/v1/databases/${id}`, { headers: as, body: { notes: 'mine' } })).statusCode).toBe(
      404,
    );
    // A guest of the personal organisation sees, never changes.
    const guest = await addPerson(t.handle.db, { name: 'Guest', orgs: [{ orgId: LOCAL_ORG_ID, role: 'guest' }] });
    const guestAs = { ...(forwardedPerson(guest) as Record<string, string>), 'x-cuck-account': LOCAL_ORG_ID };
    const seen = await ok<LinkedDatabaseList>('GET', '/v1/databases', undefined, guestAs);
    expect(seen.databases.map((each) => [each.name, each.canManage])).toEqual([['Cache', false]]);
    expect(
      (await t.request('PATCH', `/v1/databases/${id}`, { headers: guestAs, body: { notes: 'x' } })).statusCode,
    ).toBe(403);
    const rows = await sql<{ n: number }>`select count(*) as n from linked_databases where notes = 'x'`.execute(
      t.handle.db,
    );
    expect(Number(rows.rows[0]?.n)).toBe(0);
  });
});
