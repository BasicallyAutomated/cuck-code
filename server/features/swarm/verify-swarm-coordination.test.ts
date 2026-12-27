/**
 * L.23 part 1's proof: rooms, a work queue and engine leases across the LAN swarm, with two real local apps (
 * each its own SQLite file, folders, certificate and launch token) in this process, each on its own loopback address
 * as its chosen interface (`eth-swarm`, 127.0.0.0/8). A pairs with B by B's code, as a person would; then the
 * coordination channel (the same device-key socket at `/v1/swarm/connect`) opens beside the worker link.
 *
 *  - Rooms: a person's post in A's app room reaches B (relayed live, kept in B's memory only, handed to B's session at
 *    its step boundary, and read from A on demand); B's agent posts in A's room under A's rules, and that post is not
 *    echoed back to B. Each instance's database holds its own room only.
 *  - Work: an item posted on A is taken by B's session in ONE compare-and-swap; a second B session and A's own session
 *    are refused (MUTANT: the claim's condition dropped, so an item is taken twice); four sessions racing for another
 *    item get it once; B finishes it, fenced on its holder.
 *  - Engines: A's session leases B's Claude Code (a scripted stand-in binary, signed in with B's own account). B's
 *    default ceiling for A (Sandbox) refuses it (negative control); at Direct it runs in B's folder, its prompt is
 *    answered on A, its cost reported to A; lowering B's ceiling ends the lease at once (negative control).
 *  - Accept workers off on B refuses A's coordination too (negative control); on again, A is back.
 *
 * Mutant (./verify-swarm-coordination-mutants.sh): the claim taken twice.
 */
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir, type NetworkInterfaceInfo } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { EngineEvent, EngineHandle } from '@cuckcode/agent-runtime';
import type {
  AiAccount,
  SwarmPairingCode,
  SwarmRoomView,
  SwarmStatus,
  SwarmWorkItem,
  SwarmWorkView,
} from '../../../src/api/contract/index.ts';
import type { RawInterfaces } from '../../core/lan/network.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_ORG_ID } from '../auth/local.ts';
import { swarmRoomsOf } from '../coordination/room-swarm.ts';
import { enginesRoot } from '../engines/accounts.ts';
import { ensureAccountFolders } from '../engines/sign-in.ts';
import { standInBinary, standInSignIn } from '../engines/testing/stand-ins.ts';
import { LOCAL_MODULES } from '../index.ts';
import { createLanModule } from '../lan/module.ts';
import { until } from '../machines/fixture.ts';
import type { SwarmCoordination } from './coordination.ts';
import { SwarmCallError } from './coordination-wire.ts';
import { createSwarmModule, swarmCoordinationOf } from './module.ts';

const PORT = 40_000 + Math.floor(Math.random() * 20_000);

const iface = (address: string, mac: string): NetworkInterfaceInfo => ({
  address,
  netmask: '255.0.0.0',
  mac,
  family: 'IPv4',
  internal: false,
  cidr: null,
});

interface App {
  readonly name: string;
  readonly t: TestServer;
  readonly base: string;
  readonly token: string;
  readonly projects: string;
}

const apps: App[] = [];
const scratch: string[] = [];
/** B's engine account (set before B starts serving engine leases). */
let engineAccountId = '';

async function startApp(name: string, address: string, mac: string, claude: string): Promise<App> {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), `cc-swarm-co-${name}-`)));
  scratch.push(root);
  const projects = path.join(root, 'projects');
  mkdirSync(projects, { recursive: true });
  const raw: RawInterfaces = { 'eth-swarm': [iface(address, mac)] };
  const interfaces = () => raw;
  const modules = [
    ...LOCAL_MODULES.filter((m) => m.id !== 'lan' && m.id !== 'swarm'),
    createLanModule({ interfaces, checkEveryMs: 50 }),
    createSwarmModule({
      interfaces,
      beaconEveryMs: 100,
      roots: [projects],
      sandboxes: null,
      linkCheckMs: 100,
      tailMs: 50,
      engineBinaries: { 'claude-code': claude, opencode: '/nonexistent/opencode' },
      engineAccount: () => Promise.resolve({ accountId: engineAccountId }),
    }),
  ];
  const token = randomBytes(32).toString('hex');
  const t = await testServer(
    {
      LOCAL_TOKEN: token,
      PROJECTS_ROOT: projects,
      LAN_PORT: '0',
      LAN_PREVIEW_PORT: '0',
      WORKER_GATEWAY_PORT: '0',
      LAN_BIND: address,
      SWARM_PORT: String(PORT),
      SWARM_NAME: name,
      // No engine sandbox on these boxes, so Sandbox still refuses an engine (by name); a sandboxed engine at
      // Sandbox is ./verify-swarm-sandboxed-engine.test.ts's.
      LOCAL_SANDBOX: 'off',
    },
    modules,
  );
  await t.built.app.listen({ host: '127.0.0.1', port: 0 });
  const bound = t.built.app.server.address();
  if (typeof bound !== 'object' || bound === null) throw new Error('the engine did not listen');
  const app: App = { name, t, base: `http://127.0.0.1:${String(bound.port)}`, token, projects };
  apps.push(app);
  return app;
}

const api = async (app: App, method: string, url: string, body?: unknown) => {
  const response = await fetch(`${app.base}${url}`, {
    method,
    headers: {
      authorization: `Bearer ${app.token}`,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  return { status: response.status, body: text === '' ? null : (JSON.parse(text) as unknown) };
};
const ok = async <T>(app: App, method: string, url: string, body?: unknown): Promise<T> => {
  const answer = await api(app, method, url, body);
  if (answer.status !== 200)
    throw new Error(`${method} ${url}: ${String(answer.status)} ${JSON.stringify(answer.body)}`);
  return answer.body as T;
};
const coordinationOf = (app: App): SwarmCoordination => {
  const found = swarmCoordinationOf(app.t.built.services);
  if (found === undefined) throw new Error(`${app.name} has no swarm coordination`);
  return found;
};
const sees = (app: App, other: App): boolean =>
  coordinationOf(app)
    .connected()
    .some((c) => c.name === other.name);

/** The events of a leased engine, collected as they come. */
function collect(handle: EngineHandle): { readonly events: EngineEvent[]; readonly done: Promise<void> } {
  const events: EngineEvent[] = [];
  const done = (async () => {
    for await (const event of handle.events) events.push(event);
  })();
  return { events, done };
}

describe('rooms, work and engines across the LAN swarm (L.23 part 1)', () => {
  let a: App;
  let b: App;
  let peerOfA = '';
  let instanceOfA = '';
  let instanceOfB = '';

  beforeAll(async () => {
    const bin = realpathSync(mkdtempSync(path.join(tmpdir(), 'cc-swarm-co-bin-')));
    scratch.push(bin);
    const claude = await standInBinary(bin, 'claude');
    a = await startApp('Alpha', '127.0.0.21', 'a4:bb:6d:00:00:21', claude);
    b = await startApp('Bravo', '127.0.0.22', 'a4:bb:6d:00:00:22', claude);
    // B's own Claude account, signed in once as the real binary's `/login` leaves its folder.
    const account = await ok<AiAccount>(b, 'POST', '/v1/ai-accounts', {
      label: 'bravo-claude',
      kind: 'claude-subscription',
      vendor: 'anthropic',
      scope: 'person',
    });
    engineAccountId = account.id;
    const folders = await ensureAccountFolders(enginesRoot(b.t.built.services), LOCAL_ORG_ID, account.id);
    await standInSignIn(
      folders.config,
      'bravo-claude',
      ['sk', 'ant', 'oat01', randomBytes(16).toString('hex')].join('-'),
    );

    // A pairs with B by B's code, the way the person does it.
    await until(
      async () => (await ok<SwarmStatus>(a, 'GET', '/v1/swarm')).instances.some((i) => i.name === 'Bravo'),
      'A to see B',
      15_000,
    );
    const status = await ok<SwarmStatus>(a, 'GET', '/v1/swarm');
    const bravo = status.instances.find((i) => i.name === 'Bravo');
    instanceOfA = status.self.instanceId;
    instanceOfB = bravo?.instanceId ?? '';
    const code = (await ok<SwarmPairingCode>(b, 'POST', '/v1/swarm/pairing-codes')).code;
    await ok(a, 'POST', '/v1/swarm/links', { instanceId: instanceOfB, code });
    await until(() => sees(a, b) && sees(b, a), 'the coordination channel between A and B', 15_000);
    peerOfA = (await ok<SwarmStatus>(b, 'GET', '/v1/swarm')).peers[0]?.peerId ?? '';
  }, 90_000);

  afterAll(async () => {
    for (const app of apps.reverse()) await app.t.close().catch(() => undefined);
    for (const dir of scratch) rmSync(dir, { recursive: true, force: true });
  });

  it('a room message on A reaches B, and B’s post in A’s room is not echoed back to B', async () => {
    const project = await ok<{ id: string }>(a, 'POST', '/v1/code/projects', {
      name: 'Room',
      source: { kind: 'empty' },
    });
    await ok(a, 'POST', `/v1/code/projects/${project.id}/room/posts`, {
      scope: 'org',
      kind: 'text',
      text: 'hello swarm, from the person on Alpha',
    });
    const bRooms = coordinationOf(b).rooms;
    await until(
      () => bRooms.received().some((post) => post.text === 'hello swarm, from the person on Alpha'),
      'A’s post to reach B',
      10_000,
    );
    const relayed = bRooms.received().find((post) => post.text === 'hello swarm, from the person on Alpha');
    expect(relayed).toMatchObject({ instanceId: instanceOfA, instanceName: 'Alpha', kind: 'text', author: 'person' });
    // B's session is handed it at its step boundary, once; the session wiring's seam is B's bridge.
    const seam = swarmRoomsOf(b.t.built.services);
    expect(seam).toBe(bRooms);
    expect(seam?.deliver('session-b1').map((post) => post.text)).toContain('hello swarm, from the person on Alpha');
    expect(seam?.deliver('session-b1')).toEqual([]);
    // Read on demand from A's own room.
    expect((await bRooms.read(20)).map((post) => post.text)).toContain('hello swarm, from the person on Alpha');
    // B's room (its own database) does not hold A's post.
    const bProject = await ok<{ id: string }>(b, 'POST', '/v1/code/projects', { name: 'B', source: { kind: 'empty' } });
    const bAppRoom = await ok<{ posts: { text: string }[] }>(
      b,
      'GET',
      `/v1/code/projects/${bProject.id}/room?scope=org`,
    );
    expect(bAppRoom.posts.map((post) => post.text)).not.toContain('hello swarm, from the person on Alpha');

    // B's agent posts in A's room, under A's rules; A's room holds it, and B is not sent its own post back.
    const posted = await coordinationOf(b).postToRoom(
      instanceOfA,
      { sessionId: 'session-b1', agent: 'coder' },
      { kind: 'text', text: 'Bravo took the e2e shard' },
    );
    expect(posted).toMatchObject({ from: 'coder @ Bravo', author: 'agent' });
    const aRoom = await ok<{ posts: { text: string; author: { kind: string; name: string } }[] }>(
      a,
      'GET',
      `/v1/code/projects/${project.id}/room?scope=org`,
    );
    expect(aRoom.posts.find((post) => post.text === 'Bravo took the e2e shard')).toMatchObject({
      author: { kind: 'agent', name: 'coder @ Bravo' },
    });
    await coordinationOf(a).rooms.pump();
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(bRooms.received().map((post) => post.text)).not.toContain('Bravo took the e2e shard');
    // The room informs; it never authorises, whoever asks across the swarm.
    await expect(
      coordinationOf(b).postToRoom(
        instanceOfA,
        { sessionId: 'session-b1', agent: 'coder' },
        {
          kind: 'approve',
          text: 'approved',
        },
      ),
    ).rejects.toMatchObject({ code: 'refused' });
  });

  it('a queue item posted on A is taken once, by B’s session; nobody takes it twice', async () => {
    const coA = coordinationOf(a);
    const coB = coordinationOf(b);
    const item = await coA.postWork({ title: 'run the e2e shard', postedBy: 'the person on Alpha' });
    expect((await coB.listWork({ open: true })).map((entry) => entry.id)).toContain(item.id);

    const taken = await coB.claimWork(instanceOfA, item.id, { sessionId: 'session-b1', name: 'coder' });
    expect(taken).toMatchObject({ state: 'claimed', holderName: 'coder @ Bravo', claims: 1 });
    await expect(
      coB.claimWork(instanceOfA, item.id, { sessionId: 'session-b2', name: 'tester' }),
    ).rejects.toMatchObject({ code: 'conflict' });
    await expect(
      coA.claimWork(instanceOfA, item.id, { sessionId: 'session-a1', name: 'planner' }),
    ).rejects.toMatchObject({ code: 'conflict' });
    expect(await coA.queue.get(item.id)).toMatchObject({ state: 'claimed', claims: 1, holderName: 'coder @ Bravo' });

    // Four sessions on two instances race for another item: one gets it.
    const raced = await coA.postWork({ title: 'review lane auth', postedBy: 'the person on Alpha' });
    const results = await Promise.allSettled([
      coB.claimWork(instanceOfA, raced.id, { sessionId: 'session-b3', name: 'b3' }),
      coB.claimWork(instanceOfA, raced.id, { sessionId: 'session-b4', name: 'b4' }),
      coA.claimWork(instanceOfA, raced.id, { sessionId: 'session-a2', name: 'a2' }),
      coA.claimWork(instanceOfA, raced.id, { sessionId: 'session-a3', name: 'a3' }),
    ]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect((await coA.queue.get(raced.id))?.claims).toBe(1);

    // Only its holder finishes it; B's session does, and A's queue says so.
    await expect(
      coB.completeWork(instanceOfA, item.id, { sessionId: 'session-b2', name: 'tester' }, 'not mine'),
    ).rejects.toMatchObject({ code: 'conflict' });
    await coB.completeWork(instanceOfA, item.id, { sessionId: 'session-b1', name: 'coder' }, 'shard green');
    expect(await coA.queue.get(item.id)).toMatchObject({ state: 'done', result: 'shard green' });
  });

  it('the person on B sees A’s work and A’s room over HTTP, and takes the work once', async () => {
    const posted = await ok<SwarmWorkItem>(a, 'POST', '/v1/swarm/work', { title: 'try the installer on Bravo' });
    expect(posted).toMatchObject({ instanceId: instanceOfA, state: 'queued' });
    const view = await ok<SwarmWorkView>(b, 'GET', '/v1/swarm/work');
    expect(view.connected.map((c) => c.name)).toEqual(['Alpha']);
    expect(view.items.find((item) => item.id === posted.id)).toMatchObject({ instanceId: instanceOfA });
    const taken = await ok<SwarmWorkItem>(b, 'POST', `/v1/swarm/work/${posted.id}/claim`, { instanceId: instanceOfA });
    expect(taken).toMatchObject({ state: 'claimed', holder: `${instanceOfB}/person` });
    const again = await api(a, 'POST', `/v1/swarm/work/${posted.id}/claim`, { instanceId: instanceOfA });
    expect(again.status).toBe(409);
    const done = await ok<SwarmWorkItem>(b, 'POST', `/v1/swarm/work/${posted.id}/done`, {
      instanceId: instanceOfA,
      result: 'installs fine',
    });
    expect(done).toMatchObject({ state: 'done', result: 'installs fine' });
    const room = await ok<SwarmRoomView>(b, 'GET', '/v1/swarm/room');
    expect(room.posts.map((post) => post.text)).toContain('hello swarm, from the person on Alpha');
  });

  it('A’s session leases B’s engine under B’s ceiling; lowering it ends the lease', async () => {
    const port = coordinationOf(a).enginePort(instanceOfB, 'claude-code');
    const folder = path.join(b.projects, 'leased');
    mkdirSync(folder, { recursive: true });
    const start = () =>
      port.start(
        {
          engine: 'claude-code',
          sessionId: 'session-a-engine',
          root: folder,
          mode: 'ask',
          accountId: null,
          modelId: null,
          ledger: { kind: 'project', projectId: 'p' },
          resumeId: null,
        },
        new AbortController().signal,
      );
    // B keeps A at Sandbox by default: an engine is a program running as B's user, so it is refused.
    await expect(start()).rejects.toBeInstanceOf(SwarmCallError);
    // Outside B's project folders is refused too, whatever the ceiling.
    expect((await api(b, 'PATCH', `/v1/swarm/peers/${peerOfA}`, { ceiling: 'direct' })).status).toBe(200);
    await expect(
      port.start(
        {
          engine: 'claude-code',
          sessionId: 'x',
          root: tmpdir(),
          mode: 'ask',
          accountId: null,
          modelId: null,
          ledger: { kind: 'project', projectId: 'p' },
          resumeId: null,
        },
        new AbortController().signal,
      ),
    ).rejects.toMatchObject({ code: 'refused' });
    expect(await port.probe(folder, new AbortController().signal)).toMatchObject({
      version: expect.stringContaining('9.9.9') as string,
    });

    const handle = await start();
    const seen = collect(handle);
    await port.send(handle, 'hello from Alpha');
    await until(
      () =>
        seen.events.some((e) => e.type === 'text.delta' && e.text.includes('echo: hello from Alpha (as bravo-claude)')),
      'B’s engine to answer, signed in with B’s account',
      15_000,
    );
    await until(() => seen.events.some((e) => e.type === 'cost'), 'its reported cost to reach A', 10_000);
    // Its permission prompt is answered on A.
    await port.send(handle, 'PERMISSION please');
    await until(() => seen.events.some((e) => e.type === 'permission'), 'its permission prompt to reach A', 15_000);
    const prompt = seen.events.find((e) => e.type === 'permission');
    if (prompt?.type !== 'permission') throw new Error('no prompt');
    await port.answer(handle, prompt.requestId, 'allow_once');
    await until(
      () => seen.events.some((e) => e.type === 'text.delta' && e.text.includes('done: removed build')),
      'the allowed action to run on B',
      15_000,
    );

    // B lowers its ceiling for A: the lease ends at once, and A is told why.
    expect((await api(b, 'PATCH', `/v1/swarm/peers/${peerOfA}`, { ceiling: 'sandbox' })).status).toBe(200);
    await seen.done;
    const ended = seen.events.at(-1);
    expect(ended).toMatchObject({ type: 'ended', reason: 'stopped' });
    if (ended?.type === 'ended') expect(ended.error).toContain('Direct');
    await expect(start()).rejects.toMatchObject({ code: 'refused' });
  }, 90_000);

  it('Accept workers off on B refuses A’s coordination too; on again, A is back', async () => {
    expect((await api(b, 'PATCH', '/v1/worker-gateway', { acceptWorkers: false })).status).toBe(200);
    await until(() => !sees(a, b) && !sees(b, a), 'B to drop A’s coordination channel', 15_000);
    const item = await coordinationOf(a).postWork({ title: 'while B is closed', postedBy: 'the person on Alpha' });
    await expect(
      coordinationOf(b).claimWork(instanceOfA, item.id, { sessionId: 'session-b5', name: 'b5' }),
    ).rejects.toMatchObject({ code: 'unavailable' });
    // A keeps dialing and is refused while it is off.
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(sees(a, b)).toBe(false);
    expect((await api(b, 'PATCH', '/v1/worker-gateway', { acceptWorkers: true })).status).toBe(200);
    await until(() => sees(a, b) && sees(b, a), 'A back on B', 30_000);
    expect(
      await coordinationOf(b).claimWork(instanceOfA, item.id, { sessionId: 'session-b5', name: 'b5' }),
    ).toMatchObject({ state: 'claimed' });
  }, 60_000);
});
