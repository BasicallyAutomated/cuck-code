/**
 * Accounts phase 5a: `run_on_swarm_machine` acts as the SESSION'S OWNER (it acted as the install's owner, whoever the
 * session was for). On the real engine (SQLite) with a stand-in swarm (one linked peer, its machine row here) and the
 * real machines service: the swarm module's tools (`swarmToolsFor`, as ./module.ts registers them) open the lease as the
 * session's owner, so Bea (not an admin) is refused at her level on the peer's machine (none: nobody assigned it to
 * her) while an admin's session gets past the level (to the peer, offline here); once assigned, Bea gets past it too.
 * The session wiring (../coordination/room-session.ts) hands the tools the session's owner.
 *
 * NEGATIVE CONTROL: the same port with no owner acts as the fallback (the install's owner) and gets past the level for
 * Bea's session too: the owner is what decides.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { SwarmToolPort } from '../../../packages/agent-runtime/src/tools/index.ts';
import type { RuntimePorts } from '@cuckcode/agent-runtime/ports';
import type { CodeProject } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { addOrg, addPerson, personHeaders, personPrincipal } from '../../test/people.ts';
import { roomSessionWiring } from '../coordination/room-session.ts';
import { setSwarmTools, swarmToolsOf, type SwarmToolsFor } from '../coordination/room-swarm.ts';
import { machinesOf } from '../machines/module.ts';
import type { MachinesTables } from '../machines/repo.ts';
import type { Actor, MachinesService } from '../machines/service.ts';
import type { SwarmCoordination } from './coordination.ts';
import type { LinkHost } from './links.ts';
import type { SwarmService } from './service.ts';
import { swarmToolsFor } from './tool-port.ts';

const PEER = 'peer-bravo';
const MACHINE = 'm_swarm_bravo';

describe('the swarm tools act as the session’s owner (accounts phase 5)', () => {
  let t: TestServer;
  let machines: MachinesService;
  let bea: string;
  let beaOrg: string;
  let beaActor: Actor;
  const admin = (): Actor => ({ userId: t.local.userId, serverAdmin: true });

  beforeAll(async () => {
    t = await testServer();
    const service = machinesOf(t.built.services);
    if (service === undefined) throw new Error('the machines module is not ready');
    machines = service;
    const now = t.now();
    // The peer's machine row here (as ./links.ts makes one when this app pairs with a peer), at Direct, not connected.
    await t.built.services.db
      .$extendTables<MachinesTables>()
      .insertInto('machines')
      .values({
        id: MACHINE,
        owner_id: t.local.userId,
        name: 'Bravo',
        public_key: null,
        os: 'linux',
        arch: 'x64',
        tool_host_version: '1',
        protocol: '1.5',
        tools: '[]',
        sandboxes: false,
        gpu: false,
        enforcement: null,
        fingerprint: 'b'.repeat(64),
        is_hub_host: false,
        worker_enabled: true,
        ceiling: 'direct',
        paired_at: now,
        connected_at: null,
        last_seen_at: now,
        revoked_at: null,
      })
      .execute();
    beaOrg = await addOrg(t.handle.db, 'Bea', true);
    bea = await addPerson(t.handle.db, { name: 'Bea', orgs: [{ orgId: beaOrg, role: 'owner' }] });
    beaActor = { userId: bea, serverAdmin: false };
  });
  afterAll(async () => t.close());

  /** The module's tools over a stand-in swarm whose one linked peer is MACHINE here. */
  const tools = () =>
    swarmToolsFor(
      {
        swarm: () =>
          ({
            status: () =>
              Promise.resolve({ instances: [{ instanceId: PEER, linked: true, machineId: MACHINE, name: 'Bravo' }] }),
          }) as unknown as SwarmService,
        coordination: () => ({}) as unknown as SwarmCoordination,
        links: { welcome: () => ({ roots: ['/srv/work'] }) } as unknown as LinkHost,
        machines: () => machines,
      },
      { userId: t.local.userId, serverAdmin: false },
    );
  const run = async (port: SwarmToolPort, sessionId: string): Promise<string> => {
    const answer = await port.run(sessionId, { instanceId: PEER, command: 'true', level: 'direct' });
    return answer.ok ? 'ran' : answer.reason;
  };

  it('Bea’s session is refused at her level on the peer; an admin’s gets past it; assigned, so does hers', async () => {
    const forBea = tools()({ id: 's-bea', name: 'coder', owner: beaActor });
    expect(await run(forBea, 's-bea')).toMatch(
      /did not open a direct lease: You may use this machine up to none \(unassigned\)/,
    );
    const forAdmin = tools()({ id: 's-admin', name: 'coder', owner: admin() });
    const adminWhy = await run(forAdmin, 's-admin');
    expect(adminWhy).toMatch(/did not open a direct lease/);
    expect(adminWhy).not.toMatch(/up to none/);
    await machines.assign(admin(), MACHINE, bea);
    const assignedWhy = await run(forBea, 's-bea');
    expect(assignedWhy).not.toMatch(/up to none/);
    expect(assignedWhy).toBe(adminWhy);
    await machines.unassign(admin(), MACHINE, bea);
    expect(await run(forBea, 's-bea')).toMatch(/up to none \(unassigned\)/);
  });

  it('negative control: with no owner the port acts as its fallback, and Bea’s session gets past the level', async () => {
    const ownerless = tools()({ id: 's-bea', name: 'coder' });
    expect(await run(ownerless, 's-bea')).not.toMatch(/up to none/);
  });

  it('the session wiring hands the swarm tools the session’s owner', async () => {
    const created = await t.request('POST', '/v1/code/projects', {
      headers: personHeaders(bea, beaOrg),
      body: { name: 'bea-rooms', source: { kind: 'empty' } },
    });
    expect(created.statusCode, created.body).toBe(200);
    const project = created.json<CodeProject>();
    const before = swarmToolsOf(t.built.services);
    const seen: Parameters<SwarmToolsFor>[0][] = [];
    setSwarmTools(t.built.services, (session) => {
      seen.push(session);
      return tools()(session);
    });
    try {
      const principal = await personPrincipal(t.handle.db, bea, t.now(), beaOrg);
      const wiring = await roomSessionWiring(
        t.built.services,
        principal,
        { id: 's-wired', projectId: project.id },
        'coder',
      );
      wiring?.attach({} as RuntimePorts);
    } finally {
      setSwarmTools(t.built.services, before ?? null);
    }
    expect(seen).toEqual([{ id: 's-wired', name: 'coder', owner: { userId: bea, serverAdmin: false } }]);
  });
});
