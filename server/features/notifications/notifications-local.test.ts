/**
 * The notification center in LOCAL mode (SQLite, one person): the `notify` hook stores, pushes `notification.created`
 * over realtime and queues no delivery (the local channel set has no mail: server/core/notification-channels.ts);
 * list, count, mark read and cursor pages. The second-person and organisation-switch parts of
 * ./notifications.test.ts are the old hosted build's.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AppNotification, CursorPage } from '../../../src/api/contract/index.ts';
import type { NewNotification } from '../../core/events.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID } from '../auth/local.ts';
import { realtimeDb } from '../realtime/repo.ts';

const TOKEN = randomBytes(24).toString('hex');

describe('notifications (local mode, sqlite)', () => {
  let t: TestServer;

  beforeAll(async () => {
    // NOTIFICATIONS_EMAIL on: local mode still has no mail channel to send through.
    t = await testServer({ LOCAL_TOKEN: TOKEN, NOTIFICATIONS_EMAIL: 'true' });
  });
  afterAll(async () => t.close());

  const notify = async (title: string, extra: Partial<NewNotification> = {}) => {
    await t.built.services.hooks.notify(t.handle.db, {
      userId: LOCAL_USER_ID,
      orgId: null,
      kind: 'system',
      title,
      body: `${title} body`,
      ...extra,
    });
    t.advance(1000);
  };
  const get = (url: string) => t.request('GET', url, { token: TOKEN });
  const list = async (query = 'limit=20') =>
    (await get(`/v1/notifications?${query}`)).json<CursorPage<AppNotification>>();
  const count = async () => (await get('/v1/notifications/count')).json<{ unreadCount: number }>().unreadCount;
  const mark = async (body: unknown) =>
    (await t.request('POST', '/v1/notifications/read', { token: TOKEN, body })).json<{ unreadCount: number }>()
      .unreadCount;

  it('stores, lists (ascending), counts and marks read', async () => {
    await notify('one', { subject: { kind: 'task', id: 't1', parentId: 'p1' } });
    await notify('two', { orgId: LOCAL_ORG_ID });
    const page = await list();
    expect(page.data.map((n) => n.title)).toEqual(['one', 'two']);
    expect(page.data[0]).toMatchObject({ kind: 'system', body: 'one body', readAt: null, subject: { kind: 'task' } });
    expect(page.data[1]).not.toHaveProperty('subject');
    expect(await count()).toBe(2);
    const [first] = page.data;
    // Unknown and malformed ids are ignored.
    expect(await mark({ ids: [randomUUID(), 'not-an-id'] })).toBe(2);
    expect(await mark({ ids: [first?.id] })).toBe(1);
    expect((await list()).data[0]?.readAt).not.toBeNull();
    expect(await mark({ all: true })).toBe(0);
  });

  it('lists only the person in their organisation (a row for anyone else is never read)', async () => {
    // Planted rows the local person must not see: another organisation's, and one for nobody here.
    const elsewhere = randomUUID();
    await t.handle.db
      .$extendTables<{ orgs: { id: string; name: string } }>()
      .insertInto('orgs')
      .values({ id: elsewhere, name: 'Elsewhere' })
      .execute();
    await notify('in elsewhere', { orgId: elsewhere });
    expect((await list()).data.map((n) => n.title)).not.toContain('in elsewhere');
    expect(await count()).toBe(0);
  });

  it('pages by cursor (no cursor = the newest), and refuses a bad limit or cursor', async () => {
    await mark({ all: true });
    const seen = new Set((await list('limit=50')).data.map((n) => n.id));
    for (const title of ['c1', 'c2', 'c3', 'c4', 'c5']) await notify(title);
    const newest = await list('limit=2');
    expect(newest.data.map((n) => n.title)).toEqual(['c4', 'c5']);
    const older = await list(`limit=2&before=${newest.prevCursor ?? ''}`);
    expect(older.data.map((n) => n.title)).toEqual(['c2', 'c3']);
    const oldest = await list(`limit=3&before=${older.prevCursor ?? ''}`);
    expect(oldest.data.filter((n) => !seen.has(n.id)).map((n) => n.title)).toEqual(['c1']);
    const newer = await list(`limit=2&after=${older.nextCursor ?? ''}`);
    expect(newer.data.map((n) => n.title)).toEqual(['c4', 'c5']);
    for (const query of ['limit=0', 'limit=abc', 'limit=2&before=garbage', 'limit=2&before=a&after=b']) {
      const res = await get(`/v1/notifications?${query}`);
      expect(res.json<{ error: { code: string } }>().error.code, query).toBe('validation');
    }
  });

  it('pushes notification.created over realtime and queues no delivery (no mail channel here)', async () => {
    await notify('hello you');
    const events = await realtimeDb(t.handle.db).selectFrom('realtime_events').select(['user_ids', 'event']).execute();
    const pushed = events.find(
      (row) => row.user_ids?.includes(LOCAL_USER_ID) === true && JSON.stringify(row.event).includes('hello you'),
    );
    expect(pushed?.event).toMatchObject({ type: 'notification.created', notification: { title: 'hello you' } });
    const jobs = await t.handle.db
      .selectFrom('jobs')
      .select('type')
      .where('type', '=', 'notifications.deliver')
      .execute();
    expect(jobs).toEqual([]);
    expect(t.built.services.hooks.notificationChannels()).toEqual([]);
  });

  it('needs the launch token', async () => {
    expect((await t.request('GET', '/v1/notifications?limit=5')).statusCode).toBe(401);
    expect((await t.request('GET', '/v1/notifications?limit=5', { token: 'x'.repeat(48) })).statusCode).toBe(401);
  });
});
