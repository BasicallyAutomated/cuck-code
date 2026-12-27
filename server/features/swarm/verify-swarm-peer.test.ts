/**
 * L.23 part 2's proof: what a session on one instance may do on a PEER beyond tool calls, a peer on the fleet board,
 * and `cuck` driving a `cuck serve` box over the swarm. Two real local apps (each its own app folder,
 * SQLite file, certificate and launch token) in this process, on loopback addresses as their chosen interface; A
 * pairs with B and B with A (each by the other's one-time code), so each is one of the other's machines.
 *
 *  - At B's default ceiling (Sandbox) a sandboxed session on B runs, but a terminal and a port forward are refused
 *    because the ceiling is below Direct (MUTANT: the terminal served at Sandbox).
 *  - With B's ceiling for A at Direct: a terminal on B (a shell in the session's folder, its output streamed back) and
 *    a port forward to a service on B's loopback (bytes both ways); a port nothing listens on is refused as such.
 *  - Sync and collect: a branch of A's repository is cloned into a folder on B (the bundle fetched from A's own gateway,
 *    pinned to A's certificate), work committed there comes back to A's branch.
 *  - The fleet board on A lists B (online, its name).
 *  - `cuck serve status --peer Bravo` and `cuck serve machines --peer Bravo` against A's engine read B's status and
 *    B's machines (Alpha) over the swarm; an unknown box is refused.
 *  - Negative control: a key B never paired is refused at B's peer socket (`unknown_machine`), and a code B never made
 *    pairs nobody.
 *
 * Mutant (./verify-swarm-peer-mutants.sh): terminal-at-sandbox.
 */
import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, realpathSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:net';
import { tmpdir, type NetworkInterfaceInfo } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FleetData, SwarmPairingCode, SwarmRemoteStatus, SwarmStatus } from '../../../src/api/contract/index.ts';
import { FIXTURE_FOLDER } from '../../../tests/fixtures/brands/project-folder.ts';
import cliPackage from '../../../packages/cli/package.json' with { type: 'json' };
import { runSubcommand, type SubcommandIo } from '../../../packages/cli/src/commands/serve/subcommands.ts';
import { findEngineTree } from '../../../packages/cli/src/engine/open.ts';
import { dial } from '../../../packages/cli/src/worker/connection.ts';
import { newIdentity } from '../../../packages/cli/src/worker/identity.ts';
import { normalizePin } from '../../../packages/cli/src/worker/pin.ts';
import { parseConfig } from '../../../runner/src/config.ts';
import { HostExecEngine } from '../../../runner/src/worker-mode/host-engine.ts';
import { WorkerRunner } from '../../../runner/src/worker-mode/index.ts';
import { writeAttach } from '../../core/app-folder/attach.ts';
import type { RawInterfaces } from '../../core/lan/network.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_USER_ID } from '../auth/local.ts';
import { localGitRunner } from '../git/runner.ts';
import { CuckGitService } from '../git/service.ts';
import { LOCAL_MODULES } from '../index.ts';
import { createLanModule } from '../lan/module.ts';
import { until, workerReport } from '../machines/fixture.ts';
import type { LeasedHost } from '../machines/leases.ts';
import { machineSyncOf, machinesOf } from '../machines/module.ts';
import { openLeasePort } from '../machines/port.ts';
import { openWorkerTerminal } from '../machines/terminal.ts';
import { peerConnectUrl } from './links.ts';
import { createSwarmModule } from './module.ts';

const PROJECT = '2c3d4e5f-6071-4b8c-9d0e-1f2a3b4c5d6e';
const PORT = 40_000 + Math.floor(Math.random() * 20_000);
const ME = { userId: LOCAL_USER_ID, serverAdmin: false };
const LANE = 'lane/peer';
const IDENTITY = {
  GIT_AUTHOR_NAME: 'Peer',
  GIT_AUTHOR_EMAIL: 'peer@example.com',
  GIT_COMMITTER_NAME: 'Peer',
  GIT_COMMITTER_EMAIL: 'peer@example.com',
};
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
}

const apps: App[] = [];
const scratch: string[] = [];

async function startApp(name: string, address: string, mac: string): Promise<App> {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), `cc-peer-${name}-`)));
  scratch.push(root);
  const folder = path.join(root, 'server', PROJECT);
  mkdirSync(folder, { recursive: true });
  const uid = process.getuid?.() ?? 1000;
  const runner = new WorkerRunner({
    config: parseConfig({
      runnerId: `peer-runner-${name.toLowerCase()}`,
      hubUrl: 'ws://127.0.0.1:1/unused',
      socketPath: '/nonexistent.sock',
      projectRoot: root,
      sandboxUid: uid,
      sandboxGid: uid,
      images: { base: `alpine@sha256:${'4'.repeat(64)}` },
      profiles: { small: { image: 'base', memoryMiB: 256, cpus: 1, pids: 128, tmpMiB: 16 } },
      idleStopSeconds: 60,
    }),
    engine: new HostExecEngine(),
    realRoot: root,
  });
  const raw: RawInterfaces = { 'eth-swarm': [iface(address, mac)] };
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
    port: bound.port,
    token,
    root,
    folder,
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
const swarm = async (app: App): Promise<SwarmStatus> => (await api(app, 'GET', '/v1/swarm')).body as SwarmStatus;
const seenBy = async (app: App, other: App) =>
  (await swarm(app)).instances.find((instance) => instance.name === other.name);
const machines = (app: App) => {
  const found = machinesOf(app.t.built.services);
  if (found === undefined) throw new Error('no machines module');
  return found;
};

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

const lease = (app: App, machineId: string, level: 'sandbox' | 'direct', root: string): Promise<LeasedHost> =>
  machines(app).startLease(ME, {
    machineId,
    level,
    purpose: 'verify a peer',
    root,
    mode: 'acceptEdits',
    onPermission: () => Promise.resolve('allow_once'),
  });

/** A loopback port nothing listens on (bound, then closed). */
async function freePort(): Promise<number> {
  const probe = createServer();
  await new Promise<void>((resolve) => {
    probe.listen(0, '127.0.0.1', resolve);
  });
  const address = probe.address();
  await new Promise<void>((resolve) => {
    probe.close(() => {
      resolve();
    });
  });
  return typeof address === 'object' && address !== null ? address.port : 1;
}

function capture(env: Record<string, string | undefined>): { io: SubcommandIo; out: () => string; err: () => string } {
  let out = '';
  let err = '';
  const io: SubcommandIo = {
    env,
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

describe('a peer serves terminals, ports and sync; the fleet board and cuck reach it (L.23)', () => {
  let a: App;
  let b: App;
  let machineOfB = '';
  let peerOfA = '';
  let echo: Server;
  let echoPort = 0;

  beforeAll(async () => {
    echo = createServer((socket) => {
      socket.on('data', (chunk: Buffer) => {
        socket.write(`pong:${chunk.toString('utf8')}`);
      });
    });
    await new Promise<void>((resolve) => {
      echo.listen(0, '127.0.0.1', resolve);
    });
    const address = echo.address();
    echoPort = typeof address === 'object' && address !== null ? address.port : 0;
    a = await startApp('Alpha', '127.0.0.21', 'a4:bb:6d:00:00:21');
    b = await startApp('Bravo', '127.0.0.22', 'a4:bb:6d:00:00:22');
    machineOfB = await pairWith(a, b);
    // B uses A too, so B has a machine of its own for `cuck serve machines --peer Bravo` to list.
    await pairWith(b, a);
    peerOfA = (await swarm(b)).peers.find((peer) => peer.name === 'Alpha')?.peerId ?? '';
  }, 90_000);

  afterAll(async () => {
    for (const app of apps.reverse()) {
      await app.t.close().catch(() => undefined);
      app.runner.close();
    }
    await new Promise<void>((resolve) => {
      echo.close(() => {
        resolve();
      });
    });
    for (const dir of scratch) rmSync(dir, { recursive: true, force: true });
  });

  it('at B’s Sandbox ceiling a sandboxed session runs, but a terminal and a port forward are refused', async () => {
    const boxed = await lease(a, machineOfB, 'sandbox', b.folder);
    expect(await boxed.call({ id: 's1', tool: 'cmd.run', input: { command: 'echo boxed > boxed.txt' } })).toMatchObject(
      {
        ok: true,
      },
    );
    expect(readFileSync(path.join(b.folder, 'boxed.txt'), 'utf8')).toBe('boxed\n');
    const sink = { data: () => undefined, exit: () => undefined };
    await expect(
      openWorkerTerminal(machines(a), boxed.lease.id, LOCAL_USER_ID, { cols: 80, rows: 24 }, sink),
    ).rejects.toThrow(/A terminal needs Direct/);
    const port = openLeasePort(machines(a), boxed.lease.id, echoPort);
    const ended = await new Promise<string>((resolve) => {
      port.once('error', (error: Error) => {
        resolve(error.message);
      });
      port.once('close', () => {
        resolve('closed');
      });
      port.write('ping');
    });
    expect(ended).toMatch(/A port forward needs Direct/);
    await machines(a).endLease(boxed.lease.id, ME);
  });

  it('at Direct: a terminal on B and a port forward to B’s loopback', async () => {
    expect((await api(a, 'PATCH', `/v1/machines/${machineOfB}`, { ceiling: 'direct' })).status).toBe(200);
    expect((await api(b, 'PATCH', `/v1/swarm/peers/${peerOfA}`, { ceiling: 'direct' })).status).toBe(200);
    const direct = await lease(a, machineOfB, 'direct', b.folder);

    let output = '';
    const terminal = await openWorkerTerminal(
      machines(a),
      direct.lease.id,
      LOCAL_USER_ID,
      { cols: 80, rows: 24 },
      {
        data: (chunk) => {
          output += chunk;
        },
        exit: () => undefined,
      },
    );
    await terminal.input('echo peer-$((20+22)) && pwd\r');
    await until(() => output.includes('peer-42'), 'the terminal on B to answer', 15_000);
    expect(output).toContain(b.folder);
    await terminal.close();

    const port = openLeasePort(machines(a), direct.lease.id, echoPort);
    const answer = await new Promise<string>((resolve, reject) => {
      port.once('data', (chunk: Buffer) => {
        resolve(chunk.toString('utf8'));
      });
      port.once('error', reject);
      port.write('ping');
    });
    expect(answer).toBe('pong:ping');
    port.destroy();

    // A port nothing listens on says so, and the link stays up.
    const silent = await freePort();
    const nothing = openLeasePort(machines(a), direct.lease.id, silent);
    const refused = await new Promise<string>((resolve) => {
      nothing.once('error', (error: Error) => {
        resolve(error.message);
      });
      nothing.write('x');
    });
    expect(refused).toMatch(new RegExp(`nothing answers on port ${String(silent)}`));
    expect(machines(a).isConnected(machineOfB)).toBe(true);
    await machines(a).endLease(direct.lease.id, ME);
  });

  it('sync and collect: A’s branch is cloned into a folder on B, and B’s commit comes back', async () => {
    const repoDir = realpathSync(mkdtempSync(path.join(tmpdir(), 'cc-peer-repo-')));
    scratch.push(repoDir);
    git(repoDir, 'init', '-q', '-b', 'main');
    writeFileSync(path.join(repoDir, 'README.md'), '# project\n');
    git(repoDir, 'add', '-A');
    git(repoDir, 'commit', '-qm', 'chore: start');
    git(repoDir, 'checkout', '-qb', LANE);
    writeFileSync(path.join(repoDir, 'docs.md'), 'lane work\n');
    git(repoDir, 'add', '-A');
    git(repoDir, 'commit', '-qm', 'docs: the lane starts');
    const head = git(repoDir, 'rev-parse', 'HEAD');
    git(repoDir, 'checkout', '-q', 'main');
    const service = new CuckGitService({
      runner: localGitRunner({ env: { PATH: process.env['PATH'] ?? '', HOME: repoDir } }),
      repoRoot: repoDir,
      worktreesDir: path.join(repoDir, FIXTURE_FOLDER, 'worktrees'),
      person: null,
      runHooks: false,
    });
    const folder = path.join(b.root, 'server', randomUUID());
    mkdirSync(folder, { recursive: true });
    const host = await lease(a, machineOfB, 'direct', folder);
    const sync = machineSyncOf(a.t.built.services);
    if (sync === undefined) throw new Error('no machine sync');
    expect(await sync.sync(ME, host.lease.id, { git: service, branch: LANE })).toEqual({ head });
    expect(git(folder, 'rev-parse', 'HEAD')).toBe(head);
    expect(readFileSync(path.join(folder, 'docs.md'), 'utf8')).toBe('lane work\n');

    writeFileSync(path.join(folder, 'notes.md'), 'from the peer\n');
    git(folder, 'add', 'notes.md');
    git(folder, 'commit', '-qm', 'docs: notes from the peer');
    const peerHead = git(folder, 'rev-parse', 'HEAD');
    const collected = await sync.collect(ME, host.lease.id, { git: service, branch: LANE, base: head });
    expect(collected).toEqual({ head: peerHead, commits: [peerHead] });
    expect(git(repoDir, 'show', `${LANE}:notes.md`)).toBe('from the peer');
    await machines(a).endLease(host.lease.id, ME);
  });

  it('the fleet board on A lists B', async () => {
    const board = await api(a, 'GET', '/v1/fleet');
    expect(board.status).toBe(200);
    const card = (board.body as FleetData).machines.find((machine) => machine.id === machineOfB);
    expect(card).toMatchObject({ label: 'Bravo', online: true, isHub: false });
  });

  it('cuck drives the box: status and machines of B, read through A’s engine over the swarm', async () => {
    const dir = realpathSync(mkdtempSync(path.join(tmpdir(), 'cc-peer-folder-')));
    scratch.push(dir);
    const env = { ...process.env };
    const version = (await findEngineTree(env))?.version ?? cliPackage.version;
    await writeAttach(dir, {
      v: 1,
      port: a.port,
      token: a.token,
      pid: process.pid,
      instance: 'verify-swarm-peer',
      version,
      modules: [],
    });
    const status = capture(env);
    expect(await runSubcommand('status', ['--peer', 'Bravo', '--json'], status.io, { dir })).toBe(0);
    const remote = JSON.parse(status.out()) as SwarmRemoteStatus;
    expect(remote.name).toBe('Bravo');
    expect(remote.gateway).toMatchObject({ acceptWorkers: true, running: true });
    expect(remote.gateway.url).toMatch(/^https:\/\/127\.0\.0\.22:\d+$/);
    // What B says of itself is what B's own engine answers there.
    const own = (await api(b, 'GET', '/v1/machines')).body as { machines: { id: string }[] };
    expect(remote.machines.map((m) => m.id)).toEqual(own.machines.map((m) => m.id));

    const text = capture(env);
    expect(await runSubcommand('status', ['--peer', 'Bravo'], text.io, { dir })).toBe(0);
    expect(text.out()).toContain('Bravo (');
    expect(text.out()).toContain('read over the LAN swarm');

    const listed = capture(env);
    expect(await runSubcommand('machines', ['--peer', 'Bravo'], listed.io, { dir })).toBe(0);
    expect(listed.out()).toContain('Alpha');
    expect(listed.out()).toContain('online');

    await expect(runSubcommand('status', ['--peer', 'Nobody'], capture(env).io, { dir })).rejects.toThrow(/no box/);
    await expect(runSubcommand('pair', ['--peer', 'Bravo'], capture(env).io, { dir })).rejects.toThrow(
      /only status, machines, ceiling and accept-workers/,
    );
  });

  it('negative control: a key B never paired is refused, and a code B never made pairs nobody', async () => {
    const bravo = await seenBy(a, b);
    const fingerprint = bravo?.fingerprint ?? '';
    const pin = normalizePin(fingerprint) ?? '';
    const stranger = await newIdentity(bravo?.url ?? '');
    await expect(
      dial({
        url: peerConnectUrl(bravo?.url ?? ''),
        identity: { stored: { ...stranger.stored, machineId: 'p_000000000000strangr' }, sign: stranger.sign },
        report: workerReport(),
        pin,
      }),
    ).rejects.toMatchObject({ reason: 'unknown_machine' });
    await expect(
      dial({
        url: peerConnectUrl(bravo?.url ?? ''),
        identity: stranger,
        report: workerReport(),
        pairingCode: 'ABCDEFGH',
        pin,
      }),
    ).rejects.toMatchObject({ reason: 'bad_code' });
    // B lists no new peer, and A's own link is untouched.
    expect(machines(a).isConnected(machineOfB)).toBe(true);
    expect((await swarm(b)).peers.map((peer) => peer.name).sort()).toEqual(['Alpha']);
  });
});
