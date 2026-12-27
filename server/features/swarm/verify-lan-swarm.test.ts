/**
 * L.23's proof: the LAN swarm with three real local apps (each its own app folder, SQLite file,
 * certificate and launch token) in this process, each on its own loopback address as its chosen interface
 * (`eth-swarm`, 127.0.0.0/8), with a fake Docker bridge (`docker0`, 127.88.0.0/16) listed beside it.
 *
 *  - Discovery: A, B and C find each other by their beacons on the chosen interface; a listener on the bridge's
 *    broadcast address hears nothing (MUTANT: beacons on every interface).
 *  - Pairing: B makes a code; A joins B with it (a device key, B's certificate pinned). The code is refused for C
 *    before it leaves A (its tag names B's certificate).
 *  - A session on A runs a command on B: Sandbox by default (in B's runner), audited on A.
 *  - B's ceiling caps it: with A's own ceiling at Direct, a Direct lease is refused while B keeps A at Sandbox
 *    (MUTANT: the ceiling ignored); B sets A to Direct and the command runs directly on B; B lowers it again and
 *    A's Direct session ends.
 *  - Accept workers off on B refuses A too; on again, A is back.
 *  - Negative control: C, never paired, sees A and B on the network but can lease nothing (no machine of theirs, a
 *    forged code refused: MUTANT pairing skipped, a socket posing as A refused) and sees no projects (B's gateway
 *    answers nothing but the device sockets).
 *
 * Mutants (./verify-lan-swarm-mutants.sh): pairing skipped, ceiling ignored, beacon on every interface.
 */
import { randomBytes } from 'node:crypto';
import { createSocket, type Socket } from 'node:dgram';
import { mkdtempSync, readFileSync, realpathSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir, type NetworkInterfaceInfo } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { MachinesData, SwarmPairingCode, SwarmStatus } from '../../../src/api/contract/index.ts';
import { dial } from '../../../packages/cli/src/worker/connection.ts';
import { newIdentity } from '../../../packages/cli/src/worker/identity.ts';
import { normalizePin, pinnedFetch } from '../../../packages/cli/src/worker/pin.ts';
import { parseConfig } from '../../../runner/src/config.ts';
import { HostExecEngine } from '../../../runner/src/worker-mode/host-engine.ts';
import { WorkerRunner } from '../../../runner/src/worker-mode/index.ts';
import type { RawInterfaces } from '../../core/lan/network.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_USER_ID } from '../auth/local.ts';
import { LOCAL_MODULES } from '../index.ts';
import { createLanModule } from '../lan/module.ts';
import { until, workerReport } from '../machines/fixture.ts';
import { machinesOf } from '../machines/module.ts';
import type { MachinesTables } from '../machines/repo.ts';
import type { LeasedHost } from '../machines/leases.ts';
import { tagOf } from './code.ts';
import { peerConnectUrl } from './links.ts';
import { createSwarmModule } from './module.ts';

const PROJECT = '1b2c3d4e-5f60-4a7b-8c9d-0e1f2a3b4c5d';
const PORT = 40_000 + Math.floor(Math.random() * 20_000);
const BRIDGE_BROADCAST = '127.88.255.255';
const ME = { userId: LOCAL_USER_ID, serverAdmin: false };

const iface = (address: string, netmask: string, mac: string): NetworkInterfaceInfo => ({
  address,
  netmask,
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
  readonly root: string;
  readonly folder: string;
  readonly engine: HostExecEngine;
  readonly runner: WorkerRunner;
}

const apps: App[] = [];
const scratch: string[] = [];

async function startApp(name: string, address: string, mac: string): Promise<App> {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), `cc-swarm-${name}-`)));
  scratch.push(root);
  const folder = path.join(root, 'server', PROJECT);
  mkdirSync(folder, { recursive: true });
  const engine = new HostExecEngine();
  const uid = process.getuid?.() ?? 1000;
  const runner = new WorkerRunner({
    config: parseConfig({
      runnerId: `swarm-runner-${name.toLowerCase()}`,
      hubUrl: 'ws://127.0.0.1:1/unused',
      socketPath: '/nonexistent.sock',
      projectRoot: root,
      sandboxUid: uid,
      sandboxGid: uid,
      images: { base: `alpine@sha256:${'2'.repeat(64)}` },
      profiles: { small: { image: 'base', memoryMiB: 256, cpus: 1, pids: 128, tmpMiB: 16 } },
      idleStopSeconds: 60,
    }),
    engine,
    realRoot: root,
  });
  const raw: RawInterfaces = {
    docker0: [iface('127.88.0.1', '255.255.0.0', '02:42:ac:58:00:01')],
    'eth-swarm': [iface(address, '255.0.0.0', mac)],
  };
  const interfaces = () => raw;
  const modules = [
    ...LOCAL_MODULES.filter((m) => m.id !== 'lan' && m.id !== 'swarm'),
    createLanModule({ interfaces, checkEveryMs: 50 }),
    createSwarmModule({ interfaces, beaconEveryMs: 100, roots: [root], sandboxes: runner }),
  ];
  const token = randomBytes(32).toString('hex');
  const t = await testServer(
    {
      LOCAL_TOKEN: token,
      LAN_PORT: '0',
      LAN_PREVIEW_PORT: '0',
      WORKER_GATEWAY_PORT: '0',
      LAN_BIND: address,
      SWARM_PORT: String(PORT),
      SWARM_NAME: name,
    },
    modules,
  );
  await t.built.app.listen({ host: '127.0.0.1', port: 0 });
  const bound = t.built.app.server.address();
  if (typeof bound !== 'object' || bound === null) throw new Error('the engine did not listen');
  const app: App = {
    name,
    t,
    base: `http://127.0.0.1:${String(bound.port)}`,
    token,
    root,
    folder,
    engine,
    runner,
  };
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

const swarm = async (app: App): Promise<SwarmStatus> => {
  const answer = await api(app, 'GET', '/v1/swarm');
  expect(answer.status).toBe(200);
  return answer.body as SwarmStatus;
};
const seenBy = async (app: App, other: App) =>
  (await swarm(app)).instances.find((instance) => instance.name === other.name);
const machines = (app: App) => {
  const found = machinesOf(app.t.built.services);
  if (found === undefined) throw new Error('no machines module');
  return found;
};
const audit = (app: App, leaseId: string) =>
  app.t.built.services.db
    .$extendTables<MachinesTables>()
    .selectFrom('machine_tool_audit')
    .select(['tool', 'target', 'ok'])
    .where('lease_id', '=', leaseId)
    .orderBy('id')
    .execute();
const lease = (app: App, machineId: string, level: 'sandbox' | 'direct', root: string): Promise<LeasedHost> =>
  machines(app).startLease(ME, {
    machineId,
    level,
    purpose: 'verify the LAN swarm',
    root,
    mode: 'acceptEdits',
    onPermission: () => Promise.resolve('allow_once'),
  });
const cmd = (host: LeasedHost, id: string, command: string) => host.call({ id, tool: 'cmd.run', input: { command } });
const sandboxed = (app: App): number => app.engine.execs.filter((exec) => exec.argv.includes('cc-run')).length;

describe('the LAN swarm (L.23)', () => {
  let a: App;
  let b: App;
  let c: App;
  let spy: Socket;
  const heardOnBridge: string[] = [];
  let machineOfB = '';
  let peerOfA = '';

  beforeAll(async () => {
    // A listener on the bridge's broadcast address: a beacon sent there went out on an interface nobody chose.
    spy = createSocket({ type: 'udp4', reuseAddr: true });
    spy.on('message', (bytes) => {
      heardOnBridge.push(bytes.toString('utf8'));
    });
    await new Promise<void>((resolve) => {
      spy.bind(PORT, BRIDGE_BROADCAST, resolve);
    });
    a = await startApp('Alpha', '127.0.0.11', 'a4:bb:6d:00:00:11');
    b = await startApp('Bravo', '127.0.0.12', 'a4:bb:6d:00:00:12');
    c = await startApp('Charlie', '127.0.0.13', 'a4:bb:6d:00:00:13');
  }, 60_000);

  afterAll(async () => {
    for (const app of apps.reverse()) {
      await app.t.close().catch(() => undefined);
      app.runner.close();
    }
    await new Promise<void>((resolve) => {
      spy.close(() => {
        resolve();
      });
    });
    for (const dir of scratch) rmSync(dir, { recursive: true, force: true });
  });

  it('A, B and C find each other on the chosen interface; nothing goes out on the bridge', async () => {
    for (const [one, others] of [
      [a, [b, c]],
      [b, [a, c]],
      [c, [a, b]],
    ] as const) {
      await until(
        async () => (await swarm(one)).instances.filter((i) => others.some((o) => o.name === i.name)).length === 2,
        `${one.name} to see ${others.map((o) => o.name).join(' and ')}`,
        15_000,
      );
    }
    const seen = await swarm(a);
    expect(seen.interface).toEqual({ name: 'eth-swarm', address: '127.0.0.11', network: '127.0.0.0/8' });
    expect(seen.instances.map((i) => i.name)).not.toContain('Alpha');
    const bravo = await seenBy(a, b);
    expect(bravo?.url).toMatch(/^https:\/\/127\.0\.0\.12:\d+$/);
    expect(bravo?.fingerprint).toMatch(/^([0-9A-F]{2}:){31}[0-9A-F]{2}$/);
    expect(bravo).toMatchObject({ accepting: true, linked: false, online: false });
    expect(heardOnBridge).toEqual([]);
  });

  it('A pairs with B by B’s code; a session on A runs a command on B, sandboxed by default, audited on A', async () => {
    const made = await api(b, 'POST', '/v1/swarm/pairing-codes');
    const madeCode = (made.body as SwarmPairingCode).code;
    expect(made.status).toBe(200);
    expect(madeCode).toMatch(/^[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}$/);
    const bravo = await seenBy(a, b);
    const charlie = await seenBy(a, c);
    // B's code is for B: joining C with it is refused before it leaves A, and C hears nothing.
    const wrong = await api(a, 'POST', '/v1/swarm/links', {
      instanceId: charlie?.instanceId,
      code: madeCode,
    });
    expect(wrong.status).toBe(409);
    expect((await swarm(c)).peers).toEqual([]);
    const joined = await api(a, 'POST', '/v1/swarm/links', {
      instanceId: bravo?.instanceId,
      code: madeCode,
    });
    expect(joined.status).toBe(200);
    const linked = (joined.body as SwarmStatus).instances.find((i) => i.name === 'Bravo');
    expect(linked).toMatchObject({ linked: true });
    machineOfB = linked?.machineId ?? '';
    await until(() => machines(a).isConnected(machineOfB), 'B to serve as A’s machine', 15_000);
    // The code was used once: a second join with it is refused.
    await api(a, 'DELETE', `/v1/swarm/links/${String(bravo?.instanceId)}`).then(() => undefined);
    const again = await api(a, 'POST', '/v1/swarm/links', {
      instanceId: bravo?.instanceId,
      code: madeCode,
    });
    expect(again.status).toBe(409);
    // Pair for real again with a fresh code (removing the link revoked the first machine).
    const fresh = await api(b, 'POST', '/v1/swarm/pairing-codes');
    const rejoined = await api(a, 'POST', '/v1/swarm/links', {
      instanceId: bravo?.instanceId,
      code: (fresh.body as SwarmPairingCode).code,
    });
    expect(rejoined.status).toBe(200);
    machineOfB = (rejoined.body as SwarmStatus).instances.find((i) => i.name === 'Bravo')?.machineId ?? '';
    await until(() => machines(a).isConnected(machineOfB), 'B to serve as A’s machine', 15_000);

    const listed = await api(a, 'GET', '/v1/machines');
    expect((listed.body as MachinesData).machines.find((m) => m.id === machineOfB)).toMatchObject({
      name: 'Bravo',
      online: true,
      ceiling: 'sandbox',
    });
    const peers = (await swarm(b)).peers.filter((peer) => peer.online);
    expect(peers).toHaveLength(1);
    expect(peers[0]).toMatchObject({ name: 'Alpha', ceiling: 'sandbox', online: true });
    peerOfA = peers[0]?.peerId ?? '';

    const boxed = await lease(a, machineOfB, 'sandbox', b.folder);
    expect(await cmd(boxed, 's1', 'echo boxed > boxed.txt')).toMatchObject({ ok: true });
    expect(readFileSync(path.join(b.folder, 'boxed.txt'), 'utf8')).toBe('boxed\n');
    // It ran in B's runner (the sandbox), not beside it.
    expect(sandboxed(b)).toBe(1);
    expect(await audit(a, boxed.lease.id)).toEqual([{ tool: 'cmd.run', target: 'echo', ok: true }]);
    await machines(a).endLease(boxed.lease.id, ME);
  });

  it('B’s ceiling caps it: Direct is refused while B keeps A at Sandbox; set to Direct it runs on B directly', async () => {
    // A's own ceiling for B goes to Direct: B's still says Sandbox.
    expect((await api(a, 'PATCH', `/v1/machines/${machineOfB}`, { ceiling: 'direct' })).status).toBe(200);
    await expect(lease(a, machineOfB, 'direct', b.folder)).rejects.toThrow();
    expect((await api(b, 'PATCH', `/v1/swarm/peers/${peerOfA}`, { ceiling: 'direct' })).status).toBe(200);
    const direct = await lease(a, machineOfB, 'direct', b.folder);
    expect(await cmd(direct, 'd1', 'echo direct > direct.txt')).toMatchObject({ ok: true });
    expect(readFileSync(path.join(b.folder, 'direct.txt'), 'utf8')).toBe('direct\n');
    expect(sandboxed(b)).toBe(1);
    // Nothing of B's own reaches a peer's command: not its launch token.
    const env = await cmd(direct, 'd2', 'env > env.txt');
    expect(env).toMatchObject({ ok: true });
    expect(readFileSync(path.join(b.folder, 'env.txt'), 'utf8')).not.toContain(b.token);
    // B lowers it again: A's Direct session there ends.
    expect((await api(b, 'PATCH', `/v1/swarm/peers/${peerOfA}`, { ceiling: 'sandbox' })).status).toBe(200);
    await until(
      async () => !(await cmd(direct, `d3-${String(Date.now())}`, 'true').catch(() => ({ ok: false }))).ok,
      'A’s Direct session on B to end',
      15_000,
    );
    await expect(lease(a, machineOfB, 'direct', b.folder)).rejects.toThrow();
  });

  it('Accept workers off on B refuses A too; on again, A is back', async () => {
    expect((await api(b, 'PATCH', '/v1/worker-gateway', { acceptWorkers: false })).status).toBe(200);
    await until(() => !machines(a).isConnected(machineOfB), 'B to drop A', 15_000);
    await until(async () => (await seenBy(a, b))?.accepting === false, 'B’s beacon to say it accepts nobody', 15_000);
    expect(machines(a).isConnected(machineOfB)).toBe(false);
    expect((await api(b, 'PATCH', '/v1/worker-gateway', { acceptWorkers: true })).status).toBe(200);
    await until(() => machines(a).isConnected(machineOfB), 'A to be back on B', 30_000);
  }, 60_000);

  it('C, never paired, sees A and B but can lease nothing and sees no projects', async () => {
    const view = await swarm(c);
    expect(view.instances.map((i) => i.name).sort()).toEqual(['Alpha', 'Bravo']);
    expect(view.instances.every((i) => !i.linked && i.machineId === null)).toBe(true);
    expect(((await api(c, 'GET', '/v1/machines')).body as MachinesData).machines).toEqual([]);
    await expect(lease(c, machineOfB, 'sandbox', b.folder)).rejects.toMatchObject({ code: 'not_found' });

    const bravo = await seenBy(c, b);
    const fingerprint = bravo?.fingerprint ?? '';
    // A forged code with a valid tag for B's certificate: B never made it, so it pairs nobody.
    const forged = `ABCDEFGH${tagOf('ABCDEFGH', fingerprint) ?? ''}`;
    const tried = await api(c, 'POST', '/v1/swarm/links', {
      instanceId: bravo?.instanceId,
      code: forged,
    });
    expect(tried.status).toBe(409);
    expect((await swarm(c)).instances.find((i) => i.name === 'Bravo')?.linked).toBe(false);
    expect((await swarm(b)).peers.every((peer) => peer.name === 'Alpha')).toBe(true);

    // A socket posing as A's peer id with another key is refused at the challenge.
    const pin = normalizePin(fingerprint) ?? '';
    const stranger = await newIdentity(bravo?.url ?? '');
    await expect(
      dial({
        url: peerConnectUrl(bravo?.url ?? ''),
        identity: { stored: { ...stranger.stored, machineId: peerOfA }, sign: (bytes) => stranger.sign(bytes) },
        report: workerReport(),
        pin,
      }),
    ).rejects.toMatchObject({ reason: 'bad_signature' });

    // B's gateway answers nothing but the device sockets: no projects, no sessions, no settings, with its token or not.
    const viaGateway = pinnedFetch(pin);
    for (const route of ['/v1/code/projects', '/v1/sessions', '/v1/swarm', '/v1/machines']) {
      for (const authorization of [`Bearer ${b.token}`, null]) {
        const answer = await viaGateway(`${bravo?.url ?? ''}${route}`, {
          headers: authorization === null ? {} : { authorization },
        });
        expect([route, answer.status]).toEqual([route, 403]);
      }
    }
  });
});
