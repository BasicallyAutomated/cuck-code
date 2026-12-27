/**
 * Approval assignees once there are people (accounts phase 2b, ./service.ts › checkAssignee, usersOf): a member of the
 * card's organisation, or one of its fixed roles that someone there holds, which stands for every enabled member
 * holding it (each is told); a person outside the organisation, a disabled one, or a role nobody holds is refused.
 */
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ApprovalCreated, ApprovalRequest, TrustPolicy } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { addOrg, addPerson, disablePerson } from '../../test/people.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID } from '../auth/local.ts';
import { notificationsDb } from '../notifications/repo.ts';

const TOKEN = randomBytes(24).toString('hex');

describe('approval assignees: the organisation’s members and roles', () => {
  let t: TestServer;
  let bea: string;
  let cy: string;
  let outsider: string;

  beforeAll(async () => {
    t = await testServer({ LOCAL_TOKEN: TOKEN });
    const policy = await t.request('POST', '/v1/approval-policies', {
      token: TOKEN,
      body: { scope: 'org', subject: { kind: 'default', id: null, name: null }, level: 'ask_all' },
    });
    expect(policy.statusCode, policy.body).toBe(200);
    expect(policy.json<TrustPolicy>().level).toBe('ask_all');
    bea = await addPerson(t.handle.db, { name: 'Bea', orgs: [{ orgId: LOCAL_ORG_ID, role: 'member' }] });
    cy = await addPerson(t.handle.db, { name: 'Cy', orgs: [{ orgId: LOCAL_ORG_ID, role: 'owner' }] });
    const elsewhere = await addOrg(t.handle.db, 'Elsewhere');
    outsider = await addPerson(t.handle.db, { name: 'Dee', orgs: [{ orgId: elsewhere, role: 'owner' }] });
  });
  afterAll(async () => t.close());

  const file = async (): Promise<ApprovalRequest> => {
    const response = await t.request('POST', '/v1/approvals', {
      token: TOKEN,
      body: {
        tool: 'shell.run',
        title: 'Run the migration',
        args: { command: 'pnpm db:migrate' },
        preview: { kind: 'command', data: {} },
        risk: 'low',
        source: 'agent',
        requester: { kind: 'agent', id: 'local-agent', name: 'Your agent', ownerId: LOCAL_USER_ID },
      },
    });
    expect(response.statusCode, response.body).toBe(200);
    return response.json<ApprovalCreated>().approval;
  };
  const reassign = (approval: ApprovalRequest, assignee: Record<string, string>) =>
    t.request('POST', `/v1/approvals/${approval.id}/assignee`, { token: TOKEN, body: { assignee } });
  const toldAbout = async (userId: string, approval: ApprovalRequest): Promise<number> =>
    (
      await notificationsDb(t.handle.db)
        .selectFrom('notifications')
        .select('subject')
        .where('user_id', '=', userId)
        .where('org_id', '=', LOCAL_ORG_ID)
        .execute()
    ).filter((row) => JSON.stringify(row.subject).includes(approval.id)).length;

  it('hands a card to a role someone holds, and tells each member holding it', async () => {
    const approval = await file();
    const toMembers = await reassign(approval, { kind: 'role', id: 'member', name: '' });
    expect(toMembers.statusCode, toMembers.body).toBe(200);
    expect(toMembers.json<ApprovalRequest>().assignee).toEqual({ kind: 'role', id: 'member', name: 'Member' });
    expect(await toldAbout(bea, approval)).toBe(1);
    const toOwners = await reassign(approval, { kind: 'role', id: 'owner', name: '' });
    expect(toOwners.json<ApprovalRequest>().assignee).toEqual({ kind: 'role', id: 'owner', name: 'Owner' });
    expect(await toldAbout(cy, approval)).toBe(1);
    expect(await toldAbout(LOCAL_USER_ID, approval)).toBeGreaterThanOrEqual(1);
  });

  it('hands a card to a member of the organisation by name', async () => {
    const approval = await file();
    const toBea = await reassign(approval, { kind: 'user', id: bea, name: '' });
    expect(toBea.statusCode, toBea.body).toBe(200);
    expect(toBea.json<ApprovalRequest>().assignee).toEqual({ kind: 'user', id: bea, name: 'Bea' });
  });

  it('refuses someone outside the organisation, a disabled member, and a role nobody holds', async () => {
    const approval = await file();
    const refused = async (assignee: Record<string, string>) => {
      const response = await reassign(approval, assignee);
      expect(response.statusCode, response.body).toBe(400);
      expect(response.json<{ error: { code: string } }>().error.code).toBe('validation');
    };
    await refused({ kind: 'user', id: outsider, name: '' });
    await refused({ kind: 'role', id: 'guest', name: '' });
    await refused({ kind: 'role', id: 'nobody', name: '' });
    await disablePerson(t.handle.db, bea, t.now());
    await refused({ kind: 'user', id: bea, name: '' });
    await refused({ kind: 'role', id: 'member', name: '' });
  });
});
