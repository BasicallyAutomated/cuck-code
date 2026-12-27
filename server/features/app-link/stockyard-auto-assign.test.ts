/**
 * Accounts phase 5b (2026-12-01): an AutoHUB admin may turn on, per deployment, that each AutoHUB agent is
 * assigned here to the person its Stockyard item is assigned to, and unassigned when that goes; manual assignments are
 * never touched (./stockyard.ts). Two stand-in hubs (./testing/two-hubs.ts) paired with the real local engine, both
 * offering an agent `agent-x` (two machines here) and hub A an `agent-y`; Ada, Bo and Dee are people here (not admins),
 * linked as hub A's `p-ada` and `p-dee` and hub B's `b-ada`; Cy, an admin, assigns by hand.
 *
 *  1. Off (a 2.11 offer, no switch): nothing is assigned, whatever the inventory says.
 *  2. On, x's assignee p-ada: Ada holds A's x (`stockyard`), lists it and only it; B's x (the same agent id) and y (no
 *     item) are no one's; the setting reads on for A only.
 *  3. Cy assigns A's x to Bo by hand. Reassigned to p-dee: Ada's hold moves to Dee; Bo's stays manual.
 *  4. The assignee removed: Dee loses it. A person not linked here, a malformed item (the agent stays offered), the
 *     switch off: no one by Stockyard. Bo's manual hold survives every step.
 *  5. Hub B on, its x to b-ada: Ada holds B's x; hub A's later offers never touch it. Unpairing B removes B's hold
 *     only; A's x leaving A's offer removes A's.
 */
import type { LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AppLinkCapability, AppLinkHubMachine } from '../../../packages/sdk/src/hub/app-link/index.ts';
import type { MachinesData } from '../../../src/api/contract/index.ts';
import { addPerson, personHeaders } from '../../test/people.ts';
import { LOCAL_ORG_ID } from '../auth/local.ts';
import { hubMachineId } from '../machines/hub-agents.ts';
import { machinesOf } from '../machines/module.ts';
import type { MachinesTables } from '../machines/repo.ts';
import { linkHubPerson } from './hub-people.ts';
import { resetAppLinkSeams } from './seams.ts';
import { stockyardAutoAssignOn, stockyardSettled } from './stockyard.ts';
import { pairTwoHubs, until, type TwoHubs } from './testing/two-hubs.ts';
import type { StandInHub } from './testing/stand-in-hub.ts';

const OFFER: readonly AppLinkCapability[] = ['projects', 'rows', 'sessions', 'api', 'events', 'hubMachines', 'leases'];

const agent = (agentId: string, inventory?: unknown): AppLinkHubMachine =>
  ({
    agentId,
    name: agentId,
    platform: 'linux',
    online: true,
    maxLevel: 'full',
    routes: ['relay'],
    fingerprint: null,
    ...(inventory === undefined ? {} : { inventory }),
  }) as AppLinkHubMachine;
const item = (personId: string | null) => ({
  itemId: 'item-x',
  assetTag: 'AT-1',
  name: 'Bench PC',
  manufacturer: null,
  model: null,
  location: 'Lab',
  status: 'deployed',
  assignee: personId === null ? null : { personId, name: personId },
  custodian: null,
});

interface Hold {
  readonly machine_id: string;
  readonly user_id: string;
  readonly origin: string;
}

describe('Stockyard auto-assign (accounts phase 5b)', () => {
  let t: TwoHubs;
  const people = { ada: '', bo: '', dee: '', cy: '' };
  const xA = () => hubMachineId('agent-x');
  const xB = () => hubMachineId('agent-x', t.idB);
  const yA = () => hubMachineId('agent-y');
  const db = () => t.built.services.db.$extendTables<MachinesTables>();
  const holds = async (): Promise<readonly Hold[]> =>
    (await db().selectFrom('machine_assignments').select(['machine_id', 'user_id', 'origin']).execute())
      .map((row) => ({ machine_id: row.machine_id, user_id: row.user_id, origin: row.origin }))
      .sort((a, b) => `${a.machine_id}${a.user_id}`.localeCompare(`${b.machine_id}${b.user_id}`));
  const hold = (machineId: string, who: keyof typeof people, origin: 'manual' | 'stockyard'): Hold => ({
    machine_id: machineId,
    user_id: people[who],
    origin,
  });
  const sorted = (list: readonly Hold[]) =>
    [...list].sort((a, b) => `${a.machine_id}${a.user_id}`.localeCompare(`${b.machine_id}${b.user_id}`));
  /**
   * Sends one offer down `hub`'s stream (with the switch when given), waits until the engine took it (its agents'
   * rows offered since) and applied its Stockyard step, then checks the holds are `expected`.
   */
  const offer = async (
    hub: StandInHub,
    machines: readonly AppLinkHubMachine[],
    stockyardAutoAssign: boolean | undefined,
    expected: readonly Hold[],
  ): Promise<void> => {
    const linkId = hub === t.hubA ? t.idA : t.idB;
    const since = Date.now();
    // Kept for a stream opened later too (the stand-in re-sends its agents), then sent now with the switch.
    hub.agents = machines;
    hub.sendFrame({
      type: 'hubMachines',
      machines,
      at: new Date().toISOString(),
      ...(stockyardAutoAssign === undefined ? {} : { stockyardAutoAssign }),
    });
    await until('the offer to be taken', async () => {
      const rows = await db()
        .selectFrom('machine_hub_agents')
        .select(['agent_id', 'offered_at'])
        .where('link_id', '=', linkId)
        .execute();
      return machines.every((one) =>
        rows.some((row) => row.agent_id === one.agentId && new Date(row.offered_at).getTime() >= since),
      );
    });
    await stockyardSettled(t.built.services, linkId);
    expect(await holds()).toEqual(sorted(expected));
  };
  const listOf = async (who: keyof typeof people): Promise<readonly string[]> => {
    const response: LightMyRequestResponse = await t.built.app.inject({
      method: 'GET',
      url: '/v1/machines',
      headers: personHeaders(people[who]),
    });
    return response.json<MachinesData>().machines.map((entry) => entry.id);
  };

  beforeAll(async () => {
    t = await pairTwoHubs({ prefix: 'stockyard-auto-assign-', offer: OFFER });
    const core = t.built.services.db;
    for (const who of ['ada', 'bo', 'dee'] as const)
      people[who] = await addPerson(core, { name: who, orgs: [{ orgId: LOCAL_ORG_ID, role: 'member' }] });
    people.cy = await addPerson(core, { name: 'cy', orgs: [{ orgId: LOCAL_ORG_ID, role: 'owner' }], admin: true });
    const now = new Date();
    await linkHubPerson(core, { linkId: t.idA, subject: 'p-ada', userId: people.ada }, 'linked', now);
    await linkHubPerson(core, { linkId: t.idA, subject: 'p-dee', userId: people.dee }, 'linked', now);
    await linkHubPerson(core, { linkId: t.idB, subject: 'b-ada', userId: people.ada }, 'linked', now);
    t.hubA.offerMachines([agent('agent-x'), agent('agent-y')]);
    t.hubB.offerMachines([agent('agent-x')]);
    await until('every agent a machine', async () => {
      const ids = (await db().selectFrom('machine_hub_agents').select('machine_id').execute()).map((r) => r.machine_id);
      return [xA(), xB(), yA()].every((id) => ids.includes(id));
    });
  }, 60_000);
  afterAll(async () => {
    resetAppLinkSeams();
    await t.close();
  });

  it('off (a 2.11 offer): nothing is assigned, whatever the inventory says', async () => {
    await offer(t.hubA, [agent('agent-x', item('p-ada')), agent('agent-y')], undefined, []);
    expect(await stockyardAutoAssignOn(t.built.services.db, t.idA)).toBe(false);
    expect(await listOf('ada')).toEqual([]);
  });

  it('on: the assignee holds that machine, and only it; hub B’s machine of the same agent id is no one’s', async () => {
    await offer(t.hubA, [agent('agent-x', item('p-ada')), agent('agent-y')], true, [hold(xA(), 'ada', 'stockyard')]);
    expect(await stockyardAutoAssignOn(t.built.services.db, t.idA)).toBe(true);
    expect(await stockyardAutoAssignOn(t.built.services.db, t.idB)).toBe(false);
    expect(await listOf('ada')).toEqual([xA()]);
    expect(await listOf('dee')).toEqual([]);
  });

  it('reassigned: the hold moves; a manual hold made meanwhile stays manual', async () => {
    const machines = machinesOf(t.built.services);
    if (machines === undefined) throw new Error('no machines');
    await machines.assign({ userId: people.cy, serverAdmin: true }, xA(), people.bo);
    await offer(t.hubA, [agent('agent-x', item('p-dee')), agent('agent-y')], true, [
      hold(xA(), 'bo', 'manual'),
      hold(xA(), 'dee', 'stockyard'),
    ]);
    expect(await listOf('ada')).toEqual([]);
    expect(await listOf('dee')).toEqual([xA()]);
  });

  it('removed, unmapped, malformed or off: no one by Stockyard; the manual hold survives each', async () => {
    const manual = [hold(xA(), 'bo', 'manual')];
    await offer(t.hubA, [agent('agent-x', item(null)), agent('agent-y')], true, manual);
    await offer(t.hubA, [agent('agent-x', item('p-dee')), agent('agent-y')], true, [
      ...manual,
      hold(xA(), 'dee', 'stockyard'),
    ]);
    await offer(t.hubA, [agent('agent-x', item('p-stranger')), agent('agent-y')], true, manual);
    await offer(t.hubA, [agent('agent-x', item('p-dee')), agent('agent-y')], true, [
      ...manual,
      hold(xA(), 'dee', 'stockyard'),
    ]);
    // A malformed item reads as none; the agent stays offered (its machine is not retired).
    await offer(t.hubA, [agent('agent-x', { ...item('p-dee'), assignee: 'p-dee' }), agent('agent-y')], true, manual);
    const row = await db().selectFrom('machines').select('revoked_at').where('id', '=', xA()).executeTakeFirst();
    expect(row?.revoked_at ?? null).toBeNull();
    await offer(t.hubA, [agent('agent-x', item('p-dee')), agent('agent-y')], true, [
      ...manual,
      hold(xA(), 'dee', 'stockyard'),
    ]);
    await offer(t.hubA, [agent('agent-x', item('p-dee')), agent('agent-y')], false, manual);
    expect(await stockyardAutoAssignOn(t.built.services.db, t.idA)).toBe(false);
    expect(await listOf('bo')).toEqual([xA()]);
  });

  it('hub B’s holds are its own: A’s offers never touch them, unpairing B removes only B’s', async () => {
    const manual = hold(xA(), 'bo', 'manual');
    await offer(t.hubB, [agent('agent-x', item('b-ada'))], true, [manual, hold(xB(), 'ada', 'stockyard')]);
    // Hub A on again, its x to p-ada: B's hold stays; Ada now holds both machines.
    await offer(t.hubA, [agent('agent-x', item('p-ada')), agent('agent-y')], true, [
      manual,
      hold(xA(), 'ada', 'stockyard'),
      hold(xB(), 'ada', 'stockyard'),
    ]);
    // Hub A's switch off: only A's Stockyard hold goes.
    await offer(t.hubA, [agent('agent-x', item('p-ada')), agent('agent-y')], false, [
      manual,
      hold(xB(), 'ada', 'stockyard'),
    ]);
    await offer(t.hubA, [agent('agent-x', item('p-ada')), agent('agent-y')], true, [
      manual,
      hold(xA(), 'ada', 'stockyard'),
      hold(xB(), 'ada', 'stockyard'),
    ]);
    const unpaired = await t.call('DELETE', `/v1/app-links/${t.idB}`);
    expect(unpaired.status).toBe(200);
    await until('B’s hold to go', async () => !(await holds()).some((one) => one.machine_id === xB()));
    expect(await holds()).toEqual(sorted([manual, hold(xA(), 'ada', 'stockyard')]));
    // A's x leaves A's offer: A's Stockyard hold on it goes; Bo's manual row stays (on its retired machine).
    await offer(t.hubA, [agent('agent-y')], true, [manual]);
  });
});
