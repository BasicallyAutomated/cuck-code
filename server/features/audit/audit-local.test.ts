/**
 * The audit log in LOCAL mode (SQLite, one person, L.7): the same chain, paging, filters, export and verification as
 * ./audit.test.ts, through the real routes, plus the append-only triggers of ./migrations/0002_local_audit.sql and
 * tamper detection with them dropped. The guest and outsider parts of ./audit.test.ts are the old hosted build's (one person
 * here); the person holds `audit.view` as the owner of their one organisation.
 */
import { randomBytes } from 'node:crypto';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  AUDIT_CSV_HEADER,
  type AuditEvent,
  type AuditExport,
  type CursorPage,
  type VerifyAuditLogResult,
} from '../../../src/api/contract/index.ts';
import type { AuditEntry } from '../../core/events.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID } from '../auth/local.ts';
import { GENESIS } from './chain.ts';
import { auditDb } from './repo.ts';

const TOKEN = randomBytes(24).toString('hex');

describe('audit (local mode, sqlite)', () => {
  let t: TestServer;
  beforeAll(async () => {
    t = await testServer({ LOCAL_TOKEN: TOKEN });
  });
  afterAll(async () => t.close());

  const record = async (entry: Partial<AuditEntry> & Pick<AuditEntry, 'action' | 'targetLabel'>) => {
    await t.built.services.hooks.recordAudit(t.handle.db, {
      orgId: LOCAL_ORG_ID,
      actorId: LOCAL_USER_ID,
      actorName: 'Owner Person',
      targetKind: 'member',
      targetId: 'someone',
      ipAddress: '203.0.113.7',
      ...entry,
    });
    t.advance(1000);
  };
  const list = (query: string) => t.request('GET', `/v1/admin/audit?${query}`, { token: TOKEN });
  const page = async (query: string) => (await list(query)).json<CursorPage<AuditEvent>>();
  const verify = async () =>
    (await t.request('GET', '/v1/admin/audit/verify', { token: TOKEN })).json<VerifyAuditLogResult>();

  it('chains every event to the one before', async () => {
    expect(await verify()).toMatchObject({ status: 'intact', eventCount: 0, headHash: null });
    await record({ action: 'member.invited', targetLabel: 'guest@example.com', details: { roleId: 'guest' } });
    await record({ action: 'member.joined', targetLabel: 'guest@example.com', actorName: 'Guest Person' });
    await record({ action: 'role.created', targetKind: 'role', targetId: 'r1', targetLabel: '=HYPERLINK("x")' });
    const rows = await auditDb(t.handle.db)
      .selectFrom('audit_events')
      .select(['seq', 'prev_hash', 'hash'])
      .where('org_id', '=', LOCAL_ORG_ID)
      .orderBy('seq')
      .execute();
    expect(rows.map((r) => r.seq)).toEqual([1, 2, 3]);
    expect(rows[0]?.prev_hash).toBe(GENESIS);
    expect(rows[1]?.prev_hash).toBe(rows[0]?.hash);
    expect(rows[2]?.prev_hash).toBe(rows[1]?.hash);
    expect(await verify()).toMatchObject({ status: 'intact', eventCount: 3, headHash: rows[2]?.hash });
  });

  it('pages newest first by cursor and filters by action, actor, text (any case) and day', async () => {
    const newest = await page('limit=2');
    expect(newest.data.map((e) => e.action)).toEqual(['member.joined', 'role.created']);
    expect(newest.data[0]).toMatchObject({ actorName: 'Guest Person', targetKind: 'member', ipAddress: '203.0.113.7' });
    const older = await page(`limit=2&before=${newest.prevCursor ?? ''}`);
    expect(older.data.map((e) => e.action)).toEqual(['member.invited']);
    expect((await page('limit=20&action=role.created')).data).toHaveLength(1);
    expect((await page(`limit=20&actorId=${LOCAL_USER_ID}`)).data).toHaveLength(3);
    expect((await page('limit=20&q=GUEST%20pers')).data.map((e) => e.action)).toEqual(['member.joined']);
    // LIKE's own characters are matched literally.
    expect((await page('limit=20&q=%25')).data).toHaveLength(0);
    expect((await page('limit=20&q=_')).data).toHaveLength(0);
    const today = t.built.services.now().toISOString().slice(0, 10);
    expect((await page(`limit=20&from=${today}&to=${today}`)).data).toHaveLength(3);
    expect((await page('limit=20&to=2000-01-01')).data).toHaveLength(0);
    expect((await list('limit=20&from=2024-02-30')).statusCode).toBe(400);
  });

  it('exports CSV and JSON and records the export in the chain', async () => {
    const csv = (
      await t.request('POST', '/v1/admin/audit/export', { token: TOKEN, body: { format: 'csv' } })
    ).json<AuditExport>();
    expect(csv).toMatchObject({ mimeType: 'text/csv', eventCount: 3 });
    expect(csv.content.split('\n')[0]).toBe(AUDIT_CSV_HEADER.join(','));
    expect(csv.content).toContain(`"'=HYPERLINK(""x"")"`);
    const json = (
      await t.request('POST', '/v1/admin/audit/export', {
        token: TOKEN,
        body: { format: 'json', action: 'member.invited' },
      })
    ).json<AuditExport>();
    expect((JSON.parse(json.content) as AuditEvent[]).map((e) => e.action)).toEqual(['member.invited']);
    const exported = (await page('limit=20&action=audit.exported')).data;
    expect(exported).toHaveLength(2);
    expect(exported[0]).toMatchObject({ actorId: LOCAL_USER_ID, targetKind: 'org', targetId: LOCAL_ORG_ID });
    expect(await verify()).toMatchObject({ status: 'intact', eventCount: 5 });
  });

  it('refuses to change or delete an event (the local triggers)', async () => {
    const db = auditDb(t.handle.db);
    await expect(db.updateTable('audit_events').set({ target_label: 'x' }).execute()).rejects.toThrow(/append-only/);
    await expect(db.deleteFrom('audit_events').execute()).rejects.toThrow(/append-only/);
    expect(await verify()).toMatchObject({ status: 'intact', eventCount: 5 });
  });

  it('detects tampering by someone who drops the triggers', async () => {
    const db = t.handle.db;
    await sql`drop trigger audit_events_no_update`.execute(db);
    await sql`drop trigger audit_events_no_delete`.execute(db);
    const target = await auditDb(db)
      .selectFrom('audit_events')
      .select('id')
      .where('seq', '=', 2)
      .executeTakeFirstOrThrow();
    await auditDb(db).updateTable('audit_events').set({ target_label: 'edited' }).where('id', '=', target.id).execute();
    expect(await verify()).toMatchObject({ status: 'broken', eventCount: 5, firstBrokenEventId: target.id });
    await auditDb(db)
      .updateTable('audit_events')
      .set({ target_label: 'guest@example.com' })
      .where('id', '=', target.id)
      .execute();
    await auditDb(db).deleteFrom('audit_events').where('seq', '=', 5).execute();
    expect(await verify()).toMatchObject({ status: 'broken', eventCount: 4, firstBrokenEventId: null });
  });
});
