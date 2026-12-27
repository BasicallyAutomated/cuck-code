/**
 * L.18's proof: the worker gateway on a real local-mode server (SQLite), with the real `cuck worker` code (device
 * key, handshake, the pin, the Node host) dialling it over this machine's real private IPv4.
 *
 *  - The gateway serves TLS on the LAN card the LAN page would take (a fake Docker bridge and WSL switch come first
 *    and are never taken), with the certificate whose fingerprint the settings answer names.
 *  - A worker pairs and connects THROUGH IT with only its device key and the pin: no LAN cookie, no launch token; the
 *    app leases it (Direct, after the ceiling is raised) and a tool call runs on it.
 *  - Control routes over the gateway are refused, with the launch token or without (pairing codes, the gateway's own
 *    switch, the LAN page's control); the engine itself is not on the network; without the token it answers 401.
 *  - The LAN page with no password: a pairing code made from it works for a worker, and the answer carries the
 *    `no-password` warning (body and header); with a password, the page's cookie gate holds.
 *  - A worker pinned to certificate A refuses a server presenting certificate B before answering its challenge (and
 *    its transfers' fetch refuses before writing the request); negative control: pinned to B, it answers B.
 *  - Accept workers off: the live worker is dropped, a dial on loopback is refused `not_accepting` and the gateway
 *    stops listening; on again, the worker is back.
 *
 * Mutants (./verify-worker-gateway-mutants.sh): the LAN cookie demanded of workers, the pin unchecked, Accept workers
 * ignored at connect. Each is caught here.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer as createHttpsServer, type Server as HttpsServer } from 'node:https';
import { networkInterfaces, tmpdir, type NetworkInterfaceInfo } from 'node:os';
import { join } from 'node:path';
import { connect as tlsConnect } from 'node:tls';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WebSocketServer } from 'ws';
import type { MachineEntry, MachinePairingCode, WorkerGateway } from '../../../src/api/contract/index.ts';
import { ENGINE_PAGE_TOKEN } from '../../../src/api/worker/local-engine.ts';
import { hostFactory } from '../../../packages/cli/src/worker/command.ts';
import { connectUrl, dial } from '../../../packages/cli/src/worker/connection.ts';
import { newIdentity, type Identity } from '../../../packages/cli/src/worker/identity.ts';
import { normalizePin, pinnedFetch, PinMismatch } from '../../../packages/cli/src/worker/pin.ts';
import { memoryJournal, WorkerSide } from '../../../packages/tool-host/src/wire/worker.ts';
import { listInterfaces } from '../../core/lan/network.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_USER_ID } from '../auth/local.ts';
import { LOCAL_MODULES } from '../index.ts';
import { createLanModule } from '../lan/module.ts';
import { makeGatewayCertificate } from './certificate.ts';
import { until, workerReport } from './fixture.ts';
import { machinesOf } from './module.ts';

const TOKEN = 'e'.repeat(64);

/** This machine's real private IPv4 (the gateway must bind something a non-loopback peer reaches). */
const real = listInterfaces().find((i) => i.private && !i.virtual) ?? listInterfaces().find((i) => i.private) ?? null;
const realInfo = (): NetworkInterfaceInfo | null => {
  for (const list of Object.values(networkInterfaces())) {
    for (const a of list ?? []) if (a.family === 'IPv4' && a.address === real?.address) return a;
  }
  return null;
};
const iface = (address: string, netmask: string, mac: string): NetworkInterfaceInfo => ({
  address,
  netmask,
  mac,
  family: 'IPv4',
  internal: false,
  cidr: null,
});

/** The certificate a TLS server at `url` presents, as `AB:CD:…`. */
function presented(url: string): Promise<string> {
  const { hostname, port } = new URL(url);
  return new Promise((resolve, reject) => {
    const socket = tlsConnect({ host: hostname, port: Number(port), rejectUnauthorized: false }, () => {
      const fingerprint = socket.getPeerCertificate().fingerprint256;
      socket.destroy();
      resolve(fingerprint);
    });
    socket.once('error', reject);
  });
}

describe.skipIf(real === null)('the worker gateway (L.18)', () => {
  let t: TestServer;
  let engine: string;
  let enginePort: number;
  let root: string;
  let fake: Record<string, NetworkInterfaceInfo[]> = {};
  const sides: WorkerSide[] = [];
  const closers: (() => Promise<void>)[] = [];

  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- a JSON reply's type is the caller's to assert
  const call = async <T>(
    base: string,
    method: string,
    url: string,
    token: string,
    body?: unknown,
    via: typeof fetch = fetch,
  ) => {
    const response = await via(`${base}${url}`, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    return {
      status: response.status,
      warning: response.headers.get('x-cuck-warning'),
      body: (text === '' ? null : JSON.parse(text)) as T,
    };
  };
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- a JSON reply's type is the caller's to assert
  const desktop = <T>(method: string, url: string, body?: unknown) => call<T>(engine, method, url, TOKEN, body);
  const gateway = async () => {
    const answer = await desktop<WorkerGateway>('GET', '/v1/worker-gateway');
    expect(answer.status).toBe(200);
    return answer.body;
  };
  const pinOf = (g: WorkerGateway): string => normalizePin(g.fingerprint ?? '') ?? 'no-fingerprint';

  /** Pairs a worker through `hubUrl` with `code` and connects it as a live worker serving `root`. */
  async function liveWorker(hubUrl: string, code: string, pin: string) {
    const identity = await newIdentity(hubUrl);
    const paired = await dial({ url: connectUrl(hubUrl), identity, report: workerReport(), pairingCode: code, pin });
    paired.socket.close();
    const live: Identity = {
      stored: { ...identity.stored, machineId: paired.machineId, pin },
      sign: (payload) => identity.sign(payload),
    };
    const side = await WorkerSide.start({
      journal: memoryJournal(),
      createHost: hostFactory([root], false, process.env, null),
    });
    sides.push(side);
    const connect = async (url = hubUrl) => {
      const { socket } = await dial({ url: connectUrl(url), identity: live, report: workerReport(), pin });
      let closed = false;
      socket.onClose(() => {
        closed = true;
      });
      side.attach(socket);
      return { closed: () => closed };
    };
    const first = await connect();
    return { machineId: paired.machineId, identity: live, first, connect };
  }

  beforeAll(async () => {
    const info = realInfo();
    if (info === null) throw new Error('no private IPv4 on this machine');
    fake = {
      docker0: [iface('172.31.251.1', '255.255.0.0', '02:42:ac:1f:fb:01')],
      'vEthernet (WSL)': [iface('172.30.251.1', '255.255.240.0', '00:15:5d:aa:bb:cd')],
      'eth-lab': [{ ...info, mac: 'a4:bb:6d:00:00:02' }],
    };
    root = mkdtempSync(join(tmpdir(), 'worker-gateway-root-'));
    const modules = [
      ...LOCAL_MODULES.filter((m) => m.id !== 'lan'),
      createLanModule({ interfaces: () => fake, checkEveryMs: 50 }),
    ];
    t = await testServer(
      { LOCAL_TOKEN: TOKEN, LAN_PORT: '0', LAN_PREVIEW_PORT: '0', WORKER_GATEWAY_PORT: '0' },
      modules,
    );
    await t.built.app.listen({ host: '127.0.0.1', port: 0 });
    const address = t.built.app.server.address();
    if (typeof address !== 'object' || address === null) throw new Error('the engine did not listen');
    enginePort = address.port;
    engine = `http://127.0.0.1:${String(enginePort)}`;
  });
  afterAll(async () => {
    for (const side of sides) await side.close().catch(() => undefined);
    for (const close of closers) await close().catch(() => undefined);
    await t.close();
    rmSync(root, { recursive: true, force: true });
  });

  it('serves TLS on the LAN card (never a bridge) with the certificate its settings name', async () => {
    const g = await gateway();
    expect(g).toMatchObject({ acceptWorkers: true, running: true, problem: null, warnings: [] });
    expect(g.url).toBe(`https://${real?.address ?? ''}:${new URL(g.url ?? 'https://x:1').port}`);
    expect(g.fingerprint).toMatch(/^([0-9A-F]{2}:){31}[0-9A-F]{2}$/);
    expect(await presented(g.url ?? '')).toBe(g.fingerprint);
  });

  it('a worker pairs and connects through it with only its device key and the pin, and gets a lease', async () => {
    const g = await gateway();
    const made = await desktop<MachinePairingCode>('POST', '/v1/machines/pairing-codes', {});
    expect(made.status).toBe(200);
    // No cookie, no launch token: the dial carries neither (connection.ts sends only the challenge's answer).
    const worker = await liveWorker(g.url ?? '', made.body.code, pinOf(g));
    const machines = machinesOf(t.built.services);
    if (machines === undefined) throw new Error('no machines module');
    await until(() => machines.isConnected(worker.machineId), 'the worker to connect over the gateway');
    const raised = await desktop<MachineEntry>('PATCH', `/v1/machines/${worker.machineId}`, { ceiling: 'direct' });
    expect(raised.status).toBe(200);
    const lease = await machines.startLease(
      { userId: LOCAL_USER_ID, serverAdmin: false },
      {
        machineId: worker.machineId,
        level: 'direct',
        purpose: 'verify the worker gateway',
        root,
        mode: 'acceptEdits',
        onPermission: () => Promise.resolve('allow_once'),
      },
    );
    const wrote = await lease.call({
      id: 'gw1',
      tool: 'fs.write',
      input: { path: 'through-the-gateway.txt', content: 'over TLS' },
    });
    expect(wrote).toMatchObject({ ok: true });
    expect(readFileSync(join(root, 'through-the-gateway.txt'), 'utf8')).toBe('over TLS');
  });

  it('refuses every control call over the gateway; the engine is not on the network', async () => {
    const g = await gateway();
    const viaGateway = pinnedFetch(pinOf(g));
    for (const [method, path] of [
      ['POST', '/v1/machines/pairing-codes'],
      ['GET', '/v1/machines'],
      ['PATCH', '/v1/worker-gateway'],
      ['GET', '/v1/worker-gateway'],
      ['PUT', '/v1/lan'],
      ['GET', '/v1/settings'],
    ] as const) {
      for (const authorization of [`Bearer ${TOKEN}`, null]) {
        const answer = await viaGateway(`${g.url ?? ''}${path}`, {
          method,
          headers: {
            ...(authorization === null ? {} : { authorization }),
            ...(method === 'GET' ? {} : { 'content-type': 'application/json' }),
          },
          ...(method === 'GET' ? {} : { body: '{"acceptWorkers":false,"enabled":true}' }),
        });
        expect([path, answer.status]).toEqual([path, 403]);
        expect(((await answer.json()) as { error: string }).error).toBe('local-only');
      }
    }
    // The switch the refused PATCH named is untouched.
    expect((await gateway()).acceptWorkers).toBe(true);
    // The engine listens on loopback only: its port on the LAN address answers nothing.
    await expect(fetch(`http://${real?.address ?? ''}:${String(enginePort)}/v1/machines`)).rejects.toThrow();
    // And on loopback, nothing without the launch token.
    expect((await call(engine, 'POST', '/v1/machines/pairing-codes', 'x'.repeat(64), {})).status).toBe(401);
  });

  it('the LAN page with no password: its pairing works and its answer carries the warning', async () => {
    const on = await desktop<{ url: string; warnings: string[] }>('PUT', '/v1/lan', {
      enabled: true,
      skipPassword: true,
    });
    expect(on.status).toBe(200);
    const page = on.body.url;
    // The page is HTTPS with the app's own certificate, the one the worker gateway pins (cc311): a phone that
    // trusts it, here through that pin.
    const lan = pinnedFetch(pinOf(await gateway()));
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- a JSON reply's type is the caller's to assert
    const phone = <T>(method: string, url: string, body?: unknown, base = page) =>
      call<T>(base, method, url, ENGINE_PAGE_TOKEN, body, lan);
    const made = await phone<MachinePairingCode>('POST', '/v1/machines/pairing-codes', {});
    expect(made.status).toBe(200);
    expect(made.body.warnings).toEqual(['no-password']);
    expect(made.warning).toBe('no-password');
    // Every control answer carries it, the list and the gateway's own included.
    expect((await phone('GET', '/v1/machines')).warning).toBe('no-password');
    const g = await phone<WorkerGateway>('GET', '/v1/worker-gateway');
    expect(g.body.warnings).toEqual(['no-password']);
    // The code made from the phone pairs a worker through the gateway.
    const worker = await liveWorker(g.body.url ?? '', made.body.code, pinOf(g.body));
    expect(worker.machineId).toMatch(/^m_/);

    // With a password the page's own cookie gate holds, and the warning is gone.
    const locked = await desktop<{ url: string }>('PUT', '/v1/lan', { password: 'a long enough password' });
    expect(locked.status).toBe(200);
    // (A new password restarts the page, on a new port here: LAN_PORT=0.)
    expect((await phone('POST', '/v1/machines/pairing-codes', {}, locked.body.url)).status).toBe(401);
    const quiet = await desktop<MachinePairingCode>('POST', '/v1/machines/pairing-codes', {});
    expect(quiet.body.warnings).toBeUndefined();
    expect(quiet.warning).toBeNull();
    expect((await desktop('PUT', '/v1/lan', { enabled: false })).status).toBe(200);
  });

  it('a worker pinned to certificate A refuses a server presenting certificate B', async () => {
    const pinA = pinOf(await gateway());
    const b = makeGatewayCertificate('impostor', new Date());
    const answered: string[] = [];
    let requests = 0;
    const server: HttpsServer = createHttpsServer({ cert: b.certificate, key: b.privateKey }, (_req, res) => {
      requests += 1;
      res.writeHead(200).end('{}');
    });
    const wss = new WebSocketServer({ server });
    wss.on('connection', (ws) => {
      ws.send(JSON.stringify({ type: 'auth.challenge', nonce: 'A'.repeat(43) }));
      ws.on('message', (data: Buffer) => {
        answered.push(data.toString('utf8'));
        ws.send(JSON.stringify({ type: 'auth.refused', reason: 'bad_signature' }));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    closers.push(
      () =>
        new Promise<void>((resolve) => {
          wss.close();
          server.closeAllConnections();
          server.close(() => {
            resolve();
          });
        }),
    );
    const address = server.address();
    const url = `https://127.0.0.1:${String(typeof address === 'object' && address !== null ? address.port : 0)}`;
    const identity = await newIdentity(url);
    const posing: Identity = {
      stored: { ...identity.stored, machineId: 'm_00000000000000000000' },
      sign: (p) => identity.sign(p),
    };
    await expect(
      dial({ url: connectUrl(url), identity: posing, report: workerReport(), pin: pinA }),
    ).rejects.toMatchObject({ reason: 'pin_mismatch' });
    await expect(pinnedFetch(pinA)(`${url}/v1/machines/transfers/x`)).rejects.toBeInstanceOf(PinMismatch);
    expect(answered).toEqual([]);
    expect(requests).toBe(0);
    // Negative control: pinned to B, the same worker answers B's challenge (so the check above could see one).
    const pinB = normalizePin(b.fingerprint) ?? '';
    await expect(
      dial({ url: connectUrl(url), identity: posing, report: workerReport(), pin: pinB }),
    ).rejects.toMatchObject({ reason: 'bad_signature' });
    expect(answered).toHaveLength(1);
    expect((await pinnedFetch(pinB)(`${url}/v1/machines/transfers/x`)).status).toBe(200);
  });

  it('Accept workers off refuses every worker at connect; on again, it is back', async () => {
    const g = await gateway();
    const made = await desktop<MachinePairingCode>('POST', '/v1/machines/pairing-codes', {});
    const worker = await liveWorker(g.url ?? '', made.body.code, pinOf(g));
    const machines = machinesOf(t.built.services);
    if (machines === undefined) throw new Error('no machines module');
    await until(() => machines.isConnected(worker.machineId), 'the worker to connect');

    const off = await desktop<WorkerGateway>('PATCH', '/v1/worker-gateway', { acceptWorkers: false });
    expect(off.status).toBe(200);
    expect(off.body).toMatchObject({ acceptWorkers: false, running: false, url: null });
    await until(() => worker.first.closed(), 'the live worker to be dropped');
    // A paired worker on loopback, and a new pairing, are refused at connect.
    await expect(
      dial({ url: connectUrl(engine), identity: worker.identity, report: workerReport() }),
    ).rejects.toMatchObject({ reason: 'not_accepting' });
    const fresh = await desktop<MachinePairingCode>('POST', '/v1/machines/pairing-codes', {});
    await expect(
      dial({
        url: connectUrl(engine),
        identity: await newIdentity(engine),
        report: workerReport(),
        pairingCode: fresh.body.code,
      }),
    ).rejects.toMatchObject({ reason: 'not_accepting' });
    // And the gateway no longer listens.
    await expect(
      dial({ url: connectUrl(g.url ?? ''), identity: worker.identity, report: workerReport(), pin: pinOf(g) }),
    ).rejects.toMatchObject({ reason: 'unreachable' });

    const back = await desktop<WorkerGateway>('PATCH', '/v1/worker-gateway', { acceptWorkers: true });
    expect(back.body).toMatchObject({ acceptWorkers: true, running: true, fingerprint: g.fingerprint });
    // The same certificate (pinned), on the address it serves on now.
    await worker.connect(back.body.url ?? '');
    await until(() => machines.isConnected(worker.machineId), 'the worker to connect again');
  });
});
