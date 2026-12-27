/**
 * Accounts phase 5 (./writers.ts): who may change a project, for this machine's safety. The first person's own
 * project, and an organisation's whose project-making members are all admins, are admin-only; a non-admin owner, a
 * non-admin organisation member whose role makes projects, or a non-admin added as a member makes it theirs too.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CodeProject } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { addOrg, addPerson } from '../../test/people.ts';
import { LOCAL_USER_ID } from '../auth/local.ts';
import type { ProjectPlace } from '../storage/root.ts';
import { nonAdminsMayWrite, projectWriters } from './writers.ts';

describe('who may change a project (accounts phase 5)', () => {
  let t: TestServer;
  let cy: string;
  let bea: string;
  let acme: string;
  let staff: string;
  let own: CodeProject;

  beforeAll(async () => {
    t = await testServer();
    acme = await addOrg(t.handle.db, 'Acme');
    staff = await addOrg(t.handle.db, 'Staff');
    cy = await addPerson(t.handle.db, { name: 'Cy', admin: true, orgs: [{ orgId: staff, role: 'owner' }] });
    bea = await addPerson(t.handle.db, { name: 'Bea', orgs: [{ orgId: acme, role: 'member' }] });
    own = (
      await t.request('POST', '/v1/code/projects', {
        token: t.local.accessToken,
        body: { name: 'Own', scope: 'personal', source: { kind: 'empty' } },
      })
    ).json<CodeProject>();
  });
  afterAll(async () => t.close());

  const personal = (): ProjectPlace => ({ id: own.id, scope: 'personal', orgId: null, ownerId: LOCAL_USER_ID });

  it('the first person’s own project and an admins-only organisation’s are admin-only', async () => {
    expect(await nonAdminsMayWrite(t.handle.db, personal())).toBe(false);
    const staffs: ProjectPlace = { id: own.id, scope: 'org', orgId: staff, ownerId: null };
    expect([...(await projectWriters(t.handle.db, staffs))]).toEqual([cy]);
    expect(await nonAdminsMayWrite(t.handle.db, staffs)).toBe(false);
  });

  it('a non-admin owner, organisation member who makes projects, or added member makes it theirs too', async () => {
    expect(await nonAdminsMayWrite(t.handle.db, { ...personal(), ownerId: bea })).toBe(true);
    const acmes: ProjectPlace = { id: own.id, scope: 'org', orgId: acme, ownerId: null };
    expect([...(await projectWriters(t.handle.db, acmes))]).toEqual([bea]);
    expect(await nonAdminsMayWrite(t.handle.db, acmes)).toBe(true);
    const added = await t.request('POST', `/v1/code/projects/${own.id}/members`, {
      token: t.local.accessToken,
      body: { userId: bea },
    });
    expect(added.statusCode, added.body).toBe(200);
    expect(await nonAdminsMayWrite(t.handle.db, personal())).toBe(true);
  });
});
