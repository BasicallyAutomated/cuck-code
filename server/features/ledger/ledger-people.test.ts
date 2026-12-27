/**
 * Whose spend rows a person reads (accounts phase 3b, 2026-12-04; ./service.ts › readableRows), on the real
 * engine (SQLite): a manager reads only their CURRENT organisation's rows (never another organisation's, their own in
 * another organisation included), anyone else only their own, an admin of this app every row. The list, the CSV
 * export and the per-account report follow the same rule.
 */
import { randomUUID } from 'node:crypto';
import type { LightMyRequestResponse } from 'fastify';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AccountReport, LedgerPage } from '../../../src/api/contract/index.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID } from '../../core/auth/principal.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { addOrg, addPerson, personHeaders } from '../../test/people.ts';

type Who = 'first' | 'alice' | 'bob' | 'carol' | 'dave';

describe('the spend ledger by organisation (accounts phase 3b)', () => {
  let t: TestServer;
  let acme: string;
  let beta: string;
  const people = {} as Record<Who, { readonly id: string; readonly personal: string }>;
  /** Each planted row: its id, and the account it names (the report groups by it). */
  const rows: Record<string, { readonly id: string; readonly account: string }> = {};

  const as =
    (who: Who, account?: string) =>
    (url: string): Promise<LightMyRequestResponse> =>
      t.request('GET', url, {
        headers: personHeaders(people[who].id, account ?? people[who].personal),
      });
  const plant = async (name: string, orgId: string, userId: string) => {
    const row = { id: randomUUID(), account: randomUUID() };
    // An organisation account of the row's organisation (the ledger names a real one).
    await sql`insert into ai_accounts (id, org_id, owner_user_id, scope, label, vendor, created_at)
      values (${row.account}, ${orgId}, null, 'organization', ${`ledger-${name}`}, 'fireworks', ${t.now()})`.execute(
      t.handle.db,
    );
    await sql`insert into ai_ledger (id, org_id, user_id, account_id, account_label, feature, outcome, cost_usd,
      created_at, hops)
      values (${row.id}, ${orgId}, ${userId}, ${row.account}, ${`ledger-${name}`}, 'chat', 'ok', 0.5, ${t.now()},
      '[]')`.execute(t.handle.db);
    rows[name] = row;
  };
  const listed = async (who: Who, account?: string): Promise<string[]> => {
    const page = await as(who, account)('/v1/ai-ledger?limit=100');
    expect(page.statusCode, page.body).toBe(200);
    const names = new Map(Object.entries(rows).map(([name, row]) => [row.id, name]));
    return page
      .json<LedgerPage>()
      .rows.map((row) => names.get(row.id))
      .filter((name): name is string => name !== undefined)
      .sort();
  };
  const reported = async (who: Who, account?: string): Promise<string[]> => {
    const report = await as(who, account)('/v1/ai-ledger/accounts');
    expect(report.statusCode, report.body).toBe(200);
    const names = new Map(Object.entries(rows).map(([name, row]) => [row.account, name]));
    return report
      .json<AccountReport>()
      .accounts.map((row) => names.get(row.accountId))
      .filter((name): name is string => name !== undefined)
      .sort();
  };
  const exported = async (who: Who, account?: string): Promise<string[]> => {
    const csv = await as(who, account)('/v1/ai-ledger/export?format=csv');
    expect(csv.statusCode, csv.body).toBe(200);
    return Object.entries(rows)
      .filter(([name]) => csv.body.includes(`ledger-${name},`))
      .map(([name]) => name)
      .sort();
  };

  beforeAll(async () => {
    t = await testServer();
    const db = t.handle.db;
    acme = await addOrg(db, 'Acme');
    beta = await addOrg(db, 'Beta');
    people.first = { id: LOCAL_USER_ID, personal: LOCAL_ORG_ID };
    for (const who of ['alice', 'bob', 'carol', 'dave'] as const) {
      const personal = await addOrg(db, `${who} (personal)`, true);
      const orgs: { orgId: string; role: 'owner' | 'member' }[] = [{ orgId: personal, role: 'owner' }];
      // Alice manages Acme; Bob is a member there; Carol manages Beta.
      if (who === 'alice') orgs.push({ orgId: acme, role: 'owner' });
      if (who === 'bob') orgs.push({ orgId: acme, role: 'member' });
      if (who === 'carol') orgs.push({ orgId: beta, role: 'owner' });
      people[who] = { id: await addPerson(db, { name: who, orgs, admin: who === 'dave' }), personal };
    }
    await plant('acme-bob', acme, people.bob.id);
    await plant('acme-alice', acme, people.alice.id);
    await plant('beta-carol', beta, people.carol.id);
    await plant('beta-alice', beta, people.alice.id);
    await plant('alice-personal', people.alice.personal, people.alice.id);
    await plant('first', LOCAL_ORG_ID, LOCAL_USER_ID);
  });
  afterAll(async () => t.close());

  it('a manager’s ledger shows only the current organisation’s rows', async () => {
    expect(await listed('alice', acme)).toEqual(['acme-alice', 'acme-bob']);
    expect(await listed('carol', beta)).toEqual(['beta-alice', 'beta-carol']);
    expect(await listed('alice')).toEqual(['alice-personal']);
    for (const read of [reported, exported]) {
      expect(await read('alice', acme)).toEqual(['acme-alice', 'acme-bob']);
      expect(await read('carol', beta)).toEqual(['beta-alice', 'beta-carol']);
    }
  });

  it('anyone else reads only their own rows', async () => {
    expect(await listed('bob', acme)).toEqual(['acme-bob']);
    expect(await reported('bob', acme)).toEqual(['acme-bob']);
    expect(await exported('bob', acme)).toEqual(['acme-bob']);
  });

  it('an admin still sees every row', async () => {
    const every = Object.keys(rows).sort();
    for (const who of ['dave', 'first'] as const) {
      expect(await listed(who)).toEqual(every);
      expect(await reported(who)).toEqual(every);
      expect(await exported(who)).toEqual(every);
    }
  });
});
