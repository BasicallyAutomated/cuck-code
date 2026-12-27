/**
 * Who changes every spend limit once there are people (accounts phase 2b, ./service.ts › mayChangeLimit): any admin
 * of this app (`isServerAdmin`), not only the first person; a second person who is neither an admin of this app nor
 * a manager of the organisation (`org.manage`) is refused.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testServer, type TestServer } from '../../test/harness.ts';
import { addPerson, personPrincipal } from '../../test/people.ts';
import { LOCAL_ORG_ID, localPrincipal } from '../auth/local.ts';
import { mayChangeLimit } from './service.ts';

describe('spend limits: changed by an admin of this app', () => {
  let t: TestServer;
  let member: string;
  let admin: string;

  beforeAll(async () => {
    t = await testServer();
    // Plain members of the first person's organisation: no `org.manage` there.
    member = await addPerson(t.handle.db, { name: 'Bea', orgs: [{ orgId: LOCAL_ORG_ID, role: 'member' }] });
    admin = await addPerson(t.handle.db, { name: 'Cy', orgs: [{ orgId: LOCAL_ORG_ID, role: 'member' }], admin: true });
  });
  afterAll(async () => t.close());

  it('refuses a second person who is not an admin, for the app and for a server project', async () => {
    const principal = await personPrincipal(t.handle.db, member, t.now(), LOCAL_ORG_ID);
    expect(principal.org?.roleId).toBe('member');
    expect(mayChangeLimit(principal, { scopeKind: 'app' }, null)).toBe(false);
    const server = { scope: 'server' as const, ownerId: null, orgId: null };
    expect(mayChangeLimit(principal, { scopeKind: 'project' }, server)).toBe(false);
  });

  it('lets a second admin change any of them, as the first person may', async () => {
    const principal = await personPrincipal(t.handle.db, admin, t.now(), LOCAL_ORG_ID);
    expect(principal.org?.roleId).toBe('member');
    expect(mayChangeLimit(principal, { scopeKind: 'app' }, null)).toBe(true);
    const server = { scope: 'server' as const, ownerId: null, orgId: null };
    expect(mayChangeLimit(principal, { scopeKind: 'project' }, server)).toBe(true);
    expect(mayChangeLimit(await localPrincipal(t.handle.db, t.now()), { scopeKind: 'app' }, null)).toBe(true);
  });
});
