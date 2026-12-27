/**
 * Whose accept opens the way for a deploy card once there are people (accounts phase 2b, ./local.ts ›
 * decidedByAdmin): a person who is one of this app's admins (a `server_admins` row, or the first person), so a
 * second admin's decision counts; a person who is not an admin, a disabled admin, or anything but a person (a
 * policy, a grant, the clock) never does.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ApprovalDecider, ApprovalDecision } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { addPerson, disablePerson } from '../../test/people.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID } from '../auth/local.ts';
import { decidedByAdmin } from './local.ts';

const decision = (decidedBy: ApprovalDecider): ApprovalDecision => ({
  actionId: 'approve',
  effect: 'approve',
  scope: 'once',
  editedArgs: null,
  comment: null,
  payload: null,
  decidedBy,
  decidedAt: '2026-12-02T12:00:00.000Z',
  approvedArgsHash: 'hash',
});
const byUser = (id: string): ApprovalDecision => decision({ kind: 'user', id, name: 'Someone' });

describe('a deploy card’s decision counts when an admin made it', () => {
  let t: TestServer;
  let admin: string;
  let member: string;

  beforeAll(async () => {
    t = await testServer();
    admin = await addPerson(t.handle.db, { name: 'Cy', orgs: [{ orgId: LOCAL_ORG_ID, role: 'admin' }], admin: true });
    member = await addPerson(t.handle.db, { name: 'Bea', orgs: [{ orgId: LOCAL_ORG_ID, role: 'owner' }] });
  });
  afterAll(async () => t.close());

  it('counts a second admin’s decision, and the first person’s', async () => {
    expect(await decidedByAdmin(t.built.services, byUser(admin))).toBe(true);
    expect(await decidedByAdmin(t.built.services, byUser(LOCAL_USER_ID))).toBe(true);
  });

  it('never counts a person who is not an admin, an unknown person, or no person at all', async () => {
    expect(await decidedByAdmin(t.built.services, byUser(member))).toBe(false);
    expect(await decidedByAdmin(t.built.services, byUser(randomUUID()))).toBe(false);
    expect(await decidedByAdmin(t.built.services, decision({ kind: 'policy', id: randomUUID(), name: null }))).toBe(
      false,
    );
    expect(await decidedByAdmin(t.built.services, decision({ kind: 'grant', id: randomUUID(), name: null }))).toBe(
      false,
    );
    expect(await decidedByAdmin(t.built.services, decision({ kind: 'expiry', id: null, name: null }))).toBe(false);
    expect(await decidedByAdmin(t.built.services, null)).toBe(false);
  });

  it('stops counting an admin once they are disabled', async () => {
    await disablePerson(t.handle.db, admin, t.now());
    expect(await decidedByAdmin(t.built.services, byUser(admin))).toBe(false);
  });
});
