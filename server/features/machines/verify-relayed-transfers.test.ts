/**
 * verify-relayed-transfers (L.20, cc232: the app remains). The real local engine as server/main.ts starts it, linked to
 * a stand-in hub that speaks 2.1 (../app-link/testing/stand-in-hub.ts) and relays `toolHost` frames, numbered and
 * checked (≤ 64 KiB, in order: `checkToolHostFrame`), to an agent that is the real worker code (WorkerSide, the Node
 * tool host, the worker's own sync and lane handlers: ./testing/stand-in-agents.ts). Every byte of a bundle rides
 * those frames (tool-host 1.3 transfer in frames): the agent has no road to this app's HTTPS.
 *
 *   §1  a relayed lease SYNCS a folder: the agent's folder becomes a clone of the hub's branch, every file
 *       byte-identical (a 300 KiB binary among them, so the bundle crosses many chunks), none refused by the relay
 *   §2  it COLLECTS the agent's commit back: the hub's branch moves to it, the file byte-identical; audited
 *   §3  a LANE is placed on it (cloned in frames) and PUSHED back (in frames), byte-identical
 *   §4  negative control: an agent without the transfer handlers refuses the order by name, never hangs
 *   §5  an interactive terminal over the agent's SSH in a Full lease (`lease.term.*`): opened at a size, echoes what
 *       it is sent, resized, exits with its status; the lease ends with it; a hub that did not agree
 *       `leaseTerminals` opens none (negative control)
 *   §6  `businessId` on the agent's row survives a relaunch with the hub silent, and the next offer refreshes it
 */
import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  AppLinkCapability,
  AppLinkHubMachine,
  AppLinkLeaseFrame,
  AppLinkLeaseOpen,
} from '../../../packages/sdk/src/hub/app-link/index.ts';
import type { AppLinkStatus, MachineEntry, MachinesData } from '../../../src/api/contract/index.ts';
import { FIXTURE_FOLDER } from '../../../tests/fixtures/brands/project-folder.ts';
import { loadConfig } from '../../core/config.ts';
import { startServer, type RunningServer } from '../../core/server.ts';
import { appLinkSeams, resetAppLinkSeams } from '../app-link/seams.ts';
import { StandInHub } from '../app-link/testing/stand-in-hub.ts';
import { LOCAL_USER_ID } from '../auth/local.ts';
import { CoordinationService } from '../coordination/service.ts';
import { localGitRunner } from '../git/runner.ts';
import { CuckGitService } from '../git/service.ts';
import { LOCAL_MODULES } from '../index.ts';
import { LaneService } from '../lanes/service.ts';
import { MemoryLaneStore } from '../lanes/store.ts';
import { hubMachineId } from './hub-agents.ts';
import { laneFolder } from './lanes-on-workers.ts';
import { toolAudit, type LeasedHost } from './leases.ts';
import { hubAgentsOf, lanesOnWorkersOf, machineSyncOf, machinesOf } from './module.ts';
import type { MachinesTables } from './repo.ts';
import { MachineRefusal } from './service.ts';
import { StandInAgents } from './testing/stand-in-agents.ts';

const TOKEN = randomBytes(24).toString('hex');
const IDENTITY = {
  GIT_AUTHOR_NAME: 'Hub',
  GIT_AUTHOR_EMAIL: 'hub@example.com',
  GIT_COMMITTER_NAME: 'Hub',
  GIT_COMMITTER_EMAIL: 'hub@example.com',
};
const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, ...IDENTITY } }).trim();
const gitBytes = (cwd: string, ...args: string[]): Buffer =>
  execFileSync('git', args, { cwd, env: { ...process.env, ...IDENTITY } });
const COMMIT = '-c user.name=Agent -c user.email=agent@example.com -c commit.gpgsign=false';
const CAPABILITIES: readonly AppLinkCapability[] = [
  'projects',
  'sessions',
  'machines',
  'rows',
  'transfers',
  'api',
  'events',
  'hubMachines',
  'leases',
  'leaseTerminals',
];

async function until(what: string, check: () => boolean | Promise<boolean>, timeoutMs = 15_000): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (await check()) return;
    await new Promise((done) => setTimeout(done, 25));
  }
  throw new Error(`timed out waiting for: ${what}`);
}

describe('verify-relayed-transfers (L.20: sync, collect, lanes and terminals over a relayed lease)', () => {
  let dir: string;
  let hub: StandInHub;
  let server: RunningServer;
  let agents: StandInAgents;
  let config: ReturnType<typeof loadConfig>;
  let agentRoot: string;
  let plainRoot: string;
  let repo: { dir: string; git: CuckGitService; lanes: LaneService };
  const leases: LeasedHost[] = [];
  const A = 'agent-relay-xfer';
  const P = 'agent-relay-plain';
  const idA = hubMachineId(A);
  const idP = hubMachineId(P);
  const holder = { userId: LOCAL_USER_ID, serverAdmin: false };
  const binary = randomBytes(300 * 1024);

  const offer = (businessId: string): AppLinkHubMachine[] => [
    {
      agentId: A,
      name: 'Relayed agent',
      platform: 'linux',
      online: true,
      maxLevel: 'full',
      routes: ['relay', 'ssh'],
      fingerprint: 'a'.repeat(64),
      sandboxes: false,
      businessId,
    },
    {
      agentId: P,
      name: 'Relayed agent without sync',
      platform: 'linux',
      online: true,
      maxLevel: 'full',
      routes: ['relay'],
      fingerprint: 'b'.repeat(64),
      sandboxes: false,
    },
  ];

  const policy = (open: AppLinkLeaseOpen): AppLinkLeaseFrame => ({
    type: 'lease',
    leaseId: open.leaseId,
    status: 'granted',
    level: open.level,
    route: 'relay',
  });

  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- a JSON reply's type is the caller's to assert
  async function local<T>(method: string, path: string, body?: unknown): Promise<{ status: number; json: T }> {
    const res = await fetch(`${server.url}${path}`, {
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
  const list = async () => (await local<MachinesData>('GET', '/v1/machines')).json.machines;
  const services = () => server.built.services;
  const machines = () => {
    const found = machinesOf(services());
    if (found === undefined) throw new Error('no machines module');
    return found;
  };
  const db = () => services().db.$extendTables<MachinesTables>();

  async function lease(machineId: string, root: string): Promise<LeasedHost> {
    const host = await machines().startLease(holder, {
      machineId,
      level: 'direct',
      purpose: 'verify relayed transfers',
      root,
      mode: 'acceptEdits',
      onPermission: () => Promise.resolve('allow_once'),
    });
    leases.push(host);
    return host;
  }

  async function run(host: LeasedHost, command: string): Promise<string> {
    const result = await host.call({ id: randomUUID(), tool: 'cmd.run', input: { command } });
    if (!result.ok) throw new Error(`cmd.run refused: ${JSON.stringify(result.error)}`);
    const output = result.output as { exitCode: number | null; stdout: string; stderr: string };
    if (output.exitCode !== 0) throw new Error(`${command}: ${output.stderr}`);
    return output.stdout.trim();
  }

  async function boot(): Promise<void> {
    server = await startServer(config, LOCAL_MODULES);
  }

  beforeAll(async () => {
    Object.assign(process.env, IDENTITY);
    dir = await realpath(await mkdtemp(join(tmpdir(), 'verify-relayed-transfers-')));
    appLinkSeams.reconnectDelayMs = () => 40;
    hub = new StandInHub({ apiVersion: '2.1', heartbeatMs: 1000, capabilities: CAPABILITIES });
    hub.leasePolicy = policy;
    await hub.start();
    config = loadConfig({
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
      WORKER_GATEWAY_BIND: '127.0.0.1',
      WORKER_GATEWAY_PORT: '0',
      LOCAL_SANDBOX: 'off',
    });
    await boot();
    agentRoot = join(dir, 'agent');
    plainRoot = join(dir, 'plain');
    await mkdir(agentRoot, { recursive: true });
    await mkdir(plainRoot, { recursive: true });
    agents = new StandInAgents(hub, () => server.url, [
      { agentId: A, root: agentRoot, fingerprint: 'a'.repeat(64), runner: null, dataFolder: FIXTURE_FOLDER },
      { agentId: P, root: plainRoot, fingerprint: 'b'.repeat(64), runner: null },
    ]);
    // The hub's own repository: a text file and a binary large enough to cross many 32 KiB chunks.
    const repoDir = await realpath(await mkdtemp(join(tmpdir(), 'verify-relayed-repo-')));
    git(repoDir, 'init', '-q', '-b', 'main');
    await writeFile(join(repoDir, 'README.md'), '# relayed\n');
    await writeFile(join(repoDir, 'blob.bin'), binary);
    git(repoDir, 'add', '-A');
    git(repoDir, 'commit', '-qm', 'chore: start');
    // `main` moves only through the merge queue: the session works on a branch of its own.
    git(repoDir, 'branch', 'work/relayed');
    const service = new CuckGitService({
      runner: localGitRunner({ env: { PATH: process.env['PATH'] ?? '', HOME: repoDir, ...IDENTITY } }),
      repoRoot: repoDir,
      worktreesDir: join(repoDir, FIXTURE_FOLDER, 'worktrees'),
      person: null,
      runHooks: false,
    });
    const coordination = new CoordinationService({ visibility: { canSee: () => Promise.resolve(false) } });
    repo = {
      dir: repoDir,
      git: service,
      lanes: new LaneService({ store: new MemoryLaneStore(), git: service, coordination }),
    };

    const paired = await local<AppLinkStatus>('POST', '/v1/app-link/pair', { hubUrl: hub.url, code: hub.issueCode() });
    expect(paired.status, JSON.stringify(paired.json)).toBe(200);
    await until(
      'connected',
      async () => (await local<AppLinkStatus>('GET', '/v1/app-link')).json.state === 'connected',
    );
    hub.offerMachines(offer('biz-first'));
    await until('the agents to appear', async () => (await list()).filter((m) => m.hub !== undefined).length === 2);
    for (const id of [idA, idP])
      expect((await local<MachineEntry>('PATCH', `/v1/machines/${id}`, { ceiling: 'full' })).status).toBe(200);
  }, 120_000);

  afterAll(async () => {
    resetAppLinkSeams();
    for (const host of leases)
      await machines()
        .endLease(host.lease.id, holder, 'done')
        .catch(() => undefined);
    await agents.close();
    await server.stop();
    await hub.stop();
    await rm(dir, { recursive: true, force: true });
    await rm(repo.dir, { recursive: true, force: true });
  }, 60_000);

  let synced: { host: LeasedHost; folder: string; head: string };

  it('§1 a relayed lease syncs a folder: a clone of the branch, every file byte-identical, in frames', async () => {
    const folder = join(agentRoot, 'synced');
    await mkdir(folder);
    const host = await lease(idA, folder);
    expect(machines().roadOfLease(host.lease.id)).toBe('relay');
    const sync = machineSyncOf(services());
    if (sync === undefined) throw new Error('no sync');
    const upBefore = hub.relayed.up;
    const { head } = await sync.sync(holder, host.lease.id, { git: repo.git, branch: 'work/relayed' });
    expect(head).toBe(git(repo.dir, 'rev-parse', 'work/relayed'));
    expect(git(folder, 'rev-parse', 'HEAD')).toBe(head);
    expect(await readFile(join(folder, 'blob.bin'))).toEqual(binary);
    expect(await readFile(join(folder, 'README.md'), 'utf8')).toBe('# relayed\n');
    // The bundle crossed as many relayed frames, every one checked by the hub (≤ 64 KiB, in order): none refused.
    expect(hub.relayed.up - upBefore).toBeGreaterThan(9);
    expect(hub.relayRefusals).toEqual([]);
    // No bundle is left in the agent's data folder.
    expect(git(folder, 'status', '--porcelain', '--ignored')).not.toContain('.bundle');
    synced = { host, folder, head };
  }, 60_000);

  it('§2 it collects the agent’s commit back: the hub’s branch moves to it, byte-identical; audited', async () => {
    const { host, folder, head } = synced;
    const change = randomBytes(80 * 1024);
    await writeFile(join(folder, 'result.bin'), change);
    await run(host, `git ${COMMIT} add result.bin && git ${COMMIT} commit -qm 'feat: a result from the agent'`);
    const agentHead = git(folder, 'rev-parse', 'HEAD');
    const sync = machineSyncOf(services());
    if (sync === undefined) throw new Error('no sync');
    const collected = await sync.collect(holder, host.lease.id, { git: repo.git, branch: 'work/relayed', base: head });
    expect(collected).toEqual({ head: agentHead, commits: [agentHead] });
    expect(git(repo.dir, 'rev-parse', 'work/relayed')).toBe(agentHead);
    expect(gitBytes(repo.dir, 'show', 'work/relayed:result.bin')).toEqual(change);
    expect(hub.relayRefusals).toEqual([]);
    expect((await toolAudit(db(), host.lease.id)).map((row) => [row.tool, row.ok])).toEqual(
      expect.arrayContaining([
        ['sync.clone', true],
        ['sync.collect', true],
      ]),
    );
  }, 60_000);

  it('§3 a lane is placed on it and pushed back, both in frames, byte-identical', async () => {
    const onWorkers = lanesOnWorkersOf(services());
    if (onWorkers === undefined) throw new Error('no lanes on workers');
    const folder = join(agentRoot, 'lanes-session');
    await mkdir(folder);
    const host = await lease(idA, folder);
    const { lane } = await repo.lanes.open({
      projectId: 'p1',
      title: 'lane/relayed',
      branch: 'lane/relayed',
      claims: [],
      mode: 'acceptEdits',
      workers: [],
      openedBy: null,
      placement: 'worker',
    });
    const placed = await onWorkers.place(holder, host.lease.id, repo.lanes, lane.id);
    expect(placed.tree).toEqual({ path: laneFolder(lane.id), machineId: idA, leaseId: host.lease.id });
    const tree = join(folder, FIXTURE_FOLDER, 'lanes', laneFolder(lane.id));
    expect(git(tree, 'rev-parse', 'HEAD')).toBe(lane.baseCommit);
    expect(await readFile(join(tree, 'blob.bin'))).toEqual(await readFile(join(repo.dir, 'blob.bin')));
    const notes = randomBytes(40 * 1024);
    await writeFile(join(tree, 'lane.bin'), notes);
    await run(
      host,
      `git -C ${FIXTURE_FOLDER}/lanes/${laneFolder(lane.id)} ${COMMIT} add lane.bin && ` +
        `git -C ${FIXTURE_FOLDER}/lanes/${laneFolder(lane.id)} ${COMMIT} commit -qm 'docs: from the relayed lane'`,
    );
    const laneHead = git(tree, 'rev-parse', 'HEAD');
    const pushed = await onWorkers.push(holder, host.lease.id, repo.lanes, lane.id);
    expect(pushed).toEqual({ head: laneHead, commits: [laneHead] });
    expect(gitBytes(repo.dir, 'show', 'lane/relayed:lane.bin')).toEqual(notes);
    expect(hub.relayRefusals).toEqual([]);
    expect(
      (await toolAudit(db(), host.lease.id))
        .map((row) => [row.tool, row.ok])
        .filter(([tool]) => String(tool).startsWith('lane.')),
    ).toEqual([
      ['lane.clone', true],
      ['lane.push', true],
    ]);
  }, 60_000);

  it('§4 negative control: an agent without the transfer handlers refuses the order by name, never hangs', async () => {
    const folder = join(plainRoot, 'unsynced');
    await mkdir(folder);
    const host = await lease(idP, folder);
    const sync = machineSyncOf(services());
    if (sync === undefined) throw new Error('no sync');
    await expect(sync.sync(holder, host.lease.id, { git: repo.git, branch: 'main' })).rejects.toThrow(
      /this worker does not sync/,
    );
    await expect(readFile(join(folder, 'blob.bin'))).rejects.toThrow();
  }, 60_000);

  it('§5 an interactive terminal over the agent’s SSH in a Full lease: open, echo, resize, exit status', async () => {
    const resized: [number, number][] = [];
    hub.onTerminal = (open, io) => {
      io.output(new TextEncoder().encode(`ready ${String(open.cols)}x${String(open.rows)}\r\n`));
      let line = '';
      return {
        input: (bytes) => {
          const text = new TextDecoder().decode(bytes);
          io.output(bytes);
          line += text;
          const exit = /exit (\d+)\n/.exec(line);
          if (exit !== null) io.exit(Number(exit[1]), null, 'exited');
        },
        resize: (cols, rows) => {
          resized.push([cols, rows]);
          io.output(new TextEncoder().encode(`resized ${String(cols)}x${String(rows)}\r\n`));
        },
        close: () => {
          io.exit(null, 'SIGHUP', 'closed');
        },
      };
    };
    const agentsHub = hubAgentsOf(services());
    if (agentsHub === undefined) throw new Error('no hub agents');
    const leaseId = randomUUID();
    const terminal = await agentsHub.terminal({ leaseId, machineId: idA, cols: 80, rows: 24 });
    let seen = '';
    terminal.onOutput((bytes) => {
      seen += new TextDecoder().decode(bytes);
    });
    await until('the prompt', () => seen.includes('ready 80x24'));
    expect(hub.leaseOpens.find((open) => open.leaseId === leaseId)).toMatchObject({ agentId: A, level: 'full' });
    // Larger than one 16 KiB chunk: it goes up as numbered pieces, every one accepted by the hub.
    const big = 'x'.repeat(40 * 1024);
    await terminal.input(`hello ${big}\n`);
    await until('the echo', () => seen.includes(`hello ${big}`));
    await terminal.resize(120, 40);
    await until('the resize', () => seen.includes('resized 120x40'));
    expect(resized).toEqual([[120, 40]]);
    await terminal.input('exit 3\n');
    expect(await terminal.exited).toEqual({ exitCode: 3, exitSignal: null, reason: 'exited' });
    expect(hub.termItems.every((entry) => entry.refused === null)).toBe(true);
    expect(hub.termItems.filter((entry) => entry.item.type === 'lease.term.input').length).toBeGreaterThan(2);
    await until('the lease to close with it', () => hub.leaseCloses.some((close) => close.leaseId === leaseId));

    // The kill switch's road: the hub closing the lease ends its terminal here.
    const second = await agentsHub.terminal({ leaseId: randomUUID(), machineId: idA, cols: 80, rows: 24 });
    hub.closeLease(second.leaseId, 'killed-at-hub');
    expect((await second.exited).reason).toBe('lease-closed');

    // Negative control: no SSH road offered (the plain agent), and a hub that did not agree `leaseTerminals`.
    const refusal = async (work: () => Promise<unknown>) =>
      work().then(
        () => 'none',
        (error: unknown) => (error instanceof MachineRefusal ? error.code : String(error)),
      );
    expect(await refusal(() => agentsHub.terminal({ leaseId: randomUUID(), machineId: idP, cols: 80, rows: 24 }))).toBe(
      'unsupported',
    );
    agentsHub.connect(
      () => Promise.resolve(),
      CAPABILITIES.filter((capability) => capability !== 'leaseTerminals'),
    );
    const opens = hub.leaseOpens.length;
    expect(await refusal(() => agentsHub.terminal({ leaseId: randomUUID(), machineId: idA, cols: 80, rows: 24 }))).toBe(
      'unsupported',
    );
    expect(hub.leaseOpens.length).toBe(opens);
  }, 60_000);

  it('§6 businessId survives a relaunch with the hub silent; the next offer refreshes it', async () => {
    const before = (await list()).find((machine) => machine.id === idA);
    expect(before?.hub?.businessId).toBe('biz-first');
    for (const host of leases.splice(0))
      await machines()
        .endLease(host.lease.id, holder, 'done')
        .catch(() => undefined);
    await agents.close();
    const port = Number(new URL(hub.url).port);
    await hub.stop();
    await server.stop();
    await boot();
    const after = (await list()).find((machine) => machine.id === idA);
    expect(after?.online).toBe(false);
    expect(after?.hub?.businessId).toBe('biz-first');
    expect(hubAgentsOf(services())?.entry(idA)?.businessId).toBe('biz-first');
    // The hub speaks again with another organization: the row follows it.
    await hub.start(port);
    await until(
      'reconnected',
      async () => (await local<AppLinkStatus>('GET', '/v1/app-link')).json.state === 'connected',
      30_000,
    );
    hub.offerMachines(offer('biz-moved'));
    await until(
      'the new organization',
      async () => (await list()).find((m) => m.id === idA)?.hub?.businessId === 'biz-moved',
    );
    const row = await db()
      .selectFrom('machine_hub_agents')
      .select('business_id')
      .where('agent_id', '=', A)
      .executeTakeFirst();
    expect(row?.business_id).toBe('biz-moved');
  }, 120_000);
});
