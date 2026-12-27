/**
 * The hub's directory over the wire (link 2.12, accounts phase 5c): the real engine paired with two stand-in hubs at
 * once (./testing/two-hubs.ts), each sending its `directory` down its own stream (after `hello`, and when it changes).
 * Both hubs use the SAME business and person ids, so a frame applied to the wrong link would show:
 *
 *  - each hub's businesses are organisations of their own, its people accounts of its own, on that link only;
 *  - a hub's next frame (a business gone) ends that hub's memberships and leaves the other's alone;
 *  - a malformed frame changes nothing (no account made from its good half), and a hub that did not agree
 *    `hubDirectory` (a 2.11 hub) has its frame dropped.
 */
import { sql, type RawBuilder } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AppLinkCapability, AppLinkHubMachine } from '../../../packages/sdk/src/hub/app-link/index.ts';
import type { MachineHubView, MachinesData } from '../../../src/api/contract/index.ts';
import { hubMachineId } from '../machines/hub-agents.ts';
import { hubDirectorySettled } from './hub-directory.ts';
import { resetAppLinkSeams } from './seams.ts';
import { pairTwoHubs, until, type TwoHubs } from './testing/two-hubs.ts';

const OFFER: readonly AppLinkCapability[] = [
  'projects',
  'rows',
  'transfers',
  'sessions',
  'api',
  'hubMachines',
  'leases',
  'hubDirectory',
];

const agent = (agentId: string, businessId?: string): AppLinkHubMachine => ({
  agentId,
  name: agentId,
  platform: 'linux',
  online: true,
  maxLevel: 'full',
  routes: ['relay'],
  fingerprint: null,
  ...(businessId === undefined ? {} : { businessId }),
});

const person = (personId: string, email: string | null, manage = false) => ({
  personId,
  name: personId,
  email,
  manage,
});

describe('the hub’s directory over two hubs’ streams (link 2.12)', () => {
  let t: TwoHubs;
  const rows = async <T>(query: RawBuilder<T>) => (await query.execute(t.built.services.db)).rows;
  const orgOf = async (linkId: string, businessId: string) =>
    (
      await rows(sql<{ org_id: string }>`select org_id from hub_businesses where link_id = ${linkId}
        and business_id = ${businessId}`)
    )[0]?.org_id;
  const membersOf = async (orgId: string) =>
    (
      await rows(sql<{ email: string; role_id: string }>`select u.email, m.role_id from org_members m
        join users u on u.id = m.user_id where m.org_id = ${orgId} order by u.email`)
    ).map((row) => `${row.email}:${row.role_id}`);
  const mapped = async (linkId: string) =>
    (
      await rows(sql<{ subject: string; email: string }>`select h.subject, u.email from hub_people h
        join users u on u.id = h.user_id where h.link_id = ${linkId} order by h.subject`)
    ).map((row) => `${row.subject}=${row.email}`);
  /** The app has taken every frame its hub sent before a reply to this ping (and applied the ones it took). */
  const caughtUp = async (linkId: string, hub: TwoHubs['hubA']) => {
    expect(await t.ask(hub, { op: 'ping' })).toMatchObject({ ok: true });
    await hubDirectorySettled(t.built.services, linkId);
  };

  beforeAll(async () => {
    t = await pairTwoHubs({ prefix: 'verify-hub-directory-', offer: OFFER, apiVersion: '2.12' });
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

  it('each hub’s directory makes its own organisations and accounts, on its own link only', async () => {
    expect((await t.linkOf(t.idA))?.capabilities).toContain('hubDirectory');
    t.hubA.offerDirectory([
      { id: 'biz-1', name: 'North', people: [person('p-1', 'ann@a.example', true), person('p-2', 'ben@a.example')] },
    ]);
    t.hubB.offerDirectory([{ id: 'biz-1', name: 'South', people: [person('p-1', 'cy@b.example')] }]);
    await until('both directories applied', async () => {
      const [a, b] = [await orgOf(t.idA, 'biz-1'), await orgOf(t.idB, 'biz-1')];
      return (
        a !== undefined && b !== undefined && (await membersOf(a)).length === 2 && (await membersOf(b)).length === 1
      );
    });
    const north = (await orgOf(t.idA, 'biz-1')) ?? '';
    const south = (await orgOf(t.idB, 'biz-1')) ?? '';
    expect(north).not.toBe(south);
    expect(await membersOf(north)).toEqual(['ann@a.example:admin', 'ben@a.example:member']);
    expect(await membersOf(south)).toEqual(['cy@b.example:member']);
    // The same hub person id on two hubs is two people.
    expect(await mapped(t.idA)).toEqual(['p-1=ann@a.example', 'p-2=ben@a.example']);
    expect(await mapped(t.idB)).toEqual(['p-1=cy@b.example']);
  });

  it('a hub’s next frame (its business gone) ends its memberships only; a new stream sends it again', async () => {
    const north = (await orgOf(t.idA, 'biz-1')) ?? '';
    const south = (await orgOf(t.idB, 'biz-1')) ?? '';
    t.hubB.offerDirectory([]);
    await until('hub B’s business left', async () => (await orgOf(t.idB, 'biz-1')) === undefined);
    await caughtUp(t.idB, t.hubB);
    expect(await membersOf(south)).toEqual([]);
    expect(await rows(sql`select id from orgs where id = ${south}`)).toHaveLength(1);
    expect(await membersOf(north)).toEqual(['ann@a.example:admin', 'ben@a.example:member']);
    // Hub A's stream drops; on the next one its directory comes again after `hello`, and changes nothing.
    const opened = t.hubA.streamsOpened.length;
    t.hubA.dropStreams();
    await until('hub A reconnected', () => t.hubA.streamsOpened.length > opened && t.hubA.openStreams === 1);
    await caughtUp(t.idA, t.hubA);
    expect(await membersOf(north)).toEqual(['ann@a.example:admin', 'ben@a.example:member']);
  });

  it('a hub’s machine names its hub and its business (the contract’s new fields)', async () => {
    t.hubA.offerMachines([agent('agent-n', 'biz-1'), agent('agent-x', 'biz-unknown'), agent('agent-plain')]);
    t.hubB.offerMachines([agent('agent-s', 'biz-1')]);
    const views = async () => {
      const listed = await t.call<MachinesData>('GET', '/v1/machines');
      return new Map(listed.json.machines.map((entry) => [entry.id, entry.hub]));
    };
    const ids = [
      hubMachineId('agent-n', t.idA),
      hubMachineId('agent-x', t.idA),
      hubMachineId('agent-plain', t.idA),
      hubMachineId('agent-s', t.idB),
    ];
    await until('the agents listed', async () => {
      const seen = await views();
      return ids.every((id) => seen.get(id) !== undefined);
    });
    const seen = await views();
    const names = (view: MachineHubView | undefined) => [view?.linkId, view?.hubName, view?.businessName];
    expect(names(seen.get(ids[0] ?? ''))).toEqual([t.idA, 'Stand-in Hub', 'North']);
    expect(names(seen.get(ids[1] ?? ''))).toEqual([t.idA, 'Stand-in Hub', null]);
    expect(names(seen.get(ids[2] ?? ''))).toEqual([t.idA, 'Stand-in Hub', null]);
    // Hub B's biz-1 left its directory: unknown there, whatever hub A calls its own biz-1.
    expect(names(seen.get(ids[3] ?? ''))).toEqual([t.idB, 'Stand-in Hub', null]);
  });

  it('a malformed frame changes nothing; a hub that did not agree `hubDirectory` is not heard', async () => {
    const north = (await orgOf(t.idA, 'biz-1')) ?? '';
    // Its good half would make an account for dee and drop ben, if any of it were applied.
    t.hubA.sendFrame({
      type: 'directory',
      businesses: [
        { id: 'biz-1', name: 'North', people: [person('p-1', 'ann@a.example', true), person('p-4', 'dee@a.example')] },
        { id: 'biz 2', name: 'Bad id', people: [] },
      ],
    } as never);
    await caughtUp(t.idA, t.hubA);
    expect(await membersOf(north)).toEqual(['ann@a.example:admin', 'ben@a.example:member']);
    expect(await rows(sql`select id from users where email_normalized = 'dee@a.example'`)).toEqual([]);
    // Hub B as a 2.11 hub: it no longer offers the capability; its frame is dropped.
    t.hubB.capabilities = OFFER.filter((capability) => capability !== 'hubDirectory');
    t.hubB.apiVersion = '2.11';
    const opened = t.hubB.streamsOpened.length;
    t.hubB.dropStreams();
    await until('hub B reconnected', () => t.hubB.streamsOpened.length > opened && t.hubB.openStreams === 1);
    await until('hub B agreed without it', async () => !(await t.linkOf(t.idB))?.capabilities.includes('hubDirectory'));
    t.hubB.offerDirectory([{ id: 'biz-9', name: 'Ignored', people: [person('p-9', 'eve@b.example')] }]);
    await caughtUp(t.idB, t.hubB);
    expect(await orgOf(t.idB, 'biz-9')).toBeUndefined();
    expect(await rows(sql`select id from users where email_normalized = 'eve@b.example'`)).toEqual([]);
  });
});
