/**
 * "This machine"'s terminal stays the install owner's once there are people (accounts phase 2b, ./host-terminal.ts ›
 * mayOpenHostTerminal): a raw shell on the server is the first person's only, so a second admin of this app is
 * refused it even pressing it themselves at their own page, and so is any other person.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { isServerAdmin, LOCAL_SESSION_ID } from '../../core/auth/principal.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { addPerson, personPrincipal } from '../../test/people.ts';
import { LOCAL_ORG_ID, localPrincipal } from '../auth/local.ts';
import { mayOpenHostTerminal } from './host-terminal.ts';

describe('this machine’s terminal: the install’s owner only', () => {
  let t: TestServer;
  let admin: string;
  let member: string;

  beforeAll(async () => {
    t = await testServer();
    admin = await addPerson(t.handle.db, { name: 'Cy', orgs: [{ orgId: LOCAL_ORG_ID, role: 'owner' }], admin: true });
    member = await addPerson(t.handle.db, { name: 'Bea', orgs: [{ orgId: LOCAL_ORG_ID, role: 'owner' }] });
  });
  afterAll(async () => t.close());

  it('refuses a second admin, pressing it themselves at their own page', async () => {
    const principal = await personPrincipal(t.handle.db, admin, t.now(), LOCAL_ORG_ID);
    expect(isServerAdmin(principal)).toBe(true);
    expect(principal.sessionId).toBe(LOCAL_SESSION_ID);
    expect(mayOpenHostTerminal(principal, true)).toBe(false);
  });

  it('refuses a second person who is not an admin', async () => {
    const principal = await personPrincipal(t.handle.db, member, t.now(), LOCAL_ORG_ID);
    expect(mayOpenHostTerminal(principal, true)).toBe(false);
  });

  it('still opens for the first person', async () => {
    expect(mayOpenHostTerminal(await localPrincipal(t.handle.db, t.now()), true)).toBe(true);
  });
});
