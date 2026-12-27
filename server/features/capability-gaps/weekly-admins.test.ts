/**
 * Who the weekly missing-tools summary goes to once there are people (accounts phase 2b, ./service.ts › runWeekly):
 * every admin of this app (their `server_admins` rows and the first person, each once), never a person who is not
 * an admin, never a disabled admin.
 */
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testServer, type TestServer } from '../../test/harness.ts';
import { addPerson } from '../../test/people.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID, localPrincipal } from '../auth/local.ts';
import { notificationsDb } from '../notifications/repo.ts';
import { capabilityGapSink, runWeekly } from './service.ts';

describe('the weekly missing-tools summary: to every admin of this app', () => {
  let t: TestServer;
  let admin: string;
  let member: string;
  let disabledAdmin: string;

  beforeAll(async () => {
    t = await testServer();
    admin = await addPerson(t.handle.db, { name: 'Cy', orgs: [{ orgId: LOCAL_ORG_ID, role: 'member' }], admin: true });
    member = await addPerson(t.handle.db, { name: 'Bea', orgs: [{ orgId: LOCAL_ORG_ID, role: 'owner' }] });
    disabledAdmin = await addPerson(t.handle.db, { name: 'Dee', admin: true, disabledAt: t.now() });
    // The first person's own row (onboarding writes it): they are still told once.
    await sql`insert into server_admins (user_id) values (${LOCAL_USER_ID})`.execute(t.handle.db);
  });
  afterAll(async () => t.close());

  it('tells the first person and every other enabled admin, once each', async () => {
    const sink = capabilityGapSink(t.built.services, await localPrincipal(t.handle.db, t.now()));
    const at = { sessionId: 's1', projectId: 'p1', signal: new AbortController().signal };
    expect((await sink.report({ wanted: 'Export to CSV', blockedBy: 'no tool' }, at)).recorded).toBe(true);
    // To the Monday after this week, 09:00 UTC: this week's gaps are last week's then.
    const now = t.now();
    const daysToMonday = (8 - now.getUTCDay()) % 7 || 7;
    t.advance(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + daysToMonday, 9) - now.getTime());
    expect(await runWeekly(t.built.services)).toMatchObject({ summaries: 1, notified: 2 });
    const told = await notificationsDb(t.handle.db)
      .selectFrom('notifications')
      .select('user_id')
      .where('title', '=', 'Missing tools this week')
      .execute();
    expect(told.map((row) => row.user_id).sort()).toEqual([LOCAL_USER_ID, admin].sort());
    expect(told.map((row) => row.user_id)).not.toContain(member);
    expect(told.map((row) => row.user_id)).not.toContain(disabledAdmin);
  });
});
