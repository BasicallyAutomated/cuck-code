/**
 * Accounts phase 5 (its walk): the same hub paired again gets its agents' machines back (./hub-agents.ts). A hub
 * that is not the first link hashes its link id into its agents' machine ids, and pairing it again gives it a new link
 * id, so Bob's manual hold (and the machine's ceiling) stayed on the old, revoked id while the agent came back as a new
 * machine nobody held. Now the hub's ADDRESS (app_links.hub_url) brings each agent back to the machine it was: the same
 * id, un-revoked, with its holders and ceiling. Another address never re-attaches, nor is the first link's id another
 * hub's machine. The real HubAgents and MachinesService on the real local engine, fed by stand-in links whose rows
 * pairing would write.
 *
 * NEGATIVE CONTROL: the re-attach by address turned off (`hubAgentSeams.reattachByAddress`) is caught.
 */
import { sql } from 'kysely';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { AppLinkHubMachine } from '../../../packages/sdk/src/hub/app-link/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { addPerson, personPrincipal } from '../../test/people.ts';
import { LOCAL_ORG_ID } from '../auth/local.ts';
import { holdersOf } from './assignments.ts';
import { HubAgents, hubAgentSeams, hubMachineId, resetHubAgentSeams } from './hub-agents.ts';
import { hubAgentsOf, machinesOf } from './module.ts';
import { getMachine, type MachinesTables } from './repo.ts';
import { actorFor, type Actor, type MachinesService } from './service.ts';

const agent = (agentId: string, name: string): AppLinkHubMachine => ({
  agentId,
  name,
  platform: 'linux',
  online: true,
  maxLevel: 'full',
  routes: ['relay', 'ssh'],
  fingerprint: null,
});

async function until(what: string, check: () => boolean | Promise<boolean>, timeoutMs = 5_000): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (!(await check())) {
    if (Date.now() > end) throw new Error(`timed out waiting for: ${what}`);
    await new Promise((done) => setTimeout(done, 10));
  }
}

describe('the same hub paired again gets its agents’ machines back (accounts phase 5)', () => {
  let t: TestServer;
  let agents: HubAgents;
  let machines: MachinesService;
  let bob: string;
  let bobActor: Actor;
  const owner = (): Actor => ({ userId: t.local.userId, serverAdmin: true });
  const db = () => t.handle.db.$extendTables<MachinesTables>();

  /** Pairing writes the link's row (its id, its hub's address); its runner connects its agents. */
  const pair = async (linkId: string, hubUrl: string): Promise<void> => {
    await sql`insert into app_links (id, install_id, hub_url, hub_name, owner_name, linked_by_user_id, hub_version,
        hub_api_version, capabilities, heartbeat_ms, public_key, private_key_sealed, paired_at)
      values (${linkId}, ${`install-${linkId}`}, ${hubUrl}, ${`Hub at ${hubUrl}`}, 'Alex', ${null}, '1.0.0', '2.12',
        '["hubMachines","leases"]', 1000, 'pk', 'sealed', ${t.now().toISOString()})`.execute(t.handle.db);
    agents.connect(() => Promise.resolve(), ['hubMachines', 'leases'], linkId);
  };
  /** Unpairing: its agents leave (./runner.ts › forgetLinkHere), then its row goes (./repo.ts › wipeLink). */
  const unpair = async (linkId: string): Promise<void> => {
    await agents.forget(linkId);
    await sql`delete from app_links where id = ${linkId}`.execute(t.handle.db);
  };
  /** The hub's offer; answers the machine each agent is, once it has landed. */
  const offer = async (linkId: string, offered: readonly AppLinkHubMachine[]): Promise<string[]> => {
    agents.onFrame({ type: 'hubMachines', at: new Date().toISOString(), machines: [...offered] }, linkId);
    await agents.settled(linkId);
    await until(`${linkId}'s offer`, () =>
      offered.every((each) => agents.machineIdOf(each.agentId, linkId) !== undefined),
    );
    return offered.map((each) => agents.machineIdOf(each.agentId, linkId) ?? '');
  };
  const revoked = async (machineId: string) => (await getMachine(db(), machineId))?.revokedAt != null;
  const bobHolds = async (machineId: string) =>
    (await holdersOf(db(), machineId)).some((holder) => holder.userId === bob && holder.origin === 'manual');

  beforeAll(async () => {
    t = await testServer();
    const found = hubAgentsOf(t.built.services);
    const service = machinesOf(t.built.services);
    if (found === undefined || service === undefined) throw new Error('no hub agents');
    agents = found;
    machines = service;
    bob = await addPerson(t.handle.db, { name: 'Bob', orgs: [{ orgId: LOCAL_ORG_ID, role: 'member' }] });
    bobActor = actorFor(await personPrincipal(t.handle.db, bob, t.now()));
  });
  afterEach(async () => {
    resetHubAgentSeams();
    for (const { id } of await sql<{ id: string }>`select id from app_links`.execute(t.handle.db).then((r) => r.rows))
      await unpair(id);
  });
  afterAll(async () => {
    await t.close();
  });

  it('hub B unpaired and paired again (a new link id): the same machine ids, Bob still holds his, its ceiling kept', async () => {
    await pair('link', 'https://a.example');
    await pair('b-1', 'https://b.example');
    const [desk, lab] = await offer('b-1', [agent('agent-desk', 'Desk'), agent('agent-lab', 'Lab')]);
    expect(desk).toBe(hubMachineId('agent-desk', 'b-1'));
    await machines.assign(owner(), desk ?? '', bob);
    await machines.setCeiling(desk ?? '', owner(), 'direct');
    expect(await machines.levelOf(desk ?? '', bobActor)).toEqual({ level: 'direct', reason: 'assigned' });

    await unpair('b-1');
    expect(await revoked(desk ?? '')).toBe(true);
    await pair('b-2', 'https://b.example');
    expect(await offer('b-2', [agent('agent-desk', 'Desk'), agent('agent-lab', 'Lab')])).toEqual([desk, lab]);
    expect(await revoked(desk ?? '')).toBe(false);
    expect(await bobHolds(desk ?? '')).toBe(true);
    expect(await machines.levelOf(desk ?? '', bobActor)).toEqual({ level: 'direct', reason: 'assigned' });
    expect((await getMachine(db(), desk ?? ''))?.ceiling).toBe('direct');
    expect(agents.entry(desk ?? '')).toMatchObject({ linkId: 'b-2', agentId: 'agent-desk' });
  });

  it('another hub address never re-attaches: new machine ids, Bob holds none of them', async () => {
    await pair('b-3', 'https://b.example');
    const [desk] = await offer('b-3', [agent('agent-desk', 'Desk')]);
    await machines.assign(owner(), desk ?? '', bob);
    await unpair('b-3');
    await pair('c-1', 'https://c.example');
    const [other] = await offer('c-1', [agent('agent-desk', 'Desk at C')]);
    expect(other).not.toBe(desk);
    expect(await revoked(desk ?? '')).toBe(true);
    expect(await bobHolds(other ?? '')).toBe(false);
    expect((await machines.levelOf(other ?? '', bobActor)).level).toBe('none');
  });

  it('the first link keeps the ids it always had; another hub there gets new ones; its own hub again, its own', async () => {
    await pair('link', 'https://a.example');
    const [first] = await offer('link', [agent('agent-z', 'Z')]);
    expect(first).toBe(hubMachineId('agent-z'));
    await unpair('link');
    await pair('link', 'https://c.example');
    const [atC] = await offer('link', [agent('agent-z', 'Z at C')]);
    expect(atC).not.toBe(first);
    expect(await revoked(first ?? '')).toBe(true);
    await unpair('link');
    await pair('link', 'https://a.example');
    expect(await offer('link', [agent('agent-z', 'Z')])).toEqual([first]);
    expect(await revoked(first ?? '')).toBe(false);
  });

  it('mutant: no re-attach by the hub’s address — caught (a new id, Bob’s hold left behind)', async () => {
    hubAgentSeams.reattachByAddress = () => false;
    await pair('b-4', 'https://d.example');
    const [desk] = await offer('b-4', [agent('agent-m', 'M')]);
    await machines.assign(owner(), desk ?? '', bob);
    await unpair('b-4');
    await pair('b-5', 'https://d.example');
    const [again] = await offer('b-5', [agent('agent-m', 'M')]);
    expect(again).not.toBe(desk);
    expect(await bobHolds(again ?? '')).toBe(false);
  });
});
