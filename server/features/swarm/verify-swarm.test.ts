/**
 * L.23's whole proof, as one story: three real local apps (each its own app folder, SQLite file,
 * certificate and launch token) in this process, each on its own loopback address as its chosen interface. Alpha and
 * Bravo pair and work together; Charlie is on the same network and never pairs. The pieces each have their own
 * deeper proof beside this one (verify-lan-swarm, -peer, -control, -coordination, -sandboxed-engine and
 * ../sessions/verify-swarm-session-routing); this one runs them together on ONE pair, so what holds for each piece
 * holds for the swarm.
 *
 *  1. Discovery: A, B and C find each other by their beacons.
 *  2. Pairing: A joins B by B's one-time code. C trying the same code after A used it pairs nobody (MUTANT:
 *     pairing skipped).
 *  3. A session on A runs a command on B: in B's runner (Sandbox, B's default), audited on A.
 *  4. A's session moves to B's Claude Code (a scripted stand-in, signed in with B's account) at B's default Sandbox:
 *     B lists its folders for the Runs on control at Sandbox (it can sandbox the engine), the turn runs in B's local
 *     sandbox (bubblewrap) and streams back into A's reply; from inside, it writes its project folder and nothing else
 *     of B's.
 *  5. B's ceiling for A caps it: with A's own ceiling for B at Full, a Direct lease is refused while B keeps A at
 *     Sandbox (MUTANT: the ceiling ignored).
 *  6. A lane and a screenshot on B: at Direct a lane of A's repository is cloned on B and B's commit comes back; a
 *     screenshot needs Full, and at Full B's (stand-in) screen comes back to A.
 *  7. A box's ceiling changed from A is enforced on B: B pairs with A too (B uses A). Refused while B's own "allow
 *     changes" switch is off; with it on, A raises B's ceiling for Alpha to Direct and B's Direct lease on A runs; A
 *     lowers it to Sandbox over the swarm and B's Direct lease on A ends at once and a new one is refused by B's own
 *     machines (MUTANT: the change recorded as applied but never made). Each change is recorded on B.
 *  8. Negative control: C, never paired, sees A and B on the network and may use nothing: no machine of theirs, no
 *     lease, no engine, no Runs on choice, and a forged code for B pairs nobody.
 *
 * This proof needs a Linux machine whose bubblewrap can make its namespace (step 4), and fails rather than skips
 * without one. Mutants: ./verify-swarm-mutants.sh (run on a copy, never in place).
 */
import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir, type NetworkInterfaceInfo } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  AiAccount,
  CodeSession,
  CodeSessionPeerFolderList,
  CodeSessionRunsOn,
  MachinesData,
  StreamEvent,
  SwarmPairingCode,
  SwarmStatus,
} from '../../../src/api/contract/index.ts';
import { PROJECT_DIR } from '../../../packages/cli/src/brand.ts';
import { fakeDisplay, pngPixels, xwdDump } from '../../../packages/tool-host/conformance/screen-fixture.ts';
import { FIXTURE_FOLDER } from '../../../tests/fixtures/brands/project-folder.ts';
import { parseConfig } from '../../../runner/src/config.ts';
import { HostExecEngine } from '../../../runner/src/worker-mode/host-engine.ts';
import { WorkerRunner } from '../../../runner/src/worker-mode/index.ts';
import type { RawInterfaces } from '../../core/lan/network.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID } from '../auth/local.ts';
import { CoordinationService } from '../coordination/service.ts';
import { enginesRoot } from '../engines/accounts.ts';
import { ensureAccountFolders } from '../engines/sign-in.ts';
import { standInBinary, standInSignIn } from '../engines/testing/stand-ins.ts';
import { localGitRunner } from '../git/runner.ts';
import { CuckGitService } from '../git/service.ts';
import { LOCAL_MODULES } from '../index.ts';
import { createLanModule } from '../lan/module.ts';
import { LaneService } from '../lanes/service.ts';
import { MemoryLaneStore } from '../lanes/store.ts';
import { until } from '../machines/fixture.ts';
import { laneFolder } from '../machines/lanes-on-workers.ts';
import type { LeasedHost } from '../machines/leases.ts';
import { lanesOnWorkersOf, machineScreenOf, machinesOf } from '../machines/module.ts';
import type { MachinesTables } from '../machines/repo.ts';
import { tagOf } from './code.ts';
import { SwarmCallError } from './coordination-wire.ts';
import { createSwarmModule, swarmCoordinationOf } from './module.ts';

/** The project B's runner holds the sandboxed command's folder for. */
const BOXED = '4e5f6071-8293-4a0b-9c1d-2e3f4a5b6c7d';
const PORT = 40_000 + Math.floor(Math.random() * 20_000);
const TESTING = fileURLToPath(new URL('../engines/testing/', import.meta.url));
const ME = { userId: LOCAL_USER_ID, serverAdmin: false };
const RED = [255, 0, 0];
const IDENTITY = {
  GIT_AUTHOR_NAME: 'Peer',
  GIT_AUTHOR_EMAIL: 'peer@example.com',
  GIT_COMMITTER_NAME: 'Peer',
  GIT_COMMITTER_EMAIL: 'peer@example.com',
};
const COMMIT_ID = '-c user.name=Peer -c user.email=peer@example.com -c commit.gpgsign=false';
const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, ...IDENTITY } }).trim();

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
  /** Its project root (the swarm's `roots`, PROJECTS_ROOT): what a peer's session may work in. */
  readonly projects: string;
  readonly runner: WorkerRunner;
  readonly engine: HostExecEngine;
}

const apps: App[] = [];
const scratch: string[] = [];
let engineAccountId = '';
let providerPort = 0;

async function startApp(
  name: string,
  address: string,
  mac: string,
  claude: string,
  env: Readonly<Record<string, string | undefined>>,
): Promise<App> {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), `cc-swarm-all-${name}-`)));
  scratch.push(root);
  const projects = path.join(root, 'projects');
  mkdirSync(projects, { recursive: true });
  const uid = process.getuid?.() ?? 1000;
  const engine = new HostExecEngine();
  const runner = new WorkerRunner({
    config: parseConfig({
      runnerId: `all-runner-${name.toLowerCase()}`,
      hubUrl: 'ws://127.0.0.1:1/unused',
      socketPath: '/nonexistent.sock',
      projectRoot: projects,
      sandboxUid: uid,
      sandboxGid: uid,
      images: { base: `alpine@sha256:${'7'.repeat(64)}` },
      profiles: { small: { image: 'base', memoryMiB: 256, cpus: 1, pids: 128, tmpMiB: 16 } },
      idleStopSeconds: 60,
    }),
    engine,
    realRoot: projects,
  });
  const raw: RawInterfaces = { 'eth-swarm': [iface(address, mac)] };
  const interfaces = () => raw;
  const modules = [
    ...LOCAL_MODULES.filter((m) => m.id !== 'lan' && m.id !== 'swarm'),
    createLanModule({ interfaces, checkEveryMs: 50 }),
    createSwarmModule({
      interfaces,
      beaconEveryMs: 100,
      roots: [projects],
      sandboxes: runner,
      env,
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
  const app: App = {
    name,
    t,
    base: `http://127.0.0.1:${String(bound.port)}`,
    port: bound.port,
    token,
    root,
    projects,
    runner,
    engine,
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
const ok = async <T>(app: App, method: string, url: string, body?: unknown): Promise<T> => {
  const answer = await api(app, method, url, body);
  if (answer.status !== 200)
    throw new Error(`${method} ${url}: ${String(answer.status)} ${JSON.stringify(answer.body)}`);
  return answer.body as T;
};
const swarm = (app: App): Promise<SwarmStatus> => ok<SwarmStatus>(app, 'GET', '/v1/swarm');
const seenBy = async (app: App, other: App) => (await swarm(app)).instances.find((i) => i.name === other.name);
const machines = (app: App) => {
  const found = machinesOf(app.t.built.services);
  if (found === undefined) throw new Error('no machines module');
  return found;
};
const machineList = async (app: App) => (await ok<MachinesData>(app, 'GET', '/v1/machines')).machines;
const audit = (app: App, leaseId: string) =>
  app.t.built.services.db
    .$extendTables<MachinesTables>()
    .selectFrom('machine_tool_audit')
    .select(['tool', 'target', 'ok'])
    .where('lease_id', '=', leaseId)
    .orderBy('id')
    .execute();
const lease = (
  app: App,
  machineId: string,
  level: 'sandbox' | 'direct',
  root: string,
  sessionId?: string,
): Promise<LeasedHost> =>
  machines(app).startLease(ME, {
    machineId,
    level,
    purpose: 'verify the LAN swarm, end to end',
    root,
    mode: 'acceptEdits',
    ...(sessionId === undefined ? {} : { sessionId }),
    onPermission: () => Promise.resolve('allow_once'),
  });
async function run(host: LeasedHost, command: string): Promise<string> {
  const result = await host.call({ id: randomUUID(), tool: 'cmd.run', input: { command } });
  if (!result.ok) throw new Error(`cmd.run refused: ${JSON.stringify(result.error)}`);
  const value = result.output as { exitCode: number | null; stdout: string; stderr: string };
  if (value.exitCode !== 0) throw new Error(`${command}: ${value.stderr}`);
  return value.stdout.trim();
}
const sandboxedRuns = (app: App): number => app.engine.execs.filter((exec) => exec.argv.includes('cc-run')).length;
const connected = (app: App, other: App): boolean =>
  swarmCoordinationOf(app.t.built.services)
    ?.connected()
    .some((c) => c.name === other.name) ?? false;

interface Reply {
  readonly events: StreamEvent[];
  readonly done: Promise<void>;
}

/** One reply on `app`, read as its stream arrives (the SSE of `sendCodeMessage`). */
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

const listen = async (server: Server): Promise<number> => {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (typeof address !== 'object' || address === null) throw new Error('no port');
  return address.port;
};

describe('the LAN swarm, end to end (L.23)', () => {
  let a: App;
  let b: App;
  let c: App;
  let usedCode = '';
  let instanceOfB = '';
  let machineOfB = '';
  let peerOfA = '';
  const provider = createServer((_request, response) => response.end('provider answered'));

  beforeAll(async () => {
    providerPort = await listen(provider);
    const bin = realpathSync(mkdtempSync(path.join(tmpdir(), 'cc-swarm-all-bin-')));
    scratch.push(bin);
    const claude = await standInBinary(bin, 'claude');
    const display = await fakeDisplay(xwdDump(48, 30, (x) => (x < 24 ? RED : [0, 0, 255])));
    scratch.push(display.dir);
    a = await startApp('Alpha', '127.0.0.51', 'a4:bb:6d:00:00:51', claude, process.env);
    b = await startApp('Bravo', '127.0.0.52', 'a4:bb:6d:00:00:52', claude, { ...process.env, ...display.env });
    c = await startApp('Charlie', '127.0.0.53', 'a4:bb:6d:00:00:53', claude, process.env);
    // B's own Claude Code account: what it lends a paired instance.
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
  }, 90_000);

  afterAll(async () => {
    for (const app of apps.reverse()) {
      await app.t.close().catch(() => undefined);
      app.runner.close();
    }
    provider.close();
    for (const dir of scratch) rmSync(dir, { recursive: true, force: true });
  });

  it('1. A, B and C find each other on the chosen interface', async () => {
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
    expect((await seenBy(a, b))?.url).toMatch(/^https:\/\/127\.0\.0\.52:\d+$/);
  });

  it('2. A pairs with B by B’s code; C trying the code after A used it pairs nobody', async () => {
    usedCode = (await ok<SwarmPairingCode>(b, 'POST', '/v1/swarm/pairing-codes')).code;
    instanceOfB = (await seenBy(a, b))?.instanceId ?? '';
    const joined = await ok<SwarmStatus>(a, 'POST', '/v1/swarm/links', { instanceId: instanceOfB, code: usedCode });
    machineOfB = joined.instances.find((i) => i.name === 'Bravo')?.machineId ?? '';
    await until(() => machines(a).isConnected(machineOfB), 'B to serve as A’s machine', 15_000);
    await until(() => connected(a, b), 'the coordination channel from A to B', 15_000);
    const peers = (await swarm(b)).peers;
    expect(peers.map((p) => [p.name, p.ceiling])).toEqual([['Alpha', 'sandbox']]);
    peerOfA = peers[0]?.peerId ?? '';

    // The same code, once used, pairs nobody: C reaches B with it (its tag is B's) and B refuses it.
    const late = await api(c, 'POST', '/v1/swarm/links', {
      instanceId: (await seenBy(c, b))?.instanceId,
      code: usedCode,
    });
    expect(late.status).toBe(409);
    expect((await swarm(b)).peers.map((p) => p.name)).toEqual(['Alpha']);
    expect(await machineList(c)).toEqual([]);
  }, 60_000);

  it('3. a session on A runs a command on B, in B’s runner at B’s default Sandbox, audited on A', async () => {
    // The runner's layout: <root>/server/<project id>.
    const folder = path.join(b.projects, 'server', BOXED);
    mkdirSync(folder, { recursive: true });
    const before = sandboxedRuns(b);
    const boxed = await lease(a, machineOfB, 'sandbox', folder);
    expect(await run(boxed, 'echo from-alpha')).toBe('from-alpha');
    expect(sandboxedRuns(b)).toBe(before + 1);
    expect(await audit(a, boxed.lease.id)).toEqual([{ tool: 'cmd.run', target: 'echo', ok: true }]);
    await machines(a).endLease(boxed.lease.id, ME);
  }, 60_000);

  it('4. A’s session runs on B’s engine, in B’s sandbox, and the turn streams back', async () => {
    const project = await ok<{ id: string }>(a, 'POST', '/v1/code/projects', {
      name: 'Swarm',
      source: { kind: 'empty' },
    });
    const session = await ok<CodeSession>(a, 'POST', `/v1/code/projects/${project.id}/sessions`, {
      toolHost: 'server',
      permissionMode: 'ask',
    });
    const folder = path.join(b.projects, 'engine');
    mkdirSync(folder, { recursive: true });
    // At B's default Sandbox, with B able to sandbox its engine, B lists its folders (the lease's own check).
    const listed = await ok<CodeSessionPeerFolderList>(
      a,
      'GET',
      `/v1/code/sessions/${session.id}/runs-on/folders?instance=Bravo`,
    );
    expect(listed.instances).toHaveLength(1);
    expect(listed.instances[0]).toMatchObject({ name: 'Bravo', reason: null });
    expect(listed.instances[0]?.folders).toContain(folder);
    const view = await ok<CodeSessionRunsOn>(a, 'PATCH', `/v1/code/sessions/${session.id}/runs-on`, {
      peer: { instance: 'Bravo', engine: 'claude-code', folder },
    });
    expect(view.peer).toMatchObject({ name: 'Bravo', engine: 'claude-code', folder, state: 'ready' });
    const reply = send(a, session.id, 'hello from Alpha');
    await reply.done;
    expect(streamedText(reply)).toContain('echo: hello from Alpha (as bravo-claude)');
    expect(reply.events.at(-1)?.type).toBe('message.completed');

    // From inside B's sandbox: its project folder is written, B's own folders are not.
    const inside = path.join(folder, 'made-inside.txt');
    const outside = [path.join(b.root, 'escape.txt'), path.join(b.projects, 'server', BOXED, 'escape.txt')];
    const probe = send(a, session.id, `PROBE ${JSON.stringify({ write: [inside, ...outside] })}`);
    await probe.done;
    const text = streamedText(probe);
    const at = text.indexOf('probe: ');
    if (at === -1) throw new Error(`no probe answer: ${text}`);
    const results = JSON.parse(text.slice(at + 'probe: '.length)) as Record<string, string>;
    expect(results[`write:${inside}`]).toBe('ok');
    expect(existsSync(inside)).toBe(true);
    for (const file of outside) expect(existsSync(file), `${file} reached B’s disk`).toBe(false);
  }, 90_000);

  it('5. B’s ceiling for A caps it: Direct is refused while B keeps A at Sandbox', async () => {
    expect((await api(a, 'PATCH', `/v1/machines/${machineOfB}`, { ceiling: 'full' })).status).toBe(200);
    await expect(lease(a, machineOfB, 'direct', path.join(b.projects, 'server', BOXED))).rejects.toThrow();
    expect((await machineList(a)).find((m) => m.id === machineOfB)?.ceiling).toBe('full');
  }, 30_000);

  it('6. a lane and a screenshot on B: the lane at Direct, the screen only at Full', async () => {
    expect((await api(b, 'PATCH', `/v1/swarm/peers/${peerOfA}`, { ceiling: 'direct' })).status).toBe(200);
    const repoDir = realpathSync(mkdtempSync(path.join(tmpdir(), 'cc-swarm-all-repo-')));
    scratch.push(repoDir);
    git(repoDir, 'init', '-q', '-b', 'main');
    writeFileSync(path.join(repoDir, 'README.md'), '# project\n');
    git(repoDir, 'add', '-A');
    git(repoDir, 'commit', '-qm', 'chore: start');
    const service = new CuckGitService({
      runner: localGitRunner({ env: { PATH: process.env['PATH'] ?? '', HOME: repoDir, ...IDENTITY } }),
      repoRoot: repoDir,
      worktreesDir: path.join(repoDir, FIXTURE_FOLDER, 'worktrees'),
      person: null,
      runHooks: false,
    });
    const coordination = new CoordinationService({ visibility: { canSee: () => Promise.resolve(false) } });
    const lanes = new LaneService({ store: new MemoryLaneStore(), git: service, coordination });
    const { lane } = await lanes.open({
      projectId: 'p1',
      title: 'swarm docs',
      branch: 'lane/swarm-docs',
      claims: [],
      mode: 'acceptEdits',
      workers: [],
      openedBy: null,
      placement: 'worker',
    });
    const folder = path.join(b.projects, randomUUID());
    mkdirSync(folder, { recursive: true });
    const sessionId = `s-${randomUUID()}`;
    const host = await lease(a, machineOfB, 'direct', folder, sessionId);
    const onWorkers = lanesOnWorkersOf(a.t.built.services);
    if (onWorkers === undefined) throw new Error('no lanes on workers');
    const placed = await onWorkers.place(ME, host.lease.id, lanes, lane.id);
    expect(placed.tree).toEqual({ path: laneFolder(lane.id), machineId: machineOfB, leaseId: host.lease.id });
    const inLane = (args: string) => `git -C ${PROJECT_DIR}/lanes/${laneFolder(lane.id)} ${COMMIT_ID} ${args}`;
    expect(await run(host, inLane('rev-parse HEAD'))).toBe(lane.baseCommit);
    expect(await run(host, 'pwd')).toBe(folder);
    await run(host, `echo 'from the swarm' > ${PROJECT_DIR}/lanes/${laneFolder(lane.id)}/notes.md`);
    await run(host, `${inLane('add -A')} && ${inLane("commit -qm 'docs: notes from B'")}`);
    const peerHead = await run(host, inLane('rev-parse HEAD'));
    expect(await onWorkers.push(ME, host.lease.id, lanes, lane.id)).toEqual({ head: peerHead, commits: [peerHead] });
    expect(git(repoDir, 'show', 'lane/swarm-docs:notes.md')).toBe('from the swarm');

    // The screen: refused while B keeps A at Direct.
    const screen = machineScreenOf(a.t.built.services, LOCAL_USER_ID);
    if (screen === undefined) throw new Error('no machine screen');
    expect(await screen.capture(sessionId, {})).toMatchObject({ ok: false, reason: 'denied' });
    await machines(a).endLease(host.lease.id, ME);

    expect((await api(b, 'PATCH', `/v1/swarm/peers/${peerOfA}`, { ceiling: 'full' })).status).toBe(200);
    const second = `s-${randomUUID()}`;
    const full = await lease(a, machineOfB, 'direct', folder, second);
    const shot = await screen.capture(second, {});
    if (!shot?.ok) throw new Error(`no picture: ${JSON.stringify(shot)}`);
    const pixels = pngPixels(shot.data);
    expect(pixels?.width).toBe(48);
    expect(pixels?.at(2, 2)).toEqual(RED);
    expect(pixels?.at(40, 2)).toEqual([0, 0, 255]);
    await machines(a).endLease(full.lease.id, ME);
    expect((await api(b, 'PATCH', `/v1/swarm/peers/${peerOfA}`, { ceiling: 'sandbox' })).status).toBe(200);
  }, 90_000);

  it('7. a box’s ceiling changed from A is enforced on B, under B’s own switch, and recorded there', async () => {
    // B uses A too: B pairs with A by A's code.
    const codeOfA = (await ok<SwarmPairingCode>(a, 'POST', '/v1/swarm/pairing-codes')).code;
    const joined = await ok<SwarmStatus>(b, 'POST', '/v1/swarm/links', {
      instanceId: (await seenBy(b, a))?.instanceId,
      code: codeOfA,
    });
    const machineOfAOnB = joined.instances.find((i) => i.name === 'Alpha')?.machineId ?? '';
    await until(() => machines(b).isConnected(machineOfAOnB), 'A to serve as B’s machine', 15_000);
    const peerOfB = (await swarm(a)).peers.find((p) => p.name === 'Bravo')?.peerId ?? '';
    // A, for its own part, lets B run directly on it.
    expect((await api(a, 'PATCH', `/v1/swarm/peers/${peerOfB}`, { ceiling: 'direct' })).status).toBe(200);
    const onA = path.join(a.projects, 'from-bravo');
    mkdirSync(onA, { recursive: true });
    const ceilingOnB = async () => (await machineList(b)).find((m) => m.id === machineOfAOnB)?.ceiling;
    const change = (ceiling: 'sandbox' | 'direct') =>
      api(a, 'POST', `/v1/swarm/links/${instanceOfB}/remote/changes`, {
        kind: 'ceiling',
        machineId: machineOfAOnB,
        ceiling,
      });

    // B's own switch is off by default: A's change is refused and B's ceiling stays where B left it.
    const startCeiling = await ceilingOnB();
    expect(startCeiling).toBe('sandbox');
    expect((await change('direct')).status).toBe(409);
    expect(await ceilingOnB()).toBe('sandbox');
    expect((await swarm(b)).remoteChanges.recent[0]).toMatchObject({ from: 'Alpha', outcome: 'refused' });
    await expect(lease(b, machineOfAOnB, 'direct', onA)).rejects.toMatchObject({ code: 'level' });

    // B turns it on: A raises B's ceiling for Alpha, and B's Direct lease on A runs.
    expect((await api(b, 'PATCH', '/v1/swarm/settings', { allowRemoteChanges: true })).status).toBe(200);
    expect((await change('direct')).status).toBe(200);
    expect(await ceilingOnB()).toBe('direct');
    const direct = await lease(b, machineOfAOnB, 'direct', onA);
    expect(await run(direct, 'echo direct-on-alpha')).toBe('direct-on-alpha');

    // A lowers it over the swarm: B's Direct lease on A ends at once, and B's own machines refuse a new one.
    expect((await change('sandbox')).status).toBe(200);
    expect(await ceilingOnB()).toBe('sandbox');
    await until(
      async () =>
        !(
          await direct
            .call({ id: randomUUID(), tool: 'cmd.run', input: { command: 'true' } })
            .catch(() => ({ ok: false }))
        ).ok,
      'B’s Direct lease on A to end',
      15_000,
    );
    await expect(lease(b, machineOfAOnB, 'direct', onA)).rejects.toMatchObject({ code: 'level' });
    expect(
      (await swarm(b)).remoteChanges.recent.slice(0, 3).map((r) => [r.from, r.machine, r.value, r.outcome]),
    ).toEqual([
      ['Alpha', 'Alpha', 'sandbox', 'applied'],
      ['Alpha', 'Alpha', 'direct', 'applied'],
      ['Alpha', 'Alpha', 'direct', 'refused'],
    ]);
    // B's ceiling for A itself is not among what A may change.
    expect((await swarm(b)).peers.find((p) => p.peerId === peerOfA)?.ceiling).toBe('sandbox');
  }, 90_000);

  it('8. C, never paired, sees A and B but may use nothing of theirs', async () => {
    const view = await swarm(c);
    expect(view.instances.map((i) => i.name).sort()).toEqual(['Alpha', 'Bravo']);
    expect(view.instances.every((i) => !i.linked && i.machineId === null)).toBe(true);
    expect(view.peers).toEqual([]);
    expect(await machineList(c)).toEqual([]);
    await expect(lease(c, machineOfB, 'sandbox', b.projects)).rejects.toMatchObject({ code: 'not_found' });
    // No engine of B's: there is no link to lease it through.
    const coordination = swarmCoordinationOf(c.t.built.services);
    if (coordination === undefined) throw new Error('C has no swarm coordination');
    expect(() => coordination.enginePort(instanceOfB, 'claude-code')).toThrow(SwarmCallError);
    const project = await ok<{ id: string }>(c, 'POST', '/v1/code/projects', {
      name: 'Unpaired',
      source: { kind: 'empty' },
    });
    const session = await ok<CodeSession>(c, 'POST', `/v1/code/projects/${project.id}/sessions`, {
      toolHost: 'server',
      permissionMode: 'ask',
    });
    expect((await ok<CodeSessionRunsOn>(c, 'GET', `/v1/code/sessions/${session.id}/runs-on`)).choices).toEqual([]);
    const moved = await api(c, 'PATCH', `/v1/code/sessions/${session.id}/runs-on`, {
      peer: { instance: 'Bravo', engine: 'claude-code', folder: path.join(b.projects, 'engine') },
    });
    expect(moved.status).not.toBe(200);
    // A forged code with a valid tag for B's certificate: B never made it, so it pairs nobody.
    const bravo = await seenBy(c, b);
    const forged = `ABCDEFGH${tagOf('ABCDEFGH', bravo?.fingerprint ?? '') ?? ''}`;
    expect((await api(c, 'POST', '/v1/swarm/links', { instanceId: bravo?.instanceId, code: forged })).status).toBe(409);
    expect((await swarm(b)).peers.map((p) => p.name)).toEqual(['Alpha']);
    expect((await swarm(a)).peers.map((p) => p.name)).toEqual(['Bravo']);
  }, 60_000);
});
