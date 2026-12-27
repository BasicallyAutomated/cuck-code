/**
 * The same AutoHUB unpaired and paired again keeps its businesses' organisations (accounts phase 5c, owner's follow-up
 * 2026-12-06), through the real routes: two stand-in hubs paired with the real engine (./testing/two-hubs.ts); hub B,
 * unpaired (`DELETE /v1/app-links/:linkId`) and paired again with a new code (`POST /v1/app-link/pair`), comes back under
 * a NEW link id and its directory (sent again after `hello`) re-attaches its business's organisation, project and all.
 * Hub A, another address with the same business id, keeps an organisation of its own throughout.
 */
import { sql, type RawBuilder } from 'kysely';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AppLinkCapability } from '../../../packages/sdk/src/hub/app-link/index.ts';
import type { AppLinkStatus } from '../../../src/api/contract/index.ts';
import { resetAppLinkSeams } from './seams.ts';
import { pairTwoHubs, until, type TwoHubs } from './testing/two-hubs.ts';

const OFFER: readonly AppLinkCapability[] = ['projects', 'rows', 'sessions', 'api', 'hubDirectory'];

describe('the same hub paired again gets its businesses’ organisations back (link 2.12)', () => {
  let t: TwoHubs;
  const rows = async <T>(query: RawBuilder<T>) => (await query.execute(t.built.services.db)).rows;
  const orgOf = async (linkId: string, businessId: string) =>
    (
      await rows(sql<{ org_id: string }>`select org_id from hub_businesses where link_id = ${linkId}
        and business_id = ${businessId}`)
    )[0]?.org_id;

  beforeAll(async () => {
    t = await pairTwoHubs({ prefix: 'verify-hub-directory-repair-', offer: OFFER, apiVersion: '2.12' });
    const onboarded = await t.call('POST', '/v1/auth/onboarding', {
      displayName: 'Owner',
      email: 'owner@example.com',
      password: 'the owner password',
    });
    expect(onboarded.status).toBe(200);
  }, 60_000);
  afterAll(async () => {
    resetAppLinkSeams();
    await t.close();
  });

  it('unpair hub B, pair it again: a new link id, the same organisation and its project', async () => {
    const person = { personId: 'p-1', name: 'Cy', email: 'cy@b.example', manage: false };
    t.hubA.offerDirectory([{ id: 'biz-1', name: 'North', people: [] }]);
    t.hubB.offerDirectory([{ id: 'biz-1', name: 'South', people: [person] }]);
    await until(
      'both businesses in',
      async () => (await orgOf(t.idA, 'biz-1')) !== undefined && (await orgOf(t.idB, 'biz-1')) !== undefined,
    );
    const north = (await orgOf(t.idA, 'biz-1')) ?? '';
    const south = (await orgOf(t.idB, 'biz-1')) ?? '';
    expect(south).not.toBe(north);
    const project = randomUUID();
    await sql`insert into code_projects (id, scope, org_id, name) values (${project}, 'org', ${south}, 'South app')`.execute(
      t.built.services.db,
    );

    const unpaired = await t.call<AppLinkStatus>('DELETE', `/v1/app-links/${t.idB}`);
    expect(unpaired.status).toBe(200);
    expect(await orgOf(t.idB, 'biz-1')).toBeUndefined();
    t.hubB.offerDirectory([{ id: 'biz-1', name: 'South, renamed', people: [person] }]);
    const paired = await t.call<AppLinkStatus>('POST', '/v1/app-link/pair', {
      hubUrl: t.hubB.url,
      code: t.hubB.issueCode(),
    });
    expect(paired.status, JSON.stringify(paired.json)).toBe(200);
    const again = paired.json.linkId ?? '';
    expect(again).not.toBe(t.idB);
    expect(again).not.toBe(t.idA);
    await until('hub B’s business back', async () => (await orgOf(again, 'biz-1')) !== undefined);
    expect(await orgOf(again, 'biz-1')).toBe(south);
    const [org] = await rows(sql<{ name: string }>`select name from orgs where id = ${south}`);
    expect(org?.name).toBe('South, renamed');
    expect(await rows(sql`select id from code_projects where id = ${project} and org_id = ${south}`)).toHaveLength(1);
    // Hub A's business of the same id is still its own.
    expect(await orgOf(t.idA, 'biz-1')).toBe(north);
  });
});
