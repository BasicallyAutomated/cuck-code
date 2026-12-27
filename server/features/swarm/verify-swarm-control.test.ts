/**
 * L.23's remains, proven: control over the swarm, `cuck serve status` listing the swarm, the swarm tools, and lanes and
 * screenshots on a peer. Two real local apps (each its own app folder, SQLite file, certificate and launch
 * token) in this process, on loopback addresses as their chosen interface; A pairs with B and B with A.
 *
 *  - A change to B over the swarm (one of B's machines' ceilings): refused while B's own "allow changes from paired
 *    instances" is off (its default) and the ceiling stays; recorded and shown on B as refused (MUTANT: the switch
 *    ignored). B switches it on: A's change is applied, shown on B as applied, from Alpha; `cuck serve ceiling --peer`
 *    and `cuck serve accept-workers --peer` make the same changes through A's engine; Accept workers turned off over
 *    the swarm closes B's gateway to A until B turns it on again.
 *  - `cuck serve status` on A lists Bravo as a linked box (online); on B it says who may use it and that changes from
 *    paired boxes are allowed.
 *  - A lane on a peer: a lane of A's repository is placed on B (cloned there from A's own gateway, pinned), a commit
 *    made there is pushed back to A's branch.
 *  - A screenshot on a peer: refused at B's Direct ceiling for A (Full only), at Full the picture of B's screen (a
 *    stand-in display on B) comes back to A through the session's lease.
 *  - The swarm tools: a session on A lists the swarm (B, which A uses, its folders), posts work; a session on B takes
 *    it once (A's session is refused), finishes it; A's session runs a command on B's machine in B's sandbox, and
 *    Direct is refused while B keeps A at Sandbox. The agents tool folder offers the swarm tools only with SWARM
 *    attached; the room tools' description names `room: "swarm"`.
 *
 * Mutants (./verify-swarm-control-mutants.sh): a change applied with the switch off.
 */
import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, realpathSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir, type NetworkInterfaceInfo } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  MachinesData,
  SwarmPairingCode,
  SwarmRemoteStatus,
  SwarmStatus,
} from '../../../src/api/contract/index.ts';
import { attachHostExtension, ROOM, SWARM } from '../../../packages/agent-runtime/src/tools/index.ts';
import {
  roomTools,
  swarmTools,
  toolset as agentsToolset,
} from '../../../packages/agent-runtime/src/tools/agents/index.ts';
import type { RuntimePorts } from '../../../packages/agent-runtime/src/ports.ts';
import cliPackage from '../../../packages/cli/package.json' with { type: 'json' };
import { PROJECT_DIR } from '../../../packages/cli/src/brand.ts';
import { runSubcommand, type SubcommandIo } from '../../../packages/cli/src/commands/serve/subcommands.ts';
import { findEngineTree } from '../../../packages/cli/src/engine/open.ts';
import { fakeDisplay, pngPixels, xwdDump } from '../../../packages/tool-host/conformance/screen-fixture.ts';
import { FIXTURE_FOLDER } from '../../../tests/fixtures/brands/project-folder.ts';
import { parseConfig } from '../../../runner/src/config.ts';
import { HostExecEngine } from '../../../runner/src/worker-mode/host-engine.ts';
import { WorkerRunner } from '../../../runner/src/worker-mode/index.ts';
import { writeAttach } from '../../core/app-folder/attach.ts';
import type { RawInterfaces } from '../../core/lan/network.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_USER_ID } from '../auth/local.ts';
import { CoordinationService } from '../coordination/service.ts';
import { swarmToolsOf } from '../coordination/room-swarm.ts';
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
import { createSwarmModule } from './module.ts';

const PROJECT = '3d4e5f60-7182-4c9d-8e0f-1a2b3c4d5e6f';
const PORT = 40_000 + Math.floor(Math.random() * 20_000);
const ME = { userId: LOCAL_USER_ID, serverAdmin: false };
const IDENTITY = {
  GIT_AUTHOR_NAME: 'Peer',
  GIT_AUTHOR_EMAIL: 'peer@example.com',
  GIT_COMMITTER_NAME: 'Peer',
  GIT_COMMITTER_EMAIL: 'peer@example.com',
};
const COMMIT_ID = '-c user.name=Peer -c user.email=peer@example.com -c commit.gpgsign=false';
const RED = [255, 0, 0];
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
  readonly folder: string;
  readonly runner: WorkerRunner;
  readonly engine: HostExecEngine;
  readonly attachDir: string;
}

const apps: App[] = [];
const scratch: string[] = [];

async function startApp(
  name: string,
  address: string,
  mac: string,
  env: Readonly<Record<string, string | undefined>>,
): Promise<App> {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), `cc-ctl-${name}-`)));
  scratch.push(root);
  const folder = path.join(root, 'server', PROJECT);
  mkdirSync(folder, { recursive: true });
  const uid = process.getuid?.() ?? 1000;
  const engine = new HostExecEngine();
  const runner = new WorkerRunner({
    config: parseConfig({
      runnerId: `ctl-runner-${name.toLowerCase()}`,
      hubUrl: 'ws://127.0.0.1:1/unused',
      socketPath: '/nonexistent.sock',
      projectRoot: root,
      sandboxUid: uid,
      sandboxGid: uid,
      images: { base: `alpine@sha256:${'6'.repeat(64)}` },
      profiles: { small: { image: 'base', memoryMiB: 256, cpus: 1, pids: 128, tmpMiB: 16 } },
      idleStopSeconds: 60,
    }),
    engine,
    realRoot: root,
  });
  const raw: RawInterfaces = { 'eth-swarm': [iface(address, mac)] };
  const interfaces = () => raw;
  const modules = [
    ...LOCAL_MODULES.filter((m) => m.id !== 'lan' && m.id !== 'swarm'),
    createLanModule({ interfaces, checkEveryMs: 50 }),
    createSwarmModule({ interfaces, beaconEveryMs: 100, roots: [root], sandboxes: runner, env }),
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
  const attachDir = realpathSync(mkdtempSync(path.join(tmpdir(), `cc-ctl-attach-${name}-`)));
  scratch.push(attachDir);
  const version = (await findEngineTree({ ...process.env }))?.version ?? cliPackage.version;
  await writeAttach(attachDir, {
    v: 1,
    port: bound.port,
    token,
    pid: process.pid,
    instance: `verify-swarm-control-${name}`,
    version,
    modules: [],
  });
  const app: App = {
    name,
    t,
    base: `http://127.0.0.1:${String(bound.port)}`,
    port: bound.port,
    token,
    root,
    folder,
    runner,
    engine,
    attachDir,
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
const swarm = async (app: App): Promise<SwarmStatus> => (await api(app, 'GET', '/v1/swarm')).body as SwarmStatus;
const seenBy = async (app: App, other: App) =>
  (await swarm(app)).instances.find((instance) => instance.name === other.name);
const machines = (app: App) => {
  const found = machinesOf(app.t.built.services);
  if (found === undefined) throw new Error('no machines module');
  return found;
};
const machineList = async (app: App) => ((await api(app, 'GET', '/v1/machines')).body as MachinesData).machines;

/** `user` pairs with `server` by a code `server` makes; answers the machine `server` is to `user`. */
async function pairWith(user: App, server: App): Promise<string> {
  await until(async () => (await seenBy(user, server)) !== undefined, `${user.name} to see ${server.name}`, 15_000);
  const made = await api(server, 'POST', '/v1/swarm/pairing-codes');
  const seen = await seenBy(user, server);
  const joined = await api(user, 'POST', '/v1/swarm/links', {
    instanceId: seen?.instanceId,
    code: (made.body as SwarmPairingCode).code,
  });
  expect(joined.status).toBe(200);
  const machineId = (joined.body as SwarmStatus).instances.find((i) => i.name === server.name)?.machineId ?? '';
  await until(() => machines(user).isConnected(machineId), `${server.name} to serve ${user.name}`, 15_000);
  return machineId;
}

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
    purpose: 'verify control over the swarm',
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

function capture(): { io: SubcommandIo; out: () => string; err: () => string } {
  let out = '';
  let err = '';
  const io: SubcommandIo = {
    env: { ...process.env },
    stdin: Readable.from([]),
    stdout: {
      write: (text: string) => {
        out += text;
        return true;
      },
    },
    stderr: {
      write: (text: string) => {
        err += text;
        return true;
      },
    },
  };
  return { io, out: () => out, err: () => err };
}

describe('control over the swarm, the swarm in serve status and in a session, lanes and screens on a peer (L.23)', () => {
  let a: App;
  let b: App;
  let machineOfB = '';
  /** The machine A is to B (B uses A): the machine whose ceiling A changes on B. */
  let machineOfAOnB = '';
  let peerOfA = '';
  let instanceOfB = '';

  beforeAll(async () => {
    const display = await fakeDisplay(xwdDump(48, 30, (x) => (x < 24 ? RED : [0, 0, 255])));
    scratch.push(display.dir);
    a = await startApp('Alpha', '127.0.0.31', 'a4:bb:6d:00:00:31', process.env);
    b = await startApp('Bravo', '127.0.0.32', 'a4:bb:6d:00:00:32', { ...process.env, ...display.env });
    machineOfB = await pairWith(a, b);
    machineOfAOnB = await pairWith(b, a);
    peerOfA = (await swarm(b)).peers.find((peer) => peer.name === 'Alpha')?.peerId ?? '';
    instanceOfB = (await seenBy(a, b))?.instanceId ?? '';
  }, 90_000);

  afterAll(async () => {
    for (const app of apps.reverse()) {
      await app.t.close().catch(() => undefined);
      app.runner.close();
    }
    for (const dir of scratch) rmSync(dir, { recursive: true, force: true });
  });

  it('a change over the swarm is refused while B does not allow it, and shown on B', async () => {
    expect((await swarm(b)).remoteChanges.allowed).toBe(false);
    const before = (await machineList(b)).find((m) => m.id === machineOfAOnB);
    expect(before?.ceiling).toBe('sandbox');
    const asked = await api(a, 'POST', `/v1/swarm/links/${instanceOfB}/remote/changes`, {
      kind: 'ceiling',
      machineId: machineOfAOnB,
      ceiling: 'direct',
    });
    expect(asked.status).toBe(409);
    expect(JSON.stringify(asked.body)).toMatch(/does not allow changes from paired instances/);
    expect((await machineList(b)).find((m) => m.id === machineOfAOnB)?.ceiling).toBe('sandbox');
    const shown = (await swarm(b)).remoteChanges.recent[0];
    expect(shown).toMatchObject({ from: 'Alpha', kind: 'ceiling', machine: 'Alpha', value: 'direct' });
    expect(shown?.outcome).toBe('refused');
    // Through cuck on A, the same refusal.
    await expect(
      runSubcommand('ceiling', ['--peer', 'Bravo', 'Alpha', 'direct'], capture().io, { dir: a.attachDir }),
    ).rejects.toThrow(/does not allow changes/);
    expect((await machineList(b)).find((m) => m.id === machineOfAOnB)?.ceiling).toBe('sandbox');
  });

  it('with B’s switch on, A changes B’s ceilings and Accept workers; each change is shown on B', async () => {
    const on = capture();
    expect(await runSubcommand('remote-changes', ['on'], on.io, { dir: b.attachDir })).toBe(0);
    expect(on.out()).toContain('may now change');
    expect((await swarm(b)).remoteChanges.allowed).toBe(true);

    const asked = await api(a, 'POST', `/v1/swarm/links/${instanceOfB}/remote/changes`, {
      kind: 'ceiling',
      machineId: machineOfAOnB,
      ceiling: 'direct',
    });
    expect(asked.status).toBe(200);
    expect((asked.body as SwarmRemoteStatus).machines.find((m) => m.id === machineOfAOnB)?.ceiling).toBe('direct');
    expect((await machineList(b)).find((m) => m.id === machineOfAOnB)?.ceiling).toBe('direct');
    expect((await swarm(b)).remoteChanges.recent[0]).toMatchObject({
      from: 'Alpha',
      machine: 'Alpha',
      value: 'direct',
      outcome: 'applied',
      reason: null,
    });

    const cli = capture();
    expect(await runSubcommand('ceiling', ['--peer', 'Bravo', 'Alpha', 'sandbox'], cli.io, { dir: a.attachDir })).toBe(
      0,
    );
    expect(cli.out()).toContain('Bravo took the change: the ceiling of Alpha is sandbox.');
    expect((await machineList(b)).find((m) => m.id === machineOfAOnB)?.ceiling).toBe('sandbox');
    // An unknown machine is refused and recorded as such.
    const unknown = await api(a, 'POST', `/v1/swarm/links/${instanceOfB}/remote/changes`, {
      kind: 'ceiling',
      machineId: 'm_nosuchmachine000000',
      ceiling: 'full',
    });
    expect(unknown.status).toBe(409);
    expect((await swarm(b)).remoteChanges.recent[0]).toMatchObject({ outcome: 'refused', value: 'full' });
    // B's ceiling for A itself is not among what A may change: nothing here reaches it.
    expect((await swarm(b)).peers.find((peer) => peer.peerId === peerOfA)?.ceiling).toBe('sandbox');

    // Accept workers off over the swarm: B's gateway closes to A until B turns it on again.
    const off = capture();
    expect(await runSubcommand('accept-workers', ['--peer', 'Bravo', 'off'], off.io, { dir: a.attachDir })).toBe(0);
    expect(off.out()).toContain('Accept workers is off');
    await until(
      async () => !((await api(b, 'GET', '/v1/worker-gateway')).body as { acceptWorkers: boolean }).acceptWorkers,
      'B to stop accepting workers',
      10_000,
    );
    await until(() => !machines(a).isConnected(machineOfB), 'A’s link to B to drop', 15_000);
    expect((await swarm(b)).remoteChanges.recent[0]).toMatchObject({
      kind: 'accept-workers',
      value: 'off',
      outcome: 'applied',
    });
    expect((await api(b, 'PATCH', '/v1/worker-gateway', { acceptWorkers: true })).status).toBe(200);
    await until(() => machines(a).isConnected(machineOfB), 'A to be back on B', 30_000);
  }, 90_000);

  it('cuck serve status lists the linked boxes, who may use this one, and the rule for changes', async () => {
    const onA = capture();
    expect(await runSubcommand('status', [], onA.io, { dir: a.attachDir })).toBe(0);
    expect(onA.out()).toContain('LAN swarm: linked to 1 box(es):');
    expect(onA.out()).toMatch(/ {2}Bravo \(i_[0-9a-f]+\) {2}online {2}https:\/\/127\.0\.0\.32:\d+/);
    expect(onA.out()).toContain('Changes from paired boxes: not allowed.');
    const json = capture();
    expect(await runSubcommand('status', ['--json'], json.io, { dir: a.attachDir })).toBe(0);
    const parsed = JSON.parse(json.out()) as { swarm: { linked: { name: string; online: boolean }[] } };
    expect(parsed.swarm.linked).toEqual([expect.objectContaining({ name: 'Bravo', online: true })]);
    const onB = capture();
    expect(await runSubcommand('status', [], onB.io, { dir: b.attachDir })).toBe(0);
    expect(onB.out()).toContain('LAN swarm: 1 box(es) may use this machine.');
    expect(onB.out()).toContain('Changes from paired boxes: allowed');
  });

  it('a lane of A’s repository is placed on B, and B’s commit is pushed back', async () => {
    expect((await api(a, 'PATCH', `/v1/machines/${machineOfB}`, { ceiling: 'full' })).status).toBe(200);
    expect((await api(b, 'PATCH', `/v1/swarm/peers/${peerOfA}`, { ceiling: 'direct' })).status).toBe(200);
    const repoDir = realpathSync(mkdtempSync(path.join(tmpdir(), 'cc-ctl-repo-')));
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
      title: 'peer docs',
      branch: 'lane/peer-docs',
      claims: [],
      mode: 'acceptEdits',
      workers: [],
      openedBy: null,
      placement: 'worker',
    });
    const folder = path.join(b.root, 'server', randomUUID());
    mkdirSync(folder, { recursive: true });
    const host = await lease(a, machineOfB, 'direct', folder);
    const onWorkers = lanesOnWorkersOf(a.t.built.services);
    if (onWorkers === undefined) throw new Error('no lanes on workers');
    const placed = await onWorkers.place(ME, host.lease.id, lanes, lane.id);
    expect(placed.tree).toEqual({ path: laneFolder(lane.id), machineId: machineOfB, leaseId: host.lease.id });
    const inLane = (args: string) => `git -C ${PROJECT_DIR}/lanes/${laneFolder(lane.id)} ${COMMIT_ID} ${args}`;
    // The clone is on B, in the session's folder there.
    expect(await run(host, inLane('rev-parse HEAD'))).toBe(lane.baseCommit);
    expect(await run(host, 'pwd')).toBe(folder);
    await run(host, `echo 'from the peer lane' > ${PROJECT_DIR}/lanes/${laneFolder(lane.id)}/notes.md`);
    await run(host, `${inLane('add -A')} && ${inLane("commit -qm 'docs: notes from the peer lane'")}`);
    const peerHead = await run(host, inLane('rev-parse HEAD'));
    const pushed = await onWorkers.push(ME, host.lease.id, lanes, lane.id);
    expect(pushed).toEqual({ head: peerHead, commits: [peerHead] });
    expect(git(repoDir, 'show', 'lane/peer-docs:notes.md')).toBe('from the peer lane');
    await machines(a).endLease(host.lease.id, ME);
  }, 90_000);

  it('a screenshot on a peer: refused at B’s Direct ceiling, B’s screen at Full', async () => {
    const screen = machineScreenOf(a.t.built.services, LOCAL_USER_ID);
    if (screen === undefined) throw new Error('no machine screen');
    const sessionId = `s-${randomUUID()}`;
    const direct = await lease(a, machineOfB, 'direct', b.folder, sessionId);
    const refused = await screen.capture(sessionId, {});
    expect(refused).toMatchObject({ ok: false, reason: 'denied' });
    await machines(a).endLease(direct.lease.id, ME);

    expect((await api(b, 'PATCH', `/v1/swarm/peers/${peerOfA}`, { ceiling: 'full' })).status).toBe(200);
    const second = `s-${randomUUID()}`;
    const full = await lease(a, machineOfB, 'direct', b.folder, second);
    const shot = await screen.capture(second, {});
    if (!shot?.ok) throw new Error(`no picture: ${JSON.stringify(shot)}`);
    const pixels = pngPixels(shot.data);
    expect(pixels).not.toBeNull();
    expect(pixels?.width).toBe(48);
    expect(pixels?.at(2, 2)).toEqual(RED);
    expect(pixels?.at(40, 2)).toEqual([0, 0, 255]);
    await machines(a).endLease(full.lease.id, ME);
    expect((await api(b, 'PATCH', `/v1/swarm/peers/${peerOfA}`, { ceiling: 'sandbox' })).status).toBe(200);
  }, 60_000);

  it('a session reaches the swarm through its tools: list, post, take once, finish, run on a peer', async () => {
    const forA = swarmToolsOf(a.t.built.services);
    const forB = swarmToolsOf(b.t.built.services);
    if (forA === undefined || forB === undefined) throw new Error('no swarm tools');
    const coder = forA({ id: 'sess-a-coder', name: 'coder' });
    const other = forA({ id: 'sess-a-other', name: 'reviewer' });
    const helper = forB({ id: 'sess-b-helper', name: 'helper' });

    await until(
      async () => {
        const read = await coder.read('sess-a-coder');
        // Online too: the screenshot case lowered B's ceiling for A, which ends A's sessions there and closes the
        // worker socket, so A's link to B is redialled (with backoff) while the coordination channel stays up.
        return read.ok && read.value.instances.some((i) => i.name === 'Bravo' && i.connected && i.uses && i.online);
      },
      'A’s session to see Bravo in the swarm, its link back up',
      15_000,
    );
    const listed = await coder.read('sess-a-coder');
    if (!listed.ok) throw new Error(listed.reason);
    const bravo = listed.value.instances.find((i) => i.name === 'Bravo');
    expect(bravo).toMatchObject({ uses: true, online: true, machineId: machineOfB, ceiling: 'sandbox' });
    expect(bravo?.folders).toEqual([b.root]);
    // A session's port answers only for its own session.
    expect(await coder.read('sess-somebody-else')).toMatchObject({ ok: false });

    const posted = await coder.postWork('sess-a-coder', { title: 'Check the peer build', detail: 'on Bravo' });
    if (!posted.ok) throw new Error(posted.reason);
    expect(posted.value).toMatchObject({ instanceName: 'Alpha', state: 'queued', postedBy: 'coder' });
    const alpha = (await swarm(a)).self.instanceId;
    const taken = await helper.takeWork('sess-b-helper', { instanceId: alpha, itemId: posted.value.id });
    if (!taken.ok) throw new Error(taken.reason);
    expect(taken.value).toMatchObject({ state: 'claimed', holderName: 'helper @ Bravo', yours: true });
    expect(await other.takeWork('sess-a-other', { instanceId: alpha, itemId: posted.value.id })).toMatchObject({
      ok: false,
    });
    const seenByCoder = await coder.read('sess-a-coder');
    expect(seenByCoder.ok && seenByCoder.value.work.find((w) => w.id === posted.value.id)?.yours).toBe(false);
    const finished = await helper.finishWork('sess-b-helper', {
      instanceId: alpha,
      itemId: posted.value.id,
      result: 'green',
    });
    expect(finished).toMatchObject({ ok: true, value: { state: 'done', result: 'green' } });

    const boxed = await coder.run('sess-a-coder', {
      instanceId: instanceOfB,
      command: 'echo ran-on-$((30+2)) && pwd',
      folder: b.folder,
      level: 'sandbox',
    });
    if (!boxed.ok) throw new Error(boxed.reason);
    expect(boxed.value).toMatchObject({ instanceName: 'Bravo', level: 'sandbox', exitCode: 0 });
    expect(boxed.value.output).toContain('ran-on-32');
    // It ran in B's runner (its sandbox), not as a direct command.
    expect(b.engine.execs.some((exec) => exec.argv.join(' ').includes('ran-on-'))).toBe(true);
    const direct = await coder.run('sess-a-coder', {
      instanceId: instanceOfB,
      command: 'echo nope',
      folder: b.folder,
      level: 'direct',
    });
    expect(direct).toMatchObject({ ok: false });
    expect(direct.ok ? '' : direct.reason).toMatch(/did not open a direct lease/);

    // The agents folder offers the swarm tools only when SWARM is attached; the room names `room: "swarm"`.
    const names = (ports: RuntimePorts) =>
      agentsToolset.create({ ports, jsonSchemaOf: () => ({}) }).map((tool) => tool.name);
    const bare = {} as RuntimePorts;
    expect(names(bare)).not.toContain('list_swarm');
    const withSwarm = attachHostExtension({} as RuntimePorts, SWARM, coder);
    expect(names(withSwarm)).toEqual(
      expect.arrayContaining([
        'list_swarm',
        'post_swarm_work',
        'take_swarm_work',
        'finish_swarm_work',
        'give_back_swarm_work',
        'run_on_swarm_machine',
      ]),
    );
    expect(swarmTools(coder).find((tool) => tool.name === 'run_on_swarm_machine')).toMatchObject({
      readOnly: false,
      effect: 'execute',
    });
    const room = roomTools({
      read: () => Promise.resolve({ ok: false, reason: 'unused' }),
      post: () => Promise.resolve({ ok: false, reason: 'unused' }),
      claim: () => Promise.resolve({ ok: false, reason: 'unused' }),
      release: () => Promise.resolve({ ok: false, reason: 'unused' }),
    });
    const readRoom = room.find((tool) => tool.name === 'read_room');
    expect(readRoom?.description).toContain('room: "swarm"');
    expect(JSON.stringify(readRoom?.inputJsonSchema)).toContain('`swarm`');
    expect(ROOM.name).toBe('room');
  }, 60_000);
});
