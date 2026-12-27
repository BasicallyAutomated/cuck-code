/**
 * Whose AI accounts a person sees (accounts phase 3b, 2026-12-04; ./service.ts › usableAccounts, accountFor), on
 * the real engine (SQLite) with the first person and four more: their own personal accounts and their CURRENT
 * organisation's, never anyone else's personal account or another organisation's, in the list or by id (usage,
 * change, delete, key check: `not_found`). An admin of this app sees every account (and changes only their own).
 *
 * NEGATIVE CONTROL: the accounts exist and the same requests reach them for their owner, so a 404 here is the rule,
 * not a missing row.
 */
import type { LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AiAccount, AiAccountList } from '../../../src/api/contract/index.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID } from '../../core/auth/principal.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { addOrg, addPerson, personHeaders } from '../../test/people.ts';

type Who = 'first' | 'alice' | 'bob' | 'carol' | 'dave';

describe('AI accounts: a person sees their own and their current organisation’s (accounts phase 3b)', () => {
  let t: TestServer;
  let acme: string;
  const people = {} as Record<Who, { readonly id: string; readonly personal: string }>;
  const ids: Record<string, string> = {};

  const as =
    (who: Who, account?: string) =>
    (method: string, url: string, body?: unknown): Promise<LightMyRequestResponse> =>
      t.request(method, url, {
        headers: personHeaders(people[who].id, account ?? people[who].personal),
        ...(body === undefined ? {} : { body }),
      });
  const create = async (who: Who, label: string, scope: 'person' | 'organization', account?: string) => {
    const made = await as(who, account)('POST', '/v1/ai-accounts', {
      label,
      vendor: 'fireworks',
      scope,
      secret: `fw-${label.replace(/\W/g, '')}-0123456789`,
    });
    expect(made.statusCode, made.body).toBe(200);
    ids[label] = made.json<AiAccount>().id;
  };
  const labels = async (who: Who, account?: string): Promise<string[]> => {
    const list = await as(who, account)('GET', '/v1/ai-accounts');
    expect(list.statusCode, list.body).toBe(200);
    const known = new Set(Object.keys(ids));
    return list
      .json<AiAccountList>()
      .accounts.map((each) => each.label)
      .filter((label) => known.has(label))
      .sort();
  };

  beforeAll(async () => {
    t = await testServer();
    const db = t.handle.db;
    acme = await addOrg(db, 'Acme');
    people.first = { id: LOCAL_USER_ID, personal: LOCAL_ORG_ID };
    for (const who of ['alice', 'bob', 'carol', 'dave'] as const) {
      const personal = await addOrg(db, `${who} (personal)`, true);
      const orgs: { orgId: string; role: 'owner' | 'member' }[] = [{ orgId: personal, role: 'owner' }];
      if (who === 'alice') orgs.push({ orgId: acme, role: 'owner' });
      if (who === 'bob') orgs.push({ orgId: acme, role: 'member' });
      people[who] = { id: await addPerson(db, { name: who, orgs, admin: who === 'dave' }), personal };
    }
    await create('first', 'First own', 'person');
    await create('first', 'First org', 'organization');
    await create('alice', 'Alice own', 'person');
    await create('alice', 'Acme shared', 'organization', acme);
    await create('carol', 'Carol own', 'person');
  });
  afterAll(async () => t.close());

  it('lists a person’s own accounts and their current organisation’s, never another person’s', async () => {
    expect(await labels('carol')).toEqual(['Carol own']);
    expect(await labels('alice')).toEqual(['Alice own']);
    expect(await labels('alice', acme)).toEqual(['Acme shared', 'Alice own']);
    expect(await labels('bob', acme)).toEqual(['Acme shared']);
    expect(await labels('bob')).toEqual([]);
  });

  it('answers not_found by id for an account the person does not see: usage, change, delete, key check', async () => {
    const tries: readonly [Who, string | undefined, string][] = [
      ['carol', undefined, 'Alice own'],
      ['carol', undefined, 'First own'],
      ['bob', acme, 'Alice own'],
      // Acme's account from Alice's Personal view: not her current organisation's.
      ['alice', undefined, 'Acme shared'],
      ['alice', acme, 'First org'],
    ];
    for (const [who, account, label] of tries) {
      const id = ids[label] ?? '';
      const call = as(who, account);
      const answers = [
        await call('GET', `/v1/ai-accounts/${id}/usage`),
        await call('PATCH', `/v1/ai-accounts/${id}`, { label: 'Taken' }),
        await call('POST', `/v1/ai-accounts/${id}/key-check`),
        await call('DELETE', `/v1/ai-accounts/${id}`),
      ];
      expect(
        answers.map((answer) => answer.statusCode),
        `${who} ${label}`,
      ).toEqual([404, 404, 404, 404]);
    }
    // Bob sees Acme's account but does not manage it.
    expect(
      (await as('bob', acme)('PATCH', `/v1/ai-accounts/${ids['Acme shared'] ?? ''}`, { label: 'x' })).statusCode,
    ).toBe(403);
    // NEGATIVE CONTROL: the accounts are there for their owners, unchanged.
    expect((await as('alice')('GET', `/v1/ai-accounts/${ids['Alice own'] ?? ''}/usage`)).statusCode).toBe(200);
    expect((await as('first')('GET', `/v1/ai-accounts/${ids['First own'] ?? ''}/usage`)).statusCode).toBe(200);
    expect(await labels('alice', acme)).toEqual(['Acme shared', 'Alice own']);
  });

  it('an admin still sees every account, and changes only what they manage', async () => {
    const every = Object.keys(ids).sort();
    expect(await labels('dave')).toEqual(every);
    expect(await labels('first')).toEqual(every);
    expect((await as('dave')('GET', `/v1/ai-accounts/${ids['Alice own'] ?? ''}/usage`)).statusCode).toBe(200);
    expect((await as('dave')('PATCH', `/v1/ai-accounts/${ids['Alice own'] ?? ''}`, { label: 'x' })).statusCode).toBe(
      403,
    );
  });
});
