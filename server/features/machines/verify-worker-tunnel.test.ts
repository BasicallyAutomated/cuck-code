/**
 * verify-worker-tunnel (2026-11-23; ledger A5.38, the app half; the worker tunnel contract): the real local engine (SQLite) whose worker
 * gateway has NO address on the network (it is bound to 192.0.2.1, TEST-NET-1, which never binds), linked to the
 * stand-in hub at 2.4 with `hubWorkers` and `hubWorkerTunnel`. The hub's end of each tunnel is
 * ../app-link/testing/worker-tunnel-hub.ts (the SDK's rules: seq, windows); the agent's end is a loopback door per
 * tunnel kind standing in for the agent's in-process tunnel stream; the worker is the real TS worker client (device
 * key, handshake, pin, WorkerSide; pinnedFetch for transfers), dialling that door.
 *
 *  §1  the hub mints a code while the gateway has no address: `routes: ['hub']`, the hub-only URL of the gateway's
 *      certificate, no `gateway-down`; with an address the answer is `['lan', 'hub']`, and without the capability it is
 *      the 2.3 answer (no `routes`)
 *  §2  the worker pairs and connects THROUGH the tunnel (pinned): accepted at once, connected, `connection.route: 'hub'`
 *      on its Machines entry, on the fleet board, `connected` to the hub; a Direct lease runs a tool on its own socket
 *  §3  a transfer rides a `transfer` tunnel over the HTTPS road (3 MiB, past every window, intact); a control route is
 *      refused `local-only` there, and the LAN swarm's peer endpoint is never served through the door (403)
 *  §4  the hub never saw a plaintext byte: the file's text, `auth.connect` and the machine id are absent from every byte
 *      it carried both ways, and every tunnel began with a TLS record (positive control: plaintext sent through a
 *      tunnel IS found in the capture by the same check)
 *  §5  Accept workers off closes the live tunnel (`not-accepting`) and refuses the next open; on again, it reconnects
 *      (and, its road unchanged, the machine's history still holds one `machine.connected`)
 *  §6  a new stream closes every tunnel at the app's end (`link`, the hub never told); a 2.3 hub: the pairing answer is
 *      today's `gateway-down` refusal byte for byte, and a tunnel open gets no answer
 *
 * Mutants (./verify-worker-tunnel-mutants.sh): door-ignores-accepting, door-serves-swarm-peer, tunnel-without-capability
 * and connected-every-time are caught here; credit-overrun-accepted, new-stream-keeps-tunnels, queue-unbounded and
 * lost-batch-keeps-tunnels by ./hub-tunnel.test.ts; door-no-handshake-deadline and door-no-idle by
 * ./tunnel-door.test.ts.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hostFactory } from '../../../packages/cli/src/worker/command.ts';
import { connectUrl, dial } from '../../../packages/cli/src/worker/connection.ts';
import { newIdentity, type Identity } from '../../../packages/cli/src/worker/identity.ts';
import { normalizePin, pinnedFetch, pinnedSocket } from '../../../packages/cli/src/worker/pin.ts';
import {
  parseHubWorkerPairingCode,
  viaHubUrl,
  type AppLinkCapability,
  type AppLinkHubWorkerPairingCode,
  type AppLinkUpItem,
} from '../../../packages/sdk/src/hub/app-link/index.ts';
import { memoryJournal, WorkerSide } from '../../../packages/tool-host/src/wire/worker.ts';
import type { AppLinkStatus, FleetData, MachinesData, WorkerGateway } from '../../../src/api/contract/index.ts';
import { loadConfig } from '../../core/config.ts';
import { startServer, type RunningServer } from '../../core/server.ts';
import { StandInHub } from '../app-link/testing/stand-in-hub.ts';
import { agentDoor, TunnelClosed, WorkerTunnelHub } from '../app-link/testing/worker-tunnel-hub.ts';
import { appLinkSeams, resetAppLinkSeams } from '../app-link/seams.ts';
import { LOCAL_USER_ID } from '../auth/local.ts';
import { LOCAL_MODULES } from '../index.ts';
import { until, workerReport } from './fixture.ts';
import { hubMachineId } from './hub-agents.ts';
import { HubWorkers } from './hub-workers.ts';
import { hubTunnelsOf, machineSyncOf, machinesOf, workerGatewayOf } from './module.ts';
import type { MachinesTables } from './repo.ts';

const TOKEN = randomUUID().replaceAll('-', '');
const AGENT = 'cm-smallpi_01';
const CAPS_24: readonly AppLinkCapability[] = [
  'projects',
  'machines',
  'rows',
  'hubMachines',
  'leases',
  'hubWorkers',
  'hubWorkerTunnel',
];
const MARKER = `cuck-tunnel-plaintext-${randomUUID()}`;
const TEST_PEER_PATH = '/v1/test-peer/connect';

const suite = process.platform === 'win32' ? describe.skip : describe;

suite('verify-worker-tunnel: an off-LAN worker reaches the app through the linked hub', () => {
  let dir: string;
  let root: string;
  let server: RunningServer | null = null;
  let hub: StandInHub;
  let tunnels: WorkerTunnelHub;
  const closers: (() => Promise<void>)[] = [];
  const sides: WorkerSide[] = [];
  let socketDoor: Awaited<ReturnType<typeof agentDoor>>;
  let transferDoor: Awaited<ReturnType<typeof agentDoor>>;
  let minted: AppLinkHubWorkerPairingCode;
  let identity: Identity;
  let pin: string;
  let machineId: string;
  let live: { closed: () => boolean } | null = null;
  let peerHits = 0;
  let request = 0;

  const services = () => (server as RunningServer).built.services;
  const machines = () => {
    const service = machinesOf(services());
    if (service === undefined) throw new Error('no machines module');
    return service;
  };

  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- a JSON reply's type is the caller's to assert
  async function local<T>(method: string, path: string, body?: unknown): Promise<{ status: number; json: T }> {
    const res = await fetch(`${(server as RunningServer).url}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${TOKEN}`,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await res.text();
    return { status: res.status, json: (text === '' ? null : JSON.parse(text)) as T };
  }

  async function ask(body: Readonly<Record<string, unknown>>): Promise<AppLinkUpItem & { type: 'reply' }> {
    request += 1;
    const reply = await hub.ask(body as never);
    if (reply.type !== 'reply') throw new Error(`no reply to request ${String(request)}`);
    return reply;
  }

  async function linkedWith(apiVersion: string, capabilities: readonly AppLinkCapability[]): Promise<void> {
    const opened = hub.streamsOpened.length;
    hub.apiVersion = apiVersion;
    hub.capabilities = capabilities;
    hub.dropStreams();
    tunnels.linkLost();
    await until(
      async () => {
        const status = (await local<AppLinkStatus>('GET', '/v1/app-link')).json;
        return (
          hub.streamsOpened.length > opened &&
          status.state === 'connected' &&
          capabilities.every((cap) => status.capabilities.includes(cap)) &&
          status.capabilities.length === capabilities.length
        );
      },
      `the link at ${apiVersion}`,
      15_000,
    );
  }

  /** Connects the paired identity as a live worker through the socket door. */
  async function connectWorker(): Promise<{ closed: () => boolean }> {
    const side = await WorkerSide.start({
      journal: memoryJournal(),
      createHost: hostFactory([root], false, process.env, null),
    });
    sides.push(side);
    const { socket } = await dial({ url: connectUrl(socketDoor.url), identity, report: workerReport(), pin });
    let closed = false;
    socket.onClose(() => {
      closed = true;
    });
    side.attach(socket);
    return { closed: () => closed };
  }

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'verify-worker-tunnel-'));
    root = join(dir, 'root');
    await mkdir(root, { recursive: true });
    appLinkSeams.reconnectDelayMs = () => 40;
    hub = new StandInHub({ apiVersion: '2.4', heartbeatMs: 150, capabilities: CAPS_24 });
    await hub.start();
    tunnels = new WorkerTunnelHub((frame) => hub.sendFrame(frame));
    hub.onWorkerTunnelItem = (item) => {
      tunnels.onItem(item);
    };
    const config = loadConfig({
      NODE_ENV: 'test',
      LOG_LEVEL: process.env['T1_LOG'] ?? 'silent',
      HOST: '127.0.0.1',
      PORT: '0',
      LOCAL_TOKEN: TOKEN,
      DATABASE_URL: `sqlite:${join(dir, 'local.db')}`,
      SERVER_SECRET: 'app-secret-of-this-folder-0123456789abcdef',
      MAIL_DRIVER: 'memory',
      JOBS_ENABLED: 'false',
      RATE_LIMIT_PER_MINUTE: '0',
      RATE_LIMIT_AUTH_PER_MINUTE: '0',
      STORAGE_LOCAL_DIR: join(dir, 'storage'),
      PROJECTS_ROOT: join(dir, 'projects'),
      LLM_MODELS: 'fake/echo',
      LAN_BIND: '127.0.0.1',
      LAN_PORT: '0',
      LAN_PREVIEW_PORT: '0',
      LAN_STATE_FILE: join(dir, 'lan.json'),
      // No address on the network: TEST-NET-1 never binds here, so the LAN road is down.
      WORKER_GATEWAY_BIND: '192.0.2.1',
      WORKER_GATEWAY_PORT: '0',
    });
    server = await startServer(config, LOCAL_MODULES);
    // A socket the LAN swarm's way would serve by path (its own handshake): the door must never reach it.
    workerGatewayOf(services())?.addPeerEndpoint(
      TEST_PEER_PATH,
      {
        handleUpgrade: (_request, socket) => {
          peerHits += 1;
          socket.end('HTTP/1.1 418 Peer\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
        },
      },
      () => undefined,
    );
    const paired = await local<AppLinkStatus>('POST', '/v1/app-link/pair', { hubUrl: hub.url, code: hub.issueCode() });
    expect(paired.status, JSON.stringify(paired.json)).toBe(200);
    await until(
      async () => (await local<AppLinkStatus>('GET', '/v1/app-link')).json.state === 'connected',
      'the link',
      15_000,
    );
    expect((await local<AppLinkStatus>('GET', '/v1/app-link')).json.capabilities).toContain('hubWorkerTunnel');
    socketDoor = await agentDoor(tunnels, AGENT, 'socket');
    transferDoor = await agentDoor(tunnels, AGENT, 'transfer');
    closers.push(
      () => socketDoor.close(),
      () => transferDoor.close(),
    );
  }, 90_000);

  afterAll(async () => {
    resetAppLinkSeams();
    for (const side of sides) await side.close().catch(() => undefined);
    for (const close of closers) await close().catch(() => undefined);
    if (server !== null) await server.stop();
    await hub.stop();
    await rm(dir, { recursive: true, force: true });
  });

  it('§1 mints a hub-only code while the gateway has no address; lan+hub with one; the 2.3 shape without the capability', async () => {
    const gateway = (await local<WorkerGateway>('GET', '/v1/worker-gateway')).json;
    expect(gateway).toMatchObject({ acceptWorkers: true, running: false, url: null });
    const reply = await ask({ op: 'workers.pairingCode', autohubDeviceId: AGENT, hostname: 'smallpi', os: 'linux' });
    expect(reply.ok, JSON.stringify(reply)).toBe(true);
    const parsed = parseHubWorkerPairingCode(reply.ok ? reply.result : null, { tunnel: true });
    expect(parsed).toMatchObject({
      serverUrl: viaHubUrl(gateway.fingerprint ?? ''),
      fingerprint: gateway.fingerprint,
      routes: ['hub'],
    });
    // A 2.3 hub's parser could never read it (the field is 2.4's).
    expect(parseHubWorkerPairingCode(reply.ok ? reply.result : null)).toBeNull();
    if (parsed === null) throw new Error('no code');
    minted = parsed;

    // The same answer-maker with an address, and without the capability (the gateway's own road is stubbed here).
    const fingerprint = gateway.fingerprint ?? '';
    const make = (tunnel: boolean) =>
      new HubWorkers({
        db: services().db.$extendTables<MachinesTables>(),
        machines: machines(),
        now: () => new Date(),
        ownerId: LOCAL_USER_ID,
        accepting: () => true,
        setAccepting: () => Promise.resolve(),
        gateway: () => ({ url: 'https://10.20.12.6:47802', fingerprint }),
        ...(tunnel ? { tunnel: () => ({ fingerprint }) } : {}),
        log: { info: () => undefined },
      });
    const both = await make(true).pairingCode({ autohubDeviceId: 'agent-lan', hostname: 'studio' });
    expect(both).toMatchObject({ serverUrl: 'https://10.20.12.6:47802', routes: ['lan', 'hub'] });
    const old = await make(false).pairingCode({ autohubDeviceId: 'agent-old', hostname: 'old' });
    expect(Object.keys(old).sort()).toEqual(['code', 'expiresAt', 'fingerprint', 'serverUrl']);
    expect(parseHubWorkerPairingCode(old)).not.toBeNull();
  });

  it('§2 pairs and connects through the tunnel: on the board as `hub`, and a Direct lease runs on its own socket', async () => {
    pin = normalizePin(minted.fingerprint) ?? 'no-pin';
    const fresh = await newIdentity(minted.serverUrl);
    const paired = await dial({
      url: connectUrl(socketDoor.url),
      identity: fresh,
      report: workerReport(),
      pairingCode: minted.code,
      pin,
    });
    paired.socket.close();
    machineId = paired.machineId;
    expect(machineId).toBe(hubMachineId(AGENT));
    identity = { stored: { ...fresh.stored, machineId, pin }, sign: (payload) => fresh.sign(payload) };
    live = await connectWorker();
    await until(() => machines().isConnected(machineId), 'the worker to connect through the hub');
    expect(machines().routeOf(machineId)?.route).toBe('hub');

    const entry = (await local<MachinesData>('GET', '/v1/machines')).json.machines.find((m) => m.id === machineId);
    expect(entry).toMatchObject({
      online: true,
      pairedVia: 'hub',
      autohubDeviceId: AGENT,
      connection: { route: 'hub' },
    });
    await until(
      async () => (await local<FleetData>('GET', '/v1/fleet')).json.machines.some((m) => m.id === machineId),
      'the worker on the fleet board',
    );
    const status = await ask({ op: 'workers.status', autohubDeviceIds: [AGENT] });
    expect(status.ok ? status.result : null).toMatchObject({ devices: [{ state: 'connected', machineId }] });

    const actor = { userId: LOCAL_USER_ID, serverAdmin: false };
    await machines().setCeiling(machineId, actor, 'direct');
    const lease = await machines().startLease(actor, {
      machineId,
      level: 'direct',
      purpose: 'verify the worker tunnel',
      root,
      mode: 'acceptEdits',
      onPermission: () => Promise.resolve('allow_once'),
    });
    const wrote = await lease.call({
      id: 'wt1',
      tool: 'fs.write',
      input: { path: 'through-the-hub.txt', content: MARKER },
    });
    expect(wrote).toMatchObject({ ok: true });
    expect(await readFile(join(root, 'through-the-hub.txt'), 'utf8')).toBe(MARKER);
  });

  it('§3 a transfer rides a transfer tunnel intact; control and the swarm peer are refused through the door', async () => {
    const sync = machineSyncOf(services());
    if (sync === undefined) throw new Error('no sync');
    const bundle = randomBytes(3 * 1024 * 1024);
    const folder = join(dir, 'transfers');
    await mkdir(folder, { recursive: true });
    await writeFile(join(folder, 'tree.bundle'), bundle);
    const transfer = sync.openDeviceTransfer(machineId, 'clone', folder, 'tree.bundle', bundle.byteLength);
    try {
      const fetchPinned = pinnedFetch(pin);
      const got = await fetchPinned(`${transferDoor.url}${transfer.path}`, {
        headers: { authorization: `Bearer ${transfer.token}` },
      });
      expect(got.status).toBe(200);
      expect(Buffer.from(await got.arrayBuffer()).equals(bundle)).toBe(true);
      const control = await fetchPinned(`${transferDoor.url}/v1/machines/pairing-codes`, {
        method: 'POST',
        body: '{}',
      });
      expect(control.status).toBe(403);
      expect(((await control.json()) as { error?: string }).error).toBe('local-only');
    } finally {
      await transfer.close();
    }
    // The LAN swarm's peer socket is served on the gateway's listener only, never through the door.
    const socket = await pinnedSocket(new URL(transferDoor.url), pin);
    const answer = await new Promise<string>((resolve) => {
      let text = '';
      socket.on('data', (chunk: Buffer) => {
        text += chunk.toString('latin1');
        if (text.includes('\r\n')) resolve(text.split('\r\n')[0] ?? '');
      });
      socket.on('close', () => {
        resolve(text.split('\r\n')[0] ?? '');
      });
      socket.write(
        `GET ${TEST_PEER_PATH} HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n` +
          'Sec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n',
      );
    });
    socket.destroy();
    expect(answer).toBe('HTTP/1.1 403 Forbidden');
    expect(peerHits).toBe(0);
  });

  it('§4 the hub never saw a plaintext byte of the session', async () => {
    const seen = (bytes: Buffer, needle: string): boolean => bytes.includes(Buffer.from(needle));
    const carried = Buffer.concat(tunnels.captured);
    expect(carried.byteLength).toBeGreaterThan(3 * 1024 * 1024);
    for (const needle of [MARKER, 'auth.connect', machineId, 'through-the-hub.txt'])
      expect(seen(carried, needle), needle).toBe(false);
    // Every tunnel so far started with a TLS handshake record (0x16 0x03 …), never an HTTP line.
    expect(tunnels.firstUp.size).toBeGreaterThanOrEqual(3);
    for (const [tunnelId, first] of tunnels.firstUp)
      expect(first.subarray(0, 2).equals(Buffer.from([0x16, 0x03])), tunnelId).toBe(true);
    // Positive control: plaintext sent through a tunnel IS in the capture, found by the same check.
    const plain = await tunnels.open(AGENT, 'transfer');
    const before = tunnels.captured.length;
    plain.write(`GET /${MARKER} HTTP/1.1\r\nHost: x\r\n\r\n`);
    await until(() => tunnels.captured.length > before, 'the plaintext to cross the hub');
    plain.destroy();
    expect(seen(Buffer.concat(tunnels.captured), MARKER)).toBe(true);
  });

  it('§5 Accept workers off closes the live tunnel and refuses the next; on again, the worker reconnects', async () => {
    const off = await local<WorkerGateway>('PATCH', '/v1/worker-gateway', { acceptWorkers: false });
    expect(off.status).toBe(200);
    await until(() => live?.closed() === true, 'the tunneled worker to be dropped');
    await until(
      () => tunnels.closes.some((close) => close.by === 'app' && close.reason === 'not-accepting'),
      'the app to close the tunnel not-accepting',
    );
    await expect(tunnels.open(AGENT, 'socket')).rejects.toMatchObject({ reason: 'not-accepting' });
    await expect(connectWorker()).rejects.toBeDefined();

    const on = await local<WorkerGateway>('PATCH', '/v1/worker-gateway', { acceptWorkers: true });
    expect(on.status).toBe(200);
    live = await connectWorker();
    await until(() => machines().isConnected(machineId), 'the worker to reconnect through the hub');
    // Its road did not change: the history holds one `machine.connected`, not one per reconnect.
    const recorded = await services()
      .db.$extendTables<MachinesTables>()
      .selectFrom('machine_events')
      .select('id')
      .where('machine_id', '=', machineId)
      .where('action', '=', 'machine.connected')
      .execute();
    expect(recorded).toHaveLength(1);
  });

  it('§6 a new stream closes the app’s tunnels; a 2.3 hub gets today’s pairing answer and no tunnel', async () => {
    const appTunnels = hubTunnelsOf(services());
    if (appTunnels === undefined) throw new Error('no tunnels');
    // The worker of §5 still holds its tunnel; the relink must close it at the app's end without the hub saying so.
    expect(appTunnels.open).toBeGreaterThan(0);
    await linkedWith(
      '2.3',
      CAPS_24.filter((cap) => cap !== 'hubWorkerTunnel'),
    );
    const reply = await ask({
      op: 'workers.pairingCode',
      autohubDeviceId: 'agent-23',
      hostname: 'old-hub',
      os: 'linux',
    });
    expect(reply).toEqual({
      type: 'reply',
      requestId: reply.requestId,
      ok: false,
      error: { code: 'gateway-down', message: 'The worker gateway has no address to give (no network here).' },
    });
    expect(appTunnels.open).toBe(0);
    await until(() => live?.closed() === true, 'the tunneled worker to be dropped by the relink');
    const before = tunnels.items.length;
    await expect(tunnels.open(AGENT, 'socket', 1_500)).rejects.toBeInstanceOf(TunnelClosed);
    expect(tunnels.items.length).toBe(before);
    // Back at 2.4, the tunnel is a road again.
    await linkedWith('2.4', CAPS_24);
    const again = await tunnels.open(AGENT, 'transfer');
    again.destroy();
  });
});
