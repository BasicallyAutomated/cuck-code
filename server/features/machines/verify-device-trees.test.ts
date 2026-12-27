/**
 * verify-device-trees (devices D1–D6): working trees on the hub and on a paired device, end to end — the real server
 * on a port, a paired worker in process (its real WorkerSide, the CLI's real tree handler, real git on both ends), a
 * canonical repository in the projects root and a separate WORKTREES_ROOT:
 *
 *  - a hub tree lands under WORKTREES_ROOT, not in the project's folder, and a lane's tree too, its record in the
 *    database (`cuck_lanes`) and its tree in the registry under the lane;
 *  - a device tree is created from a bundle, listed with its uncommitted files and commits after edits there, synced
 *    after a new commit on main, and pushed back through the collect rules;
 *  - a tree holding work is not wiped without a choice (the route answers `needs_choice`, the device refuses `dirty`);
 *  - the device goes offline, a wipe is QUEUED, it reconnects, the folder is gone and the row says wiped (audited);
 *  - a wipe cut off by a dropped connection goes back to the queue and runs on the next connect;
 *  - a save never trusts the registry's (stale) counts: files edited since the last report are saved on the wip branch
 *    before the folder goes, and a second save of the same branch takes the next free wip name;
 *  - a wipe in flight is a `running` queue row (a hub stopped mid-wipe runs it again), never started twice;
 *  - a pre-1.5 lane clone the hub adopted is not a tree the device made: its wipe is refused there, and a forged order
 *    for an id no folder carries is refused too; the folder stays;
 *  - the canonical repository cannot be wiped, even through a forged registry row naming its folder.
 *
 * Ownership (the share showing every file as another account's) is simulated in tests/node/serve-git-shim.test.ts
 * with git's own GIT_TEST_ASSUME_DIFFERENT_OWNER, which this test cannot set for the engine's git without changing
 * how every git command here runs; that test proves the shim trusts the worktrees root.
 *
 * Negative controls: ./verify-device-trees-mutants.sh (the worker skips its `cuck.tree` check; the queue drops a wipe
 * cut off by a disconnect; the hub makes its trees in the project folder again; the device wipes a dirty tree; a save
 * trusts the registry's stale counts; a wipe to a connected device is no queue row) — each must make this file fail.
 */
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FIXTURE_FOLDER } from '../../../tests/fixtures/brands/project-folder.ts';
import type {
  CodeProject,
  ProjectWorktrees,
  PushWorkingTreeResult,
  SyncWorkingTreeResult,
  WipeWorkingTreesAnswer,
  WorkingTree,
} from '../../../src/api/contract/index.ts';
import { connectUrl, dial } from '../../../packages/cli/src/worker/connection.ts';
import { hostFactory } from '../../../packages/cli/src/worker/command.ts';
import { newIdentity, type Identity } from '../../../packages/cli/src/worker/identity.ts';
import { selfReport } from '../../../packages/cli/src/worker/report.ts';
import { deviceTrees, type DeviceTrees } from '../../../packages/cli/src/worker/trees.ts';
import { treeMain } from '../../../packages/cli/src/worktrees/command.ts';
import { TREE_BASE_FRAMES, TREE_TRANSFER_FRAMES } from '../../../packages/tool-host/src/protocol/worker-trees.ts';
import { memoryJournal, WorkerSide } from '../../../packages/tool-host/src/wire/worker.ts';
import type { WorkerSocket } from '../../../packages/tool-host/src/wire/worker-mux.ts';
import type { TreeOrder } from '../../../packages/tool-host/src/wire/worker-trees.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { localPrincipal } from '../auth/local.ts';
import { openForCode } from '../code/workspace.ts';
import { laneWorkspacesOf } from '../lanes/workspace.ts';
import { enableForOwner, REMOTE, until } from './fixture.ts';
import { machinesOf, treesOf } from './module.ts';
import { createPairingCode } from './pairing.ts';
import type { MachinesTables } from './repo.ts';

const IDENTITY = {
  GIT_AUTHOR_NAME: 'Hub',
  GIT_AUTHOR_EMAIL: 'hub@example.com',
  GIT_COMMITTER_NAME: 'Hub',
  GIT_COMMITTER_EMAIL: 'hub@example.com',
};
const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, ...IDENTITY } }).trim();

const suite = process.platform === 'win32' ? describe.skip : describe;

suite('verify-device-trees: working trees on the hub and on devices, wipes and the durable queue', () => {
  let t: TestServer;
  let hub: string;
  let projectsRoot: string;
  let worktreesRoot: string;
  let treesRoot: string;
  let projectId: string;
  let repo: string;
  let machineId: string;
  let identity: Identity;
  let side: WorkerSide;
  let device: DeviceTrees;
  let socket: WorkerSocket | null = null;
  /** The worker's tree handler can be told to drop its connection on the next wipe it is sent (the cut-off case). */
  let cutNextWipe = false;
  /** …or to hold the next wipe until released (a wipe in flight); every wipe order it is sent is counted by tree. */
  let holdNextWipe = false;
  let releaseHeld: (() => void) | null = null;
  const wipeOrders: string[] = [];
  /** How many inventories the device has made (each is sent to the hub). */
  let inventories = 0;
  const temps: string[] = [];

  const report = () => ({
    ...selfReport({ tools: ['fs.read'], frames: [...TREE_BASE_FRAMES, ...TREE_TRANSFER_FRAMES] }),
    fingerprint: REMOTE,
  });
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- the caller names the answer's type (the contract's)
  const call = async <T>(method: string, url: string, body?: unknown): Promise<{ status: number; json: T }> => {
    const response = await t.request(method, url, {
      token: t.local.accessToken,
      ...(body === undefined ? {} : { body }),
    });
    return { status: response.statusCode, json: response.json<T>() };
  };
  const trees = (id = projectId) => `/v1/code/projects/${id}/worktrees`;
  const getTree = async (treeId: string) => (await call<WorkingTree>('GET', `${trees()}/${treeId}`)).json;

  async function connect(): Promise<void> {
    const dialled = await dial({ url: connectUrl(hub), identity, report: report() });
    socket = dialled.socket;
    side.attach(dialled.socket);
    await until(() => machinesOf(t.built.services)?.isConnected(machineId) === true, 'the device to connect');
  }
  async function disconnect(): Promise<void> {
    socket?.close();
    socket = null;
    await until(() => machinesOf(t.built.services)?.isConnected(machineId) !== true, 'the device to drop');
  }
  /** Waits until the hub applied the device's latest inventory (sent on connect and after each change). */
  async function reported(check: () => Promise<boolean>, what: string): Promise<void> {
    await until(
      async () => {
        await treesOf(t.built.services)?.settled(machineId);
        return check();
      },
      what,
      15_000,
    );
  }

  beforeAll(async () => {
    Object.assign(process.env, IDENTITY);
    projectsRoot = await realpath(await mkdtemp(path.join(tmpdir(), 'cc-trees-projects-')));
    worktreesRoot = await realpath(await mkdtemp(path.join(tmpdir(), 'cc-trees-worktrees-')));
    const deviceHome = await realpath(await mkdtemp(path.join(tmpdir(), 'cc-trees-device-')));
    temps.push(projectsRoot, worktreesRoot, deviceHome);
    t = await testServer({ PROJECTS_ROOT: projectsRoot, WORKTREES_ROOT: worktreesRoot });
    await t.built.app.listen({ port: 0, host: '127.0.0.1' });
    hub = `http://127.0.0.1:${String((t.built.app.server.address() as AddressInfo).port)}`;

    const created = await call<CodeProject>('POST', '/v1/code/projects', {
      name: 'Nested Game',
      source: { kind: 'empty' },
    });
    expect(created.status).toBe(200);
    projectId = created.json.id;
    const principal = await localPrincipal(t.built.services.db, t.now());
    repo = (await openForCode(t.built.services.db, t.built.services, principal, projectId, 'read')).dir;
    if (!existsSync(path.join(repo, '.git'))) git(repo, 'init', '-q', '-b', 'main');
    await writeFile(path.join(repo, 'README.md'), '# NestedGame\n');
    git(repo, 'add', '-A');
    git(repo, 'commit', '-qm', 'chore: start');

    // A paired device with its trees folder; sessions are not used here.
    const db = t.built.services.db.$extendTables<MachinesTables>();
    const { code } = await createPairingCode(db, t.local.userId, t.now());
    const fresh = await newIdentity(hub);
    const paired = await dial({ url: connectUrl(hub), identity: fresh, report: report(), pairingCode: code });
    paired.socket.close();
    machineId = paired.machineId;
    identity = { stored: { ...fresh.stored, machineId }, sign: (payload) => fresh.sign(payload) };
    const machines = machinesOf(t.built.services);
    if (machines === undefined) throw new Error('the machines module is not ready');
    await enableForOwner(machines, machineId, { userId: t.local.userId, serverAdmin: false });
    treesRoot = path.join(deviceHome, 'trees');
    device = await deviceTrees({ treesRoot, hubUrl: hub, env: process.env, retryMs: 10 });
    side = await WorkerSide.start({
      journal: memoryJournal(),
      createHost: hostFactory([deviceHome], false, process.env),
      trees: {
        inventory: () => {
          inventories += 1;
          return device.inventory();
        },
        run: (order: TreeOrder) => {
          if (order.type === 'tree.wipe') wipeOrders.push(order.treeId);
          if (order.type === 'tree.wipe' && holdNextWipe) {
            holdNextWipe = false;
            return new Promise<void>((resolve) => (releaseHeld = resolve)).then(() => device.run(order));
          }
          if (order.type === 'tree.wipe' && cutNextWipe) {
            // The connection drops with the order in flight: it is never answered (nor done).
            cutNextWipe = false;
            socket?.close();
            return new Promise(() => undefined);
          }
          return device.run(order);
        },
      },
    });
    await connect();
  }, 120_000);

  afterAll(async () => {
    await side.close();
    await t.close();
    for (const dir of temps) await rm(dir, { recursive: true, force: true });
  });

  it('a hub tree and a lane’s tree land under WORKTREES_ROOT, never in the project folder; the lane is in the database', async () => {
    const made = await call<WorkingTree>('POST', trees(), { machineId: null, branch: 'feat/hub-docs' });
    expect(made.status).toBe(200);
    expect(made.json).toMatchObject({ location: 'hub', machineId: null, branch: 'feat/hub-docs', status: 'active' });
    expect(made.json.path).toBe(path.join(worktreesRoot, projectId, 'feat_hub-docs'));
    expect(path.relative(repo, made.json.path).startsWith('..')).toBe(true);
    expect(git(made.json.path, 'branch', '--show-current')).toBe('feat/hub-docs');

    const principal = await localPrincipal(t.built.services.db, t.now());
    const project = await openForCode(t.built.services.db, t.built.services, principal, projectId, 'work');
    const { lanes } = await laneWorkspacesOf(t.built.services).lanes(project);
    const { lane } = await lanes.open({
      projectId,
      title: 'Engine work',
      branch: 'lane/engine',
      claims: [],
      mode: 'acceptEdits',
      workers: [],
      openedBy: null,
    });
    expect(lane.tree.path.startsWith(path.join(worktreesRoot, projectId))).toBe(true);
    await laneWorkspacesOf(t.built.services).store.flush();
    const stored = await sql<{
      id: string;
      tree_path: string;
    }>`select id, tree_path from cuck_lanes where id = ${lane.id}`.execute(t.built.services.db);
    expect(stored.rows).toEqual([{ id: lane.id, tree_path: lane.tree.path }]);

    const listed = await call<ProjectWorktrees>('GET', trees());
    expect(listed.json.canonical).toMatchObject({ path: repo, branch: 'main' });
    const laneTree = listed.json.trees.find((tree) => tree.path === lane.tree.path);
    expect(laneTree).toMatchObject({ purpose: 'lane', owner: { laneId: lane.id }, location: 'hub' });
    expect(listed.json.trees.some((tree) => tree.path === repo)).toBe(false);
  }, 60_000);

  let treeId = '';
  it('a device tree is cloned from a bundle, listed with its edits, synced after a commit on main, and pushed back', async () => {
    const made = await call<WorkingTree>('POST', trees(), { machineId, branch: 'feat/dev' });
    expect(made.status, JSON.stringify(made.json)).toBe(200);
    treeId = made.json.id;
    const folder = path.join(treesRoot, projectId, 'feat_dev');
    expect(made.json).toMatchObject({ location: 'device', machineId, path: folder, status: 'active', dirtyFiles: 0 });
    expect(git(folder, 'config', '--local', 'cuck.tree')).toBe(treeId);
    expect(git(repo, 'rev-parse', 'feat/dev')).toBe(git(repo, 'rev-parse', 'main'));

    // Work on the device: one commit of its own and one file left uncommitted.
    await writeFile(path.join(folder, 'arena.md'), 'arena notes\n');
    git(folder, 'add', 'arena.md');
    git(folder, 'commit', '-qm', 'docs: arena notes from the device');
    await writeFile(path.join(folder, 'draft.md'), 'not yet\n');
    side.treesChanged();
    await reported(async () => {
      const tree = await getTree(treeId);
      return tree.dirtyFiles === 1 && tree.ahead === 1;
    }, 'the device to report its edits');

    // A new commit on the canonical main: the device fetches it, but its own commit keeps its branch where it is.
    await writeFile(path.join(repo, 'CHANGELOG.md'), 'v1\n');
    git(repo, 'add', '-A');
    git(repo, 'commit', '-qm', 'docs: changelog');
    const main = git(repo, 'rev-parse', 'main');
    const synced = await call<SyncWorkingTreeResult>('POST', `${trees()}/${treeId}/sync`, {});
    expect(synced.status, JSON.stringify(synced.json)).toBe(200);
    expect(synced.json).toMatchObject({ fetched: 1, fastForwarded: false, held: 'dirty' });
    expect(synced.json.tree.syncedCommit).toBe(main);
    expect(git(folder, 'rev-parse', 'refs/cuck/canonical/main')).toBe(main);

    // Pushed back: the device's commit lands on the canonical feat/dev through the collect rules.
    const deviceHead = git(folder, 'rev-parse', 'HEAD');
    const pushed = await call<PushWorkingTreeResult>('POST', `${trees()}/${treeId}/push`, {});
    expect(pushed.status, JSON.stringify(pushed.json)).toBe(200);
    expect(pushed.json).toMatchObject({ branch: 'feat/dev', head: deviceHead, commits: 1 });
    expect(git(repo, 'rev-parse', 'feat/dev')).toBe(deviceHead);
    expect(pushed.json.tree).toMatchObject({ ahead: 0, dirtyFiles: 1 });
  }, 90_000);

  it('a tree holding work is never wiped without a choice: the route asks, the device refuses', async () => {
    const asked = await call<WipeWorkingTreesAnswer>('POST', `${trees()}/${treeId}/wipe`, {});
    expect(asked.json.results).toEqual([expect.objectContaining({ treeId, outcome: 'needs_choice', dirtyFiles: 1 })]);
    const link = machinesOf(t.built.services)?.linkOf(machineId);
    const refused = await link?.tree({ type: 'tree.wipe', id: randomUUID(), treeId, discard: false, expectHead: null });
    expect(refused).toMatchObject({ ok: false, reason: 'dirty' });
    expect(existsSync(path.join(treesRoot, projectId, 'feat_dev'))).toBe(true);
  }, 30_000);

  it('an offline device’s wipe is queued durably and runs when it reconnects; the row says wiped', async () => {
    await disconnect();
    const queued = await call<WipeWorkingTreesAnswer>('POST', `${trees()}/${treeId}/wipe`, { mode: 'discard' });
    expect(queued.json.results).toEqual([expect.objectContaining({ treeId, outcome: 'queued' })]);
    expect((await getTree(treeId)).status).toBe('wipe_queued');
    const device = await call<{ queued: number }>('GET', `/v1/machines/${machineId}/worktrees`);
    expect(device.json.queued).toBe(1);

    await connect();
    await reported(async () => (await getTree(treeId)).status === 'wiped', 'the queued wipe to run');
    expect(existsSync(path.join(treesRoot, projectId, 'feat_dev'))).toBe(false);
    const wiped = await getTree(treeId);
    expect(wiped.wipedAt).not.toBeNull();
    const events = await sql<{ action: string }>`select action from machine_events
      where machine_id = ${machineId} and action like 'tree.wipe%' order by id`.execute(t.built.services.db);
    expect(events.rows.map((row) => row.action)).toEqual(['tree.wipe.queued', 'tree.wipe']);
    const listed = await call<ProjectWorktrees>('GET', trees());
    expect(listed.json.trees.some((tree) => tree.id === treeId)).toBe(false);
  }, 60_000);

  it('a wipe cut off by a dropped connection goes back to the queue and runs on the next connect', async () => {
    const made = await call<WorkingTree>('POST', trees(), { machineId, branch: 'feat/cut' });
    expect(made.status, JSON.stringify(made.json)).toBe(200);
    const folder = path.join(treesRoot, projectId, 'feat_cut');
    cutNextWipe = true;
    const cut = await call<WipeWorkingTreesAnswer>('POST', `${trees()}/${made.json.id}/wipe`, { mode: 'discard' });
    expect(cut.json.results).toEqual([expect.objectContaining({ outcome: 'queued' })]);
    expect(existsSync(folder)).toBe(true);
    await until(() => machinesOf(t.built.services)?.isConnected(machineId) !== true, 'the device to drop');
    await connect();
    await reported(async () => (await getTree(made.json.id)).status === 'wiped', 'the cut-off wipe to run again');
    expect(existsSync(folder)).toBe(false);
  }, 60_000);

  it('a save never trusts stale counts: work made since the last report is saved, then wiped; a second save takes the next wip name', async () => {
    const saved: string[] = [];
    for (const round of [1, 2]) {
      const made = await call<WorkingTree>('POST', trees(), { machineId, branch: 'feat/stale' });
      expect(made.status, JSON.stringify(made.json)).toBe(200);
      expect(made.json.dirtyFiles).toBe(0);
      const folder = path.join(treesRoot, projectId, 'feat_stale');
      // Edited after the hub's last look, with no report since (a device reports on connect and after a tree order):
      // the registry still says clean.
      await writeFile(path.join(folder, `notes-${String(round)}.md`), `round ${String(round)}\n`);
      expect((await getTree(made.json.id)).dirtyFiles).toBe(0);
      const wiped = await call<WipeWorkingTreesAnswer>('POST', `${trees()}/${made.json.id}/wipe`, { mode: 'save' });
      const result = wiped.json.results[0];
      expect(result, JSON.stringify(wiped.json)).toMatchObject({ outcome: 'wiped' });
      const savedTo = result?.savedTo ?? '';
      expect(savedTo).toMatch(/^wip\/.+\/feat\/stale$/);
      expect(git(repo, 'show', `${savedTo}:notes-${String(round)}.md`)).toBe(`round ${String(round)}`);
      expect(existsSync(folder)).toBe(false);
      saved.push(savedTo);
    }
    // The first save's branch is kept as it was; the second took the next free name.
    expect(new Set(saved).size).toBe(2);
    expect(git(repo, 'show', `${saved[0] ?? ''}:notes-1.md`)).toBe('round 1');
  }, 90_000);

  it('a wipe in flight is a running queue row (a hub stopped mid-wipe runs it again), and a report during it never starts it twice', async () => {
    const made = await call<WorkingTree>('POST', trees(), { machineId, branch: 'feat/inflight' });
    expect(made.status, JSON.stringify(made.json)).toBe(200);
    const folder = path.join(treesRoot, projectId, 'feat_inflight');
    holdNextWipe = true;
    const pending = call<WipeWorkingTreesAnswer>('POST', `${trees()}/${made.json.id}/wipe`, { mode: 'discard' });
    await until(() => releaseHeld !== null, 'the wipe order to reach the device');
    // Durable while it runs: a restart now leaves a `running` row the next inventory runs again, never a tree
    // `wiping` for good.
    const ops = await sql<{ status: string }>`select status from device_operations
      where tree_id = ${made.json.id}`.execute(t.built.services.db);
    expect(ops.rows).toEqual([{ status: 'running' }]);
    expect((await getTree(made.json.id)).status).toBe('wiping');
    // The device reports while the order is in flight: the queue does not start the same wipe a second time.
    const sent = inventories;
    side.treesChanged();
    // The report is sent at most every few seconds: wait for it, then for the hub's queue run on it (a second order
    // would have gone out by then).
    await until(() => inventories > sent, 'the device to report its trees', 15_000);
    for (let round = 0; round < 10; round += 1) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      await treesOf(t.built.services)?.settled(machineId);
    }
    expect(wipeOrders.filter((id) => id === made.json.id)).toHaveLength(1);
    expect(existsSync(folder)).toBe(true);
    releaseHeld?.();
    releaseHeld = null;
    expect((await pending).json.results).toEqual([expect.objectContaining({ outcome: 'wiped' })]);
    expect(existsSync(folder)).toBe(false);
    const done = await sql<{ status: string }>`select status from device_operations
      where tree_id = ${made.json.id}`.execute(t.built.services.db);
    expect(done.rows).toEqual([{ status: 'done' }]);
  }, 60_000);

  it('the device deletes only a folder it made as that tree: an adopted lane clone and a forged id are refused', async () => {
    // A lane clone from before 1.5 (`cuck.lane`, no `cuck.tree`) in the trees folder: the hub adopts it under an id
    // of its own, which the clone's config does not carry.
    const clone = path.join(treesRoot, projectId, 'lane-old');
    await mkdir(clone, { recursive: true });
    git(clone, 'init', '-q', '-b', 'lane/old');
    await writeFile(path.join(clone, 'x.md'), 'x\n');
    git(clone, 'add', '-A');
    git(clone, 'commit', '-qm', 'chore: old lane');
    git(clone, 'config', '--local', 'cuck.lane', 'lane-old');
    git(clone, 'config', '--local', 'cuck.project', projectId);
    side.treesChanged();
    let adopted: WorkingTree | undefined;
    await reported(async () => {
      adopted = (await call<ProjectWorktrees>('GET', trees())).json.trees.find((tree) => tree.path === clone);
      return adopted !== undefined;
    }, 'the hub to adopt the lane clone');
    if (adopted === undefined) throw new Error('not adopted');
    expect(adopted).toMatchObject({ machineId, purpose: 'lane', status: 'active' });

    const wipe = await call<WipeWorkingTreesAnswer>('POST', `${trees()}/${adopted.id}/wipe`, { mode: 'discard' });
    expect(wipe.json.results).toEqual([
      expect.objectContaining({ treeId: adopted.id, outcome: 'refused', refusal: 'not_cuck_tree' }),
    ]);
    expect(existsSync(path.join(clone, 'x.md'))).toBe(true);

    const link = machinesOf(t.built.services)?.linkOf(machineId);
    const forged = await link?.tree({
      type: 'tree.wipe',
      id: randomUUID(),
      treeId: randomUUID(),
      discard: true,
      expectHead: null,
    });
    expect(forged).toMatchObject({ ok: false, reason: 'not_cuck_tree' });
    expect(existsSync(path.join(clone, 'x.md'))).toBe(true);
  }, 60_000);

  it('`tree list` and `tree get` from a terminal show the same trees (the CLI over the engine’s HTTP)', async () => {
    const run = async (...argv: string[]) => {
      let stdout = '';
      let stderr = '';
      const code = await treeMain(['--server', hub, '--project', projectId, ...argv], {
        env: { ...process.env, LANG: 'C' },
        cwd: repo,
        stdout: { write: (text: string) => (stdout += text) },
        stderr: { write: (text: string) => (stderr += text) },
      });
      return { code, stdout, stderr };
    };
    const listed = await run('list', '--json');
    expect(listed.stderr).toBe('');
    expect(listed.code).toBe(0);
    const answer = JSON.parse(listed.stdout) as ProjectWorktrees;
    expect(answer.canonical.path).toBe(repo);
    const hubTree = answer.trees.find((tree) => tree.branch === 'feat/hub-docs');
    if (hubTree === undefined) throw new Error('the hub tree is not listed');
    const one = await run('get', hubTree.id.slice(0, 8));
    expect(one.code).toBe(0);
    expect(one.stdout).toContain('feat/hub-docs');
    expect(one.stdout).toContain(path.join(worktreesRoot, projectId, 'feat_hub-docs'));
  }, 30_000);

  it('the canonical repository is never wiped, even through a forged row naming its folder', async () => {
    const head = git(repo, 'rev-parse', 'HEAD');
    const id = randomUUID();
    await sql`insert into code_worktrees (id, project_id, machine_id, location, path, branch, base_commit, purpose, status)
      values (${id}, ${projectId}, ${null}, ${'hub'}, ${repo}, ${'main'}, ${head}, ${'manual'}, ${'active'})`.execute(
      t.built.services.db,
    );
    const wipe = await call<WipeWorkingTreesAnswer>('POST', `${trees()}/${id}/wipe`, { mode: 'discard' });
    expect(wipe.json.results).toEqual([expect.objectContaining({ outcome: 'refused', refusal: 'canonical' })]);
    expect(git(repo, 'rev-parse', 'HEAD')).toBe(head);
    expect(existsSync(path.join(repo, 'README.md'))).toBe(true);
    // A project-wide wipe takes the trees and leaves the canonical repository as it is.
    const all = await call<WipeWorkingTreesAnswer>('POST', `${trees()}/wipe`, { mode: 'discard' });
    expect(all.status).toBe(200);
    expect(all.json.results.find((result) => result.treeId === id)).toMatchObject({ refusal: 'canonical' });
    expect(git(repo, 'rev-parse', 'HEAD')).toBe(head);
    expect(existsSync(path.join(worktreesRoot, projectId, 'feat_hub-docs'))).toBe(false);
  }, 60_000);

  it('uses the fixture folder name only for legacy trees (sanity: nothing was made under it)', () => {
    expect(existsSync(path.join(repo, FIXTURE_FOLDER, 'worktrees'))).toBe(false);
  });
});
