/**
 * verify-machines: lanes on workers (A3.13), end to end — the real server on a port and Postgres, a paired worker
 * (in process, or with CC_REMOTE_WORKER=$RIG_SCRATCH the real one-file command line on the disposable VM, dialling
 * through an SSH reverse tunnel), real git on both ends. A lane placed on a lease's worker is cloned there, the
 * session edits and commits in it, the branch is pushed back through the hub's git service and the lanes view shows
 * it on that machine, ahead of its base. A lane cannot push another lane's branch: not through a lease that does not
 * hold it (the hub refuses), and not by naming another branch from its own folder (the worker refuses).
 */
import { FIXTURE_FOLDER } from '../../../tests/fixtures/brands/project-folder.ts';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { WorkerSide } from '../../../packages/tool-host/src/wire/worker.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { CoordinationService } from '../coordination/service.ts';
import { localGitRunner } from '../git/runner.ts';
import { CuckGitService } from '../git/service.ts';
import { LaneService } from '../lanes/service.ts';
import { MemoryLaneStore } from '../lanes/store.ts';
import { enableForOwner, ownerOf, pairedWorker as pair, REMOTE, type Fixture } from './fixture.ts';
import { laneFolder, type LanesOnWorkers } from './lanes-on-workers.ts';
import { toolAudit } from './leases.ts';
import { lanesOnWorkersOf, machineSyncOf, machinesOf } from './module.ts';
import { remoteTarget, remoteWorker, type RemoteWorker } from './remote-worker.ts';
import type { MachinesTables } from './repo.ts';
import type { MachinesService } from './service.ts';
import type { MachineSync } from './sync.ts';

const IDENTITY = {
  GIT_AUTHOR_NAME: 'Hub',
  GIT_AUTHOR_EMAIL: 'hub@example.com',
  GIT_COMMITTER_NAME: 'Hub',
  GIT_COMMITTER_EMAIL: 'hub@example.com',
};
const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, ...IDENTITY } }).trim();
const target = remoteTarget();
const COMMIT_ID = '-c user.name=Worker -c user.email=worker@example.com -c commit.gpgsign=false';

const suite =
  process.platform === 'win32'
    ? (name: string, fn: () => void) => describe.skip(name, fn)
    : (name: string, fn: () => void) => describe(name, fn);
suite(`verify-machines: lanes on workers`, () => {
  let t: TestServer;
  let hub: string;
  let root: string;
  let machines: MachinesService;
  let sync: MachineSync;
  let onWorkers: LanesOnWorkers;
  const sides: WorkerSide[] = [];
  const remotes: RemoteWorker[] = [];
  const temps: string[] = [];
  const db = () => t.built.services.db.$extendTables<MachinesTables>();

  async function project() {
    const dir = await realpath(await mkdtemp(path.join(tmpdir(), 'cc-lanes-hub-')));
    temps.push(dir);
    git(dir, 'init', '-q', '-b', 'main');
    await writeFile(path.join(dir, 'README.md'), '# project\n');
    git(dir, 'add', '-A');
    git(dir, 'commit', '-qm', 'chore: start');
    const service = new CuckGitService({
      runner: localGitRunner({ env: { PATH: process.env['PATH'] ?? '', HOME: dir, ...IDENTITY } }),
      repoRoot: dir,
      worktreesDir: path.join(dir, FIXTURE_FOLDER, 'worktrees'),
      person: null,
      runHooks: false,
    });
    const coordination = new CoordinationService({ visibility: { canSee: () => Promise.resolve(false) } });
    const lanes = new LaneService({ store: new MemoryLaneStore(), git: service, coordination });
    const open = (branch: string) =>
      lanes.open({
        projectId: 'p1',
        title: branch,
        branch,
        claims: [],
        mode: 'acceptEdits',
        workers: [],
        openedBy: null,
        placement: 'worker',
      });
    return { dir, lanes, open };
  }

  /** A paired worker for a new owner (in process, or the remote one), and a function that opens a lease on it. */
  async function worker(email: string) {
    const owner = { userId: await ownerOf(t, email) };
    const actor = { userId: owner.userId, serverAdmin: false };
    let machineId: string;
    let workRoot: string;
    if (target === null) {
      ({ machineId } = await pair({ t, hub, root, machines, sides } satisfies Fixture, owner.userId, REMOTE));
      workRoot = path.join(root, 'server', randomUUID());
      await mkdir(workRoot, { recursive: true });
    } else {
      const port = (t.built.app.server.address() as AddressInfo).port;
      const remote = await remoteWorker(target, t, machines, owner.userId, port);
      remotes.push(remote);
      machineId = remote.machineId;
      workRoot = remote.root;
    }
    await enableForOwner(machines, machineId, actor);
    const lease = () =>
      machines.startLease(actor, {
        machineId,
        level: 'direct',
        purpose: 'lanes',
        root: workRoot,
        mode: 'acceptEdits',
        onPermission: () => Promise.resolve('allow_once'),
      });
    return { actor, machineId, lease };
  }

  type Host = Awaited<ReturnType<Awaited<ReturnType<typeof worker>>['lease']>>;
  const run = async (host: Host, command: string): Promise<string> => {
    const result = await host.call({ id: randomUUID(), tool: 'cmd.run', input: { command } });
    if (!result.ok) throw new Error(`cmd.run refused: ${JSON.stringify(result.error)}`);
    const value = result.output as { exitCode: number | null; stdout: string; stderr: string };
    if (value.exitCode !== 0) throw new Error(`${command}: ${value.stderr}`);
    return value.stdout.trim();
  };
  const inLane = (laneId: string, args: string) =>
    `git -C ${FIXTURE_FOLDER}/lanes/${laneFolder(laneId)} ${COMMIT_ID} ${args}`;

  beforeAll(async () => {
    Object.assign(process.env, IDENTITY);
    t = await testServer();
    await t.built.app.listen({ port: 0, host: '127.0.0.1' });
    hub = `http://127.0.0.1:${String((t.built.app.server.address() as AddressInfo).port)}`;
    root = await realpath(await mkdtemp(path.join(tmpdir(), 'cc-lanes-')));
    const service = machinesOf(t.built.services);
    const syncing = machineSyncOf(t.built.services);
    const placing = lanesOnWorkersOf(t.built.services);
    if (service === undefined || syncing === undefined || placing === undefined)
      throw new Error('the machines module is not ready');
    machines = service;
    sync = syncing;
    onWorkers = placing;
  }, 400_000);
  afterAll(async () => {
    for (const remote of remotes) remote.stop();
    for (const side of sides) await side.close();
    await t.close();
    await rm(root, { recursive: true, force: true });
    for (const dir of temps) await rm(dir, { recursive: true, force: true });
  });

  it('a lane placed on a worker clones, edits, commits and pushes its branch back; the lanes view sees it', async () => {
    const repo = await project();
    const { actor, machineId, lease } = await worker('lanes@example.com');
    const host = await lease();
    const { lane } = await repo.open('lane/worker-docs');
    expect(git(repo.dir, 'worktree', 'list')).not.toContain('lane/worker-docs'); // no hub tree for a worker lane

    const placed = await onWorkers.place(actor, host.lease.id, repo.lanes, lane.id);
    expect(placed.tree).toEqual({ path: laneFolder(lane.id), machineId, leaseId: host.lease.id });
    expect(await run(host, inLane(lane.id, 'rev-parse HEAD'))).toBe(lane.baseCommit);
    expect(await run(host, inLane(lane.id, 'branch --show-current'))).toBe('lane/worker-docs');

    const wrote = await host.call({
      id: 'w',
      tool: 'fs.write',
      input: {
        path: `${FIXTURE_FOLDER}/lanes/${laneFolder(lane.id)}/notes.md`,
        content: 'written on the worker\n',
        baseEtag: null,
      },
    });
    expect(wrote.ok).toBe(true);
    await run(host, inLane(lane.id, 'add -A && ' + inLane(lane.id, "commit -qm 'docs: notes from the worker lane'")));
    const workerHead = await run(host, inLane(lane.id, 'rev-parse HEAD'));
    expect(workerHead).not.toBe(lane.baseCommit);

    const pushed = await onWorkers.push(actor, host.lease.id, repo.lanes, lane.id);
    expect(pushed).toEqual({ head: workerHead, commits: [workerHead] });
    expect(git(repo.dir, 'rev-parse', 'lane/worker-docs')).toBe(workerHead);
    expect(git(repo.dir, 'show', 'lane/worker-docs:notes.md')).toBe('written on the worker');

    const view = (await repo.lanes.list('p1')).find((entry) => entry.id === lane.id);
    expect(view).toMatchObject({ machineId, ahead: 1, behind: 0, branch: 'lane/worker-docs' });
    expect(
      (await toolAudit(db(), host.lease.id))
        .map((row) => [row.tool, row.ok])
        .filter(([tool]) => String(tool).startsWith('lane.')),
    ).toEqual([
      ['lane.clone', true],
      ['lane.push', true],
    ]);
  }, 300_000);

  it('a lane cannot push another lane’s branch (negative control: the hub and the worker both refuse)', async () => {
    const repo = await project();
    const { actor, lease } = await worker('two-lanes@example.com');
    const [hostA, hostB] = [await lease(), await lease()];
    const { lane: a } = await repo.open('lane/a');
    const { lane: b } = await repo.open('lane/b');
    await onWorkers.place(actor, hostA.lease.id, repo.lanes, a.id);
    await onWorkers.place(actor, hostB.lease.id, repo.lanes, b.id);
    const bHead = git(repo.dir, 'rev-parse', 'lane/b');

    // B's folder has a commit; pushing it through A's lease (which shares the worker folder) is refused by the hub.
    await run(hostB, inLane(b.id, "commit -q --allow-empty -m 'chore: work in b'"));
    await expect(onWorkers.push(actor, hostA.lease.id, repo.lanes, b.id)).rejects.toMatchObject({
      code: 'forbidden',
    });
    expect(git(repo.dir, 'rev-parse', 'lane/b')).toBe(bHead);

    // A's folder grows a branch named like B's; an order for lane A naming B's branch is refused by the worker.
    await run(
      hostA,
      inLane(a.id, 'checkout -qb lane/b && ' + inLane(a.id, "commit -q --allow-empty -m 'chore: forged b'")),
    );
    const { link } = machines.liveLease(hostA.lease.id) ?? { link: null };
    if (link === null) throw new Error('no live lease');
    const forged = sync.collectFrom(
      actor,
      hostA.lease.id,
      { git: repo.lanes.git, branch: 'lane/b', base: bHead },
      'lane.push',
      (order) =>
        link.lane(hostA.lease.id, {
          type: 'lane.push',
          laneId: a.id,
          path: order.path,
          token: order.token,
          branch: 'lane/b',
          base: order.base,
          maxBytes: order.maxBytes,
        }),
    );
    await expect(forged).rejects.toThrow(/works on lane\/a; it does not push lane\/b/);
    expect(git(repo.dir, 'rev-parse', 'lane/b')).toBe(bHead);
  }, 300_000);
});
