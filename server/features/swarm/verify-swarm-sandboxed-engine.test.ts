/**
 * L.23's proof for a peer's engine at Sandbox: two real local apps (each its own SQLite file, folders,
 * certificate and launch token) in this process, each on its own loopback address as its chosen interface, plus a third
 * that never pairs. B lends its Claude Code (a scripted stand-in binary, signed in with B's own account) and keeps A at
 * its DEFAULT ceiling, Sandbox, with its local sandbox on (bubblewrap; this proof needs a Linux machine that can make
 * the namespace, and fails rather than skips without one).
 *
 *  - At Sandbox, A's session moves to B's engine (the engine's binary probed INSIDE the sandbox) and a turn runs there
 *    and streams back into A's reply and transcript; B's database holds no turn of it. The engine's config folder is
 *    its own (B's account folder is never written); the credentials are read through it.
 *  - B's permission prompt reaches A through the bridge on B's loopback, from inside the sandbox, and is answered on A.
 *  - Negative controls, from inside: the engine writes its project folder and nothing else of B's (another project,
 *    B's app folder, the sign-ins, the home: none of it reaches B's disk); it cannot reach B's other loopback ports (B's
 *    own API, a service listening there); it reaches its provider (a stand-in) and is refused a host that is not one.
 *    MUTANT (./verify-swarm-sandboxed-engine-mutants.sh): the lease admitted at Sandbox but started unconfined.
 *  - At Direct it behaves as before: the engine runs as B's user, unconfined (it writes outside, reaches the service).
 *  - An unpaired third instance sees B on the network and can lease nothing of it.
 */
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir, type NetworkInterfaceInfo } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  AiAccount,
  CodeSession,
  CodeSessionRunsOn,
  StreamEvent,
  SwarmPairingCode,
  SwarmStatus,
} from '../../../src/api/contract/index.ts';
import type { RawInterfaces } from '../../core/lan/network.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_ORG_ID } from '../auth/local.ts';
import { enginesRoot } from '../engines/accounts.ts';
import { ensureAccountFolders } from '../engines/sign-in.ts';
import { standInBinary, standInSignIn } from '../engines/testing/stand-ins.ts';
import { LOCAL_MODULES } from '../index.ts';
import { createLanModule } from '../lan/module.ts';
import { until } from '../machines/fixture.ts';
import { sessionsDb } from '../sessions/store.ts';
import { SwarmCallError } from './coordination-wire.ts';
import { noSandboxReason } from './engines-sandbox.ts';
import { createSwarmModule, swarmCoordinationOf } from './module.ts';

const PORT = 40_000 + Math.floor(Math.random() * 20_000);
const TESTING = fileURLToPath(new URL('../engines/testing/', import.meta.url));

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
  readonly port: number;
  readonly token: string;
  readonly root: string;
  readonly projects: string;
}

const apps: App[] = [];
const scratch: string[] = [];
let engineAccountId = '';
let providerPort = 0;

async function startApp(name: string, address: string, mac: string, claude: string): Promise<App> {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), `cc-swarm-sbx-${name}-`)));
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
      // The stand-in engine's own script, and the stand-in provider it may reach.
      engineSandbox: { readable: [TESTING], egress: [{ host: '127.0.0.1', port: providerPort }] },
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
      LOCAL_SANDBOX: 'on',
    },
    modules,
  );
  await t.built.app.listen({ host: '127.0.0.1', port: 0 });
  const bound = t.built.app.server.address();
  if (typeof bound !== 'object' || bound === null) throw new Error('the engine did not listen');
  const app: App = { name, t, base: `http://127.0.0.1:${String(bound.port)}`, port: bound.port, token, root, projects };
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
const sees = (app: App, other: App): boolean =>
  swarmCoordinationOf(app.t.built.services)
    ?.connected()
    .some((c) => c.name === other.name) ?? false;

interface Reply {
  readonly events: StreamEvent[];
  readonly done: Promise<void>;
}

/** One reply on A, read as its stream arrives (the SSE of `sendCodeMessage`). */
function send(app: App, sessionId: string, content: string): Reply {
  const runKey = `run-${randomBytes(6).toString('hex')}`;
  const events: StreamEvent[] = [];
  const done = (async () => {
    const response = await fetch(`${app.base}/v1/code/sessions/${sessionId}/messages`, {
      method: 'POST',
      headers: { authorization: `Bearer ${app.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ clientMessageId: `${runKey}-q`, assistantClientMessageId: runKey, content }),
    });
    if (response.status !== 200 || response.body === null) throw new Error(`send: ${String(response.status)}`);
    const decoder = new TextDecoder();
    let buffer = '';
    for await (const chunk of response.body) {
      buffer += decoder.decode(chunk, { stream: true });
      let newline = buffer.indexOf('\n');
      while (newline >= 0) {
        const line = buffer.slice(0, newline);
        buffer = buffer.slice(newline + 1);
        if (line.startsWith('data: ')) events.push(JSON.parse(line.slice(6)) as StreamEvent);
        newline = buffer.indexOf('\n');
      }
    }
  })();
  return { events, done };
}

const streamedText = (reply: Reply): string =>
  reply.events.flatMap((event) => (event.type === 'message.delta' ? [event.delta] : [])).join('');

const pendingCard = (reply: Reply): string | null => {
  for (const event of reply.events)
    if (event.type === 'message.part' && event.part.type === 'permission_request' && event.part.status === 'pending')
      return event.part.id;
  return null;
};

/** The stand-in's `probe: {…}` answer to a PROBE turn. */
async function probeTurn(app: App, sessionId: string, plan: object): Promise<Record<string, string>> {
  const reply = send(app, sessionId, `PROBE ${JSON.stringify(plan)}`);
  await reply.done;
  const text = streamedText(reply);
  const at = text.indexOf('probe: ');
  if (at === -1) throw new Error(`no probe answer: ${text} ${JSON.stringify(reply.events.at(-1))}`);
  return JSON.parse(text.slice(at + 'probe: '.length)) as Record<string, string>;
}

const listen = async (server: Server): Promise<number> => {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (typeof address !== 'object' || address === null) throw new Error('no port');
  return address.port;
};

describe('a peer’s engine at Sandbox runs in that machine’s sandbox (L.23)', () => {
  let a: App;
  let b: App;
  let c: App;
  let peerOfA = '';
  let instanceOfB = '';
  let sessionId = '';
  let folder = '';
  let accountConfig = '';
  let servicePort = 0;
  const provider = createServer((_request, response) => response.end('provider answered'));
  const service = createServer((_request, response) => response.end('a service of B'));

  beforeAll(async () => {
    providerPort = await listen(provider);
    servicePort = await listen(service);
    const bin = realpathSync(mkdtempSync(path.join(tmpdir(), 'cc-swarm-sbx-bin-')));
    scratch.push(bin);
    const claude = await standInBinary(bin, 'claude');
    a = await startApp('Alpha', '127.0.0.41', 'a4:bb:6d:00:00:41', claude);
    b = await startApp('Bravo', '127.0.0.42', 'a4:bb:6d:00:00:42', claude);
    c = await startApp('Charlie', '127.0.0.43', 'a4:bb:6d:00:00:43', claude);
    const account = await ok<AiAccount>(b, 'POST', '/v1/ai-accounts', {
      label: 'bravo-claude',
      kind: 'claude-subscription',
      vendor: 'anthropic',
      scope: 'person',
    });
    engineAccountId = account.id;
    const folders = await ensureAccountFolders(enginesRoot(b.t.built.services), LOCAL_ORG_ID, account.id);
    accountConfig = folders.config;
    await standInSignIn(
      folders.config,
      'bravo-claude',
      ['sk', 'ant', 'oat01', randomBytes(16).toString('hex')].join('-'),
    );
    await until(
      async () => (await ok<SwarmStatus>(a, 'GET', '/v1/swarm')).instances.some((i) => i.name === 'Bravo'),
      'A to see B',
      15_000,
    );
    instanceOfB =
      (await ok<SwarmStatus>(a, 'GET', '/v1/swarm')).instances.find((i) => i.name === 'Bravo')?.instanceId ?? '';
    const code = (await ok<SwarmPairingCode>(b, 'POST', '/v1/swarm/pairing-codes')).code;
    await ok(a, 'POST', '/v1/swarm/links', { instanceId: instanceOfB, code });
    await until(() => sees(a, b) && sees(b, a), 'the coordination channel between A and B', 15_000);
    const status = await ok<SwarmStatus>(b, 'GET', '/v1/swarm');
    peerOfA = status.peers[0]?.peerId ?? '';
    expect(status.peers[0]?.ceiling).toBe('sandbox');
    const project = await ok<{ id: string }>(a, 'POST', '/v1/code/projects', {
      name: 'Sandboxed',
      source: { kind: 'empty' },
    });
    sessionId = (
      await ok<CodeSession>(a, 'POST', `/v1/code/projects/${project.id}/sessions`, {
        toolHost: 'server',
        permissionMode: 'ask',
      })
    ).id;
    folder = path.join(b.projects, 'sandboxed');
    mkdirSync(folder, { recursive: true });
    mkdirSync(path.join(b.projects, 'other'), { recursive: true });
  }, 90_000);

  afterAll(async () => {
    for (const app of apps.reverse()) await app.t.close().catch(() => undefined);
    provider.close();
    service.close();
    for (const dir of scratch) rmSync(dir, { recursive: true, force: true });
  });

  it('at B’s default Sandbox the session moves to B’s engine and a turn runs there, streaming back', async () => {
    const view = await ok<CodeSessionRunsOn>(a, 'PATCH', `/v1/code/sessions/${sessionId}/runs-on`, {
      peer: { instance: 'Bravo', engine: 'claude-code', folder },
    });
    expect(view.peer).toMatchObject({ name: 'Bravo', engine: 'claude-code', folder, state: 'ready' });
    const reply = send(a, sessionId, 'hello from Alpha');
    await reply.done;
    expect(streamedText(reply)).toContain('echo: hello from Alpha (as bravo-claude)');
    expect(reply.events.at(-1)?.type).toBe('message.completed');
    expect(await sessionsDb(b.t.built.services.db).selectFrom('agent_turns').select('id').execute()).toEqual([]);
    // The engine's config folder is its own, beside the sign-ins; B's account folder is read, never written.
    const state = path.join(enginesRoot(b.t.built.services), '..', 'swarm-engine-state', peerOfA, 'claude-code');
    const seen = JSON.parse(readFileSync(path.join(state, engineAccountId, 'config', 'seen.json'), 'utf8')) as {
      readonly configDir: string;
      readonly signedInAs: string;
      readonly variables: readonly string[];
    };
    expect(seen.signedInAs).toBe('bravo-claude');
    expect(seen.configDir).toBe(path.join(state, engineAccountId, 'config'));
    expect(seen.variables).toContain('HTTPS_PROXY');
    expect(existsSync(path.join(accountConfig, 'seen.json'))).toBe(false);
  }, 60_000);

  it('B’s permission prompt crosses the bridge from inside the sandbox and is answered on A', async () => {
    const reply = send(a, sessionId, 'PERMISSION please');
    await until(() => pendingCard(reply) !== null, 'B’s prompt to show on A', 20_000);
    const card = pendingCard(reply) ?? '';
    expect(
      (await api(a, 'POST', `/v1/code/sessions/${sessionId}/permissions/${card}`, { decision: 'allow_once' })).status,
    ).toBe(200);
    await reply.done;
    expect(streamedText(reply)).toContain('done: removed build');
  }, 60_000);

  it('from inside: only its project folder written, no other loopback port, only its provider', async () => {
    const inside = path.join(folder, 'made-inside.txt');
    const outside = [
      path.join(b.projects, 'other', 'escape.txt'),
      path.join(b.root, 'escape.txt'),
      path.join(accountConfig, 'escape.txt'),
      path.join(enginesRoot(b.t.built.services), '..', 'swarm-engine-state', 'escape.txt'),
      path.join(tmpdir(), `cc252-escape-${randomBytes(4).toString('hex')}.txt`),
    ];
    const results = await probeTurn(a, sessionId, {
      write: [inside, ...outside],
      connect: [b.port, servicePort],
      egress: [
        { host: '127.0.0.1', port: providerPort },
        { host: '127.0.0.1', port: servicePort },
      ],
    });
    expect(results[`write:${inside}`]).toBe('ok');
    expect(existsSync(inside)).toBe(true);
    for (const file of outside) expect(existsSync(file), `${file} reached B’s disk`).toBe(false);
    expect(results[`connect:${String(b.port)}`]).not.toBe('ok');
    expect(results[`connect:${String(servicePort)}`]).not.toBe('ok');
    expect(results[`egress:127.0.0.1:${String(providerPort)}`]).toBe('ok:provider answered');
    expect(results[`egress:127.0.0.1:${String(servicePort)}`]).toBe('proxy:403');
  }, 60_000);

  it('at Direct it behaves as before: the engine runs as B’s user, unconfined', async () => {
    expect((await api(b, 'PATCH', `/v1/swarm/peers/${peerOfA}`, { ceiling: 'direct' })).status).toBe(200);
    const outside = path.join(b.root, `direct-${randomBytes(4).toString('hex')}.txt`);
    const results = await probeTurn(a, sessionId, { write: [outside], connect: [servicePort] });
    expect(results[`write:${outside}`]).toBe('ok');
    expect(existsSync(outside)).toBe(true);
    expect(results[`connect:${String(servicePort)}`]).toBe('ok');
    expect((await api(b, 'PATCH', `/v1/swarm/peers/${peerOfA}`, { ceiling: 'sandbox' })).status).toBe(200);
  }, 60_000);

  it('an unpaired instance sees B and can lease nothing of it; no sandbox here is said by name', async () => {
    await until(
      async () => (await ok<SwarmStatus>(c, 'GET', '/v1/swarm')).instances.some((i) => i.name === 'Bravo'),
      'C to see B',
      15_000,
    );
    // C has no link to B: there is no port to lease B's engine through, and nothing of B starts for it.
    const coordination = swarmCoordinationOf(c.t.built.services);
    if (coordination === undefined) throw new Error('C has no swarm coordination');
    expect(() => coordination.enginePort(instanceOfB, 'claude-code')).toThrow(SwarmCallError);
    expect(() => coordination.enginePort(instanceOfB, 'claude-code')).toThrow(/does not use that instance/);
    const project = await ok<{ id: string }>(c, 'POST', '/v1/code/projects', {
      name: 'Unpaired',
      source: { kind: 'empty' },
    });
    const session = await ok<CodeSession>(c, 'POST', `/v1/code/projects/${project.id}/sessions`, {
      toolHost: 'server',
      permissionMode: 'ask',
    });
    const view = await ok<CodeSessionRunsOn>(c, 'GET', `/v1/code/sessions/${session.id}/runs-on`);
    expect(view.choices).toEqual([]);
    const moved = await api(c, 'PATCH', `/v1/code/sessions/${session.id}/runs-on`, {
      peer: { instance: 'Bravo', engine: 'claude-code', folder },
    });
    expect(moved.status).not.toBe(200);
    expect(noSandboxReason('unavailable', 'win32')).toBe('Windows has no local sandbox');
    expect(noSandboxReason('off')).toBe('LOCAL_SANDBOX is off');
  }, 60_000);
});
