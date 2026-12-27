/**
 * Each paired hub's agents are its own (accounts phase 4b; ./hub-agents.ts). The real HubAgents on the real local
 * engine, fed by two stand-in links ('link', the first hub, and 'hub-b'), each recording what goes up its own way:
 *
 *  1. The same agent id offered by both hubs is two machines, two rows; the first link's keeps the id it always had.
 *  2. Hub A's offer retires only A's agents: B's agent with the same id, and B's others, stay.
 *  3. A lease on B's agent is asked up B's way only and answered by B; a close from hub A for it does nothing (it
 *     stays open and keeps running B's commands), B's close ends it.
 *  4. Forgetting B (its unlinking) retires B's agents and rows only; A's stay, and a relaunch loads each link's again.
 * Mutants, each caught: every frame to the first link's agents (`framesByLink`), one machine id per agent id whatever
 * the hub (`machineIdPerLink`), a lease close from any hub (`closesOwnLeases`).
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { AppLinkHubMachine } from '../../../packages/sdk/src/hub/app-link/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { HubAgents, hubAgentSeams, hubMachineId, resetHubAgentSeams } from './hub-agents.ts';
import { hubAgentsOf, machinesOf } from './module.ts';
import { openLeases, type MachinesTables } from './repo.ts';

interface Up {
  readonly type: string;
  readonly leaseId?: string;
  readonly requestId?: string;
  readonly command?: string;
}

const A = 'link';
const B = 'hub-b';

async function until(what: string, check: () => boolean | Promise<boolean>, timeoutMs = 5_000): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (!(await check())) {
    if (Date.now() > end) throw new Error(`timed out waiting for: ${what}`);
    await new Promise((done) => setTimeout(done, 10));
  }
}

const agent = (agentId: string, name: string): AppLinkHubMachine => ({
  agentId,
  name,
  platform: 'linux',
  online: true,
  maxLevel: 'full',
  routes: ['relay', 'ssh'],
  fingerprint: null,
});

describe('each paired hub’s agents are its own (accounts phase 4b)', () => {
  let t: TestServer;
  let agents: HubAgents;
  const up = new Map<string, Up[]>([
    [A, []],
    [B, []],
  ]);
  /** Whether each link's stand-in grants a `lease.open` and answers a `lease.ssh` by itself. */
  const answers = new Map<string, boolean>([
    [A, true],
    [B, true],
  ]);

  const db = () => t.handle.db.$extendTables<MachinesTables>();
  const open = async (machineId: string) => (await openLeases(db(), machineId)).map((lease) => lease.id);
  const rows = async () =>
    (await db().selectFrom('machine_hub_agents').select(['link_id', 'agent_id', 'machine_id']).execute()).sort((x, y) =>
      `${x.link_id}${x.agent_id}`.localeCompare(`${y.link_id}${y.agent_id}`),
    );
  const revoked = async (machineId: string) =>
    (await db().selectFrom('machines').select('revoked_at').where('id', '=', machineId).executeTakeFirst())
      ?.revoked_at != null;

  const connect = (linkId: string) => {
    agents.connect(
      async (batch) => {
        for (const item of batch as readonly Up[]) {
          up.get(linkId)?.push(item);
          if (answers.get(linkId) !== true) continue;
          if (item.type === 'lease.open')
            queueMicrotask(() => {
              agents.onFrame(
                { type: 'lease', leaseId: item.leaseId ?? '', status: 'granted', level: 'full', route: 'relay' },
                linkId,
              );
            });
          if (item.type === 'lease.ssh')
            queueMicrotask(() => {
              agents.onFrame(
                {
                  type: 'lease.sshResult',
                  leaseId: item.leaseId ?? '',
                  requestId: item.requestId ?? '',
                  ok: true,
                  exitCode: 0,
                  output: `${linkId} ran ${item.command ?? ''}`,
                  truncated: false,
                  ms: 1,
                  killedBy: null,
                },
                linkId,
              );
            });
        }
        await Promise.resolve();
      },
      ['hubMachines', 'leases'],
      linkId,
    );
  };

  const offer = async (linkId: string, machines: readonly AppLinkHubMachine[]) => {
    const at = Date.now();
    agents.onFrame({ type: 'hubMachines', at: new Date().toISOString(), machines: [...machines] }, linkId);
    // The offer has landed once every offered agent's row is at least this new.
    await until(`${linkId}'s offer`, async () => {
      const kept = await db()
        .selectFrom('machine_hub_agents')
        .select(['agent_id', 'offered_at'])
        .where('link_id', '=', linkId)
        .execute();
      return machines.every((machine) =>
        kept.some((row) => row.agent_id === machine.agentId && new Date(row.offered_at).getTime() >= at - 1),
      );
    });
    // And every other agent of this link's is gone.
    await until(`${linkId}'s retired agents`, () =>
      agents
        .entries()
        .filter((entry) => entry.linkId === linkId)
        .every((entry) => machines.some((machine) => machine.agentId === entry.agentId)),
    );
  };

  beforeAll(async () => {
    t = await testServer();
    const found = hubAgentsOf(t.built.services);
    if (found === undefined) throw new Error('no hub agents');
    agents = found;
    connect(A);
    connect(B);
  });
  afterEach(async () => {
    resetHubAgentSeams();
    answers.set(A, true);
    answers.set(B, true);
    await agents.forget(A);
    await agents.forget(B);
    connect(A);
    connect(B);
    for (const list of up.values()) list.length = 0;
  });
  afterAll(async () => {
    await t.close();
  });

  it('1. the same agent id offered by two hubs is two machines; the first link’s keeps its id', async () => {
    await offer(A, [agent('agent-x', 'Vega at A')]);
    await offer(B, [agent('agent-x', 'Vega at B')]);
    const idA = hubMachineId('agent-x');
    const idB = hubMachineId('agent-x', B);
    expect(idA).toBe(hubMachineId('agent-x', A));
    expect(idB).not.toBe(idA);
    expect(await rows()).toEqual([
      { link_id: B, agent_id: 'agent-x', machine_id: idB },
      { link_id: A, agent_id: 'agent-x', machine_id: idA },
    ]);
    expect(agents.entry(idA)).toMatchObject({ linkId: A, agentId: 'agent-x', name: 'Vega at A' });
    expect(agents.entry(idB)).toMatchObject({ linkId: B, agentId: 'agent-x', name: 'Vega at B' });
    const listed = (await machinesOf(t.built.services)?.machine(idB))?.name;
    expect(listed).toBe('Vega at B');
  });

  it('2. hub A’s offer retires only A’s agents', async () => {
    await offer(A, [agent('agent-x', 'X at A'), agent('agent-a', 'Only A')]);
    await offer(B, [agent('agent-x', 'X at B'), agent('agent-y', 'Only B')]);
    // A now offers nobody: its two go, B's two stay (rows, machines, entries).
    await offer(A, []);
    expect((await rows()).map((row) => `${row.link_id}/${row.agent_id}`)).toEqual([`${B}/agent-x`, `${B}/agent-y`]);
    expect(await revoked(hubMachineId('agent-x'))).toBe(true);
    expect(await revoked(hubMachineId('agent-a'))).toBe(true);
    expect(await revoked(hubMachineId('agent-x', B))).toBe(false);
    expect(await revoked(hubMachineId('agent-y', B))).toBe(false);
    expect(agents.entry(hubMachineId('agent-x', B))?.online).toBe(true);
  });

  it('3. a lease on B’s agent goes up B’s way; hub A cannot close it, B’s close ends it', async () => {
    await offer(A, [agent('agent-x', 'X at A')]);
    await offer(B, [{ ...agent('agent-x', 'X at B'), relaySlots: 16 }]);
    const machineId = hubMachineId('agent-x', B);
    // A command on B's agent (on its pooled shell lease): asked of hub B only, answered by B.
    expect((await agents.ssh({ leaseId: 'cmd-1', machineId, command: 'hostname' })).output).toBe(`${B} ran hostname`);
    expect(up.get(B)?.map((item) => item.type)).toEqual(['lease.open', 'lease.ssh']);
    const leaseId = up.get(B)?.[0]?.leaseId ?? '';
    expect(await open(machineId)).toEqual([leaseId]);
    // Hub A names B's lease: nothing ends, the next command runs on the same lease. (Ending a lease is not awaited by
    // the frame: the database's one connection takes queries in turn, so twenty reads give it every turn it needs.)
    agents.onFrame({ type: 'lease', leaseId, status: 'closed', reason: 'killed' }, A);
    for (let turn = 0; turn < 20; turn += 1) await open(machineId);
    expect((await agents.ssh({ leaseId: 'cmd-2', machineId, command: 'whoami' })).output).toBe(`${B} ran whoami`);
    expect(up.get(B)?.filter((item) => item.type === 'lease.open')).toHaveLength(1);
    expect(await open(machineId)).toEqual([leaseId]);
    expect(up.get(A)).toEqual([]);
    // Hub B's close ends it.
    agents.onFrame({ type: 'lease', leaseId, status: 'closed', reason: 'killed' }, B);
    await until('B’s lease ended', async () => (await open(machineId)).length === 0);
  });

  it('4. forgetting B retires only B’s agents; a relaunch loads each link’s again', async () => {
    await offer(A, [agent('agent-x', 'X at A')]);
    await offer(B, [agent('agent-x', 'X at B'), agent('agent-y', 'Only B')]);
    const reloaded = new HubAgents({
      db: db(),
      machines: machinesOf(t.built.services) ?? (undefined as never),
      now: () => new Date(),
      ownerId: 'unused',
      hostFingerprint: 'unused',
      log: t.built.services.log,
    });
    await reloaded.load();
    expect(
      reloaded
        .entries()
        .map((entry) => `${entry.linkId}/${entry.agentId}/${String(entry.online)}`)
        .sort(),
    ).toEqual([`${B}/agent-x/false`, `${B}/agent-y/false`, `${A}/agent-x/false`]);
    expect(reloaded.entry(hubMachineId('agent-y', B))?.linkId).toBe(B);
    await agents.forget(B);
    expect((await rows()).map((row) => `${row.link_id}/${row.agent_id}`)).toEqual([`${A}/agent-x`]);
    expect(await revoked(hubMachineId('agent-x', B))).toBe(true);
    expect(await revoked(hubMachineId('agent-y', B))).toBe(true);
    expect(await revoked(hubMachineId('agent-x'))).toBe(false);
    expect(agents.entry(hubMachineId('agent-x'))?.online).toBe(true);
  });

  describe('mutants, each caught', () => {
    it('every frame to the first link’s agents: B’s same-id agent is A’s, and A’s offer retires B’s', async () => {
      hubAgentSeams.framesByLink = () => false;
      await offer(A, [agent('agent-x', 'X at A')]);
      agents.onFrame(
        {
          type: 'hubMachines',
          at: new Date().toISOString(),
          machines: [agent('agent-x', 'X at B'), agent('agent-y', 'Only B')],
        },
        B,
      );
      await until('B’s offer landed', async () => (await rows()).some((row) => row.agent_id === 'agent-y'));
      expect((await rows()).filter((row) => row.link_id === B)).toEqual([]);
      await offer(A, []);
      expect(await revoked(hubMachineId('agent-y'))).toBe(true);
    });

    it('one machine id per agent id: B’s same-id agent cannot be a machine of its own', async () => {
      hubAgentSeams.machineIdPerLink = () => false;
      expect(hubMachineId('agent-x', B)).toBe(hubMachineId('agent-x'));
      await offer(A, [agent('agent-x', 'X at A')]);
      agents.onFrame({ type: 'hubMachines', at: new Date().toISOString(), machines: [agent('agent-x', 'X at B')] }, B);
      await new Promise((done) => setTimeout(done, 200));
      expect((await rows()).filter((row) => row.link_id === B)).toEqual([]);
    });

    it('a lease close from any hub: A ends B’s lease', async () => {
      hubAgentSeams.closesOwnLeases = () => false;
      await offer(B, [{ ...agent('agent-x', 'X at B'), relaySlots: 16 }]);
      const machineId = hubMachineId('agent-x', B);
      await agents.ssh({ leaseId: 'cmd-m', machineId, command: 'hostname' });
      const leaseId = up.get(B)?.[0]?.leaseId ?? '';
      expect(await open(machineId)).toEqual([leaseId]);
      agents.onFrame({ type: 'lease', leaseId, status: 'closed', reason: 'killed' }, A);
      await until('A ended B’s lease', async () => (await open(machineId)).length === 0);
    });
  });
});
