/**
 * Who manages a server project's secrets once there are people (accounts phase 2b, ./rights.ts › DEFAULT_RIGHTS):
 * any admin of this app (`isServerAdmin`), not only the first person; a second person who is not an admin (and not
 * one of the project's members) cannot reach the project at all.
 */
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CodeProject } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { addPerson, personPrincipal } from '../../test/people.ts';
import { LOCAL_ORG_ID, localPrincipal } from '../auth/local.ts';
import { DEFAULT_RIGHTS } from './rights.ts';

const TOKEN = randomBytes(24).toString('hex');

describe('project secrets: a server project is managed by an admin of this app', () => {
  let t: TestServer;
  let root: string;
  let project: CodeProject;
  let member: string;
  let admin: string;

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-secrets-admins-'));
    t = await testServer({ LOCAL_TOKEN: TOKEN, PROJECTS_ROOT: root });
    const made = await t.request('POST', '/v1/code/projects', {
      token: TOKEN,
      body: { name: 'Shared', scope: 'server', source: { kind: 'empty' } },
    });
    expect(made.statusCode, made.body).toBe(200);
    project = made.json<CodeProject>();
    expect(project.scope).toBe('server');
    member = await addPerson(t.handle.db, { name: 'Bea', orgs: [{ orgId: LOCAL_ORG_ID, role: 'member' }] });
    admin = await addPerson(t.handle.db, { name: 'Cy', orgs: [{ orgId: LOCAL_ORG_ID, role: 'member' }], admin: true });
  });
  afterAll(async () => {
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  it('refuses a second person who is not an admin (the project is not theirs to see)', async () => {
    const principal = await personPrincipal(t.handle.db, member, t.now(), LOCAL_ORG_ID);
    await expect(DEFAULT_RIGHTS.project(t.handle.db, t.built.services, principal, project.id)).rejects.toMatchObject({
      code: 'not_found',
    });
  });

  it('lets a second admin manage them, as the first person does', async () => {
    const principal = await personPrincipal(t.handle.db, admin, t.now(), LOCAL_ORG_ID);
    const rights = await DEFAULT_RIGHTS.project(t.handle.db, t.built.services, principal, project.id);
    expect(rights).toMatchObject({ manage: true, place: { scope: 'server' } });
    const first = await localPrincipal(t.handle.db, t.now());
    expect(await DEFAULT_RIGHTS.project(t.handle.db, t.built.services, first, project.id)).toMatchObject({
      manage: true,
    });
  });
});
