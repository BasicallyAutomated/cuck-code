/**
 * The working-tree service (devices D1–D6; src/api/contract/worktrees.ts): one registry of every working tree of every
 * project, on the hub or a paired device, and what a person (the routes in ../module.ts, the CLI's `tree`) or the
 * system (a device's inventory, the durable queue) does with them. The canonical repository (the project's folder
 * under PROJECTS_ROOT, its main branch) is shown beside the trees and is never one of them.
 *
 *   ./registry.ts   the tables and the contract's view of a row
 *   ./hub.ts        the hub's trees: the git service's hook, and catching up with `git worktree list`
 *   ./devices.ts    device trees: create, sync and push over bundles, and a device's inventory
 *   ./wipe.ts       wipes (save or discard), the durable queue for offline devices, the audit
 */
import type {
  CreateWorkingTreeRequest,
  DeviceWorktrees,
  ProjectWorktrees,
  PushWorkingTreeResult,
  SyncWorkingTreeResult,
  WipeMode,
  WipeScope,
  WipeTreeAnswer,
  WipeWorkingTreesAnswer,
  WorkingTree,
} from '../../../../src/api/contract/worktrees.ts';
import { HUB_DEVICE_ID, WIP_COMMIT_SUBJECT, wipBranchCandidates } from '../../../../src/api/contract/worktrees.ts';
import type { TreeInventoryMessage } from '../../../../packages/tool-host/src/protocol/worker-trees.ts';
import { HttpError } from '../../../core/errors.ts';
import type { OpenProject } from '../../code/workspace.ts';
import { sameFolder } from '../../git/real-path.ts';
import type { TreeRegistryHook } from '../../git/types.ts';
import { asHttp, deviceOf, type Device, type TreesContext } from './context.ts';
import { createOnDevice, pushFromDevice, reconcileDevice, syncOnDevice } from './devices.ts';
import { canonicalOf, hubDirtyCount, hubTreeHook, reconcileHub, type HubPlace } from './hub.ts';
import { countWaiting, getTree, patchTree, treesOfDevice, treesOfProject, viewOf, type TreeRow } from './registry.ts';
import { runQueue, wipeTree } from './wipe.ts';

/** What the caller may do in a project (the routes decide it with the project's own checks). */
export interface ProjectAccess {
  readonly project: OpenProject;
  readonly canChange: boolean;
}

export class TreeService {
  readonly #ctx: TreesContext;
  /** One queue run at a time per device (an inventory that arrives during a run waits for it). */
  readonly #running = new Map<string, Promise<unknown>>();
  /** The git service's registry writes, in order (./hub.ts › hubTreeHook). */
  #writes: Promise<void> = Promise.resolve();

  constructor(ctx: TreesContext) {
    this.#ctx = ctx;
  }

  get context(): TreesContext {
    return this.#ctx;
  }

  #place(project: OpenProject): HubPlace {
    return {
      projectId: project.id,
      repoRoot: project.dir,
      worktreesRoot: this.#ctx.worktreesRoot,
      dataFolder: this.#ctx.dataFolder,
    };
  }

  /** The registry's hook for one project's git service (the lanes workspace calls it per project). */
  hookFor(project: OpenProject): TreeRegistryHook {
    return hubTreeHook(this.#ctx.db, this.#place(project), this.#ctx.now, (write) => {
      this.#writes = this.#writes.then(write).catch((error: unknown) => {
        this.#ctx.log.warn({ err: error, projectId: project.id }, 'trees: a hub tree could not be recorded');
      });
    });
  }

  /** Waits for the git service's registry writes so far (before the registry is read). */
  idle(): Promise<void> {
    return this.#writes;
  }

  async #view(rows: readonly TreeRow[], canChange: (row: TreeRow) => boolean): Promise<WorkingTree[]> {
    const devices = new Map<string, Device>();
    const out: WorkingTree[] = [];
    for (const row of rows) {
      const key = row.machine_id ?? HUB_DEVICE_ID;
      let device = devices.get(key);
      if (device === undefined) {
        device = await deviceOf(this.#ctx, row.machine_id);
        devices.set(key, device);
      }
      out.push(viewOf(row, device, canChange(row)));
    }
    return out;
  }

  async #catchUp(project: OpenProject): Promise<void> {
    await this.idle();
    try {
      const git = await this.#ctx.git(project);
      await reconcileHub(
        this.#ctx.db,
        git,
        this.#place(project),
        this.#ctx.now(),
        await this.#ctx.laneTrees(project.id),
      );
    } catch (error) {
      // A project whose repository is gone or broken still lists what the registry holds.
      this.#ctx.log.warn({ err: error, projectId: project.id }, 'trees: the hub trees could not be read');
    }
  }

  async listProject(access: ProjectAccess): Promise<ProjectWorktrees> {
    const { project } = access;
    await this.#catchUp(project);
    let canonical: ProjectWorktrees['canonical'] = { path: project.dir, branch: 'main', head: null };
    try {
      const main = await canonicalOf(await this.#ctx.git(project));
      canonical = { path: project.dir, branch: main.branch, head: main.head };
    } catch {
      // No repository yet: the canonical repo is shown without a head.
    }
    const trees = await this.#view(await treesOfProject(this.#ctx.db, project.id), () => access.canChange);
    return { projectId: project.id, canonical, trees, canChange: access.canChange };
  }

  async #row(project: OpenProject, treeId: string): Promise<TreeRow> {
    const row = await getTree(this.#ctx.db, treeId);
    if (row?.project_id !== project.id) throw new HttpError('not_found', 'That working tree does not exist.');
    return row;
  }

  async #one(access: ProjectAccess, row: TreeRow): Promise<WorkingTree> {
    const fresh = (await getTree(this.#ctx.db, row.id)) ?? row;
    const [view] = await this.#view([fresh], () => access.canChange);
    if (view === undefined) throw new HttpError('not_found', 'That working tree does not exist.');
    return view;
  }

  async get(access: ProjectAccess, treeId: string): Promise<WorkingTree> {
    await this.idle();
    const row = await this.#row(access.project, treeId);
    if (row.machine_id === null) await this.#catchUp(access.project);
    return this.#one(access, row);
  }

  #mustChange(access: ProjectAccess): void {
    if (!access.canChange) throw new HttpError('forbidden', 'You can open this project but not change its trees.');
  }

  async create(access: ProjectAccess, actorId: string, request: CreateWorkingTreeRequest): Promise<WorkingTree> {
    this.#mustChange(access);
    const { project } = access;
    if (request.machineId !== null) {
      const row = await createOnDevice(this.#ctx, project, actorId, { ...request, machineId: request.machineId });
      return this.#one(access, row);
    }
    const git = await this.#ctx.git(project);
    const main = await canonicalOf(git);
    if (request.branch === main.branch)
      throw new HttpError('validation', `A tree never works on ${request.branch}: that is the canonical branch.`);
    const purpose = request.purpose ?? 'manual';
    const exists = (await git.resolve(`refs/heads/${request.branch}`)) !== null;
    const tree = await (
      exists
        ? git.checkoutWorktree(request.branch, purpose)
        : git.addWorktree({
            branch: request.branch,
            base: request.base ?? main.branch,
            ledger: { kind: 'project', projectId: project.id },
            purpose,
          })
    ).catch(asHttp);
    await this.#catchUp(project);
    const row = (await treesOfDevice(this.#ctx.db, null)).find((entry) => sameFolder(entry.path, tree.path));
    if (row === undefined) throw new HttpError('server', 'The tree was made but not recorded.');
    // D7: the project's local inputs, from the hub's own source; a gap is reported on the tree, never fatal.
    const inputs = await this.#ctx.linkHubInputs(project.id, tree.path, request.inputs ?? 'link');
    const recorded = inputs === null ? row : ((await patchTree(this.#ctx.db, row.id, { inputs })) ?? row);
    return this.#one(access, recorded);
  }

  async sync(
    access: ProjectAccess,
    actorId: string,
    treeId: string,
    fastForward: boolean,
  ): Promise<SyncWorkingTreeResult> {
    this.#mustChange(access);
    const row = await this.#row(access.project, treeId);
    if (row.status !== 'active') throw new HttpError('conflict', `The tree is ${row.status}.`);
    if (row.machine_id !== null) {
      const synced = await syncOnDevice(this.#ctx, access.project, actorId, row, fastForward);
      return {
        tree: await this.#one(access, synced.row),
        fetched: synced.fetched,
        fastForwarded: synced.fastForwarded,
        held: synced.held,
      };
    }
    // A hub tree shares the canonical repository's objects: nothing to fetch, only the branch to move.
    const git = await this.#ctx.git(access.project);
    const main = await canonicalOf(git);
    const head = row.branch.startsWith('(') ? null : await git.resolve(`refs/heads/${row.branch}`);
    const fetched = head === null || main.head === null ? 0 : ((await git.countBetween(head, main.head)) ?? 0);
    const dirty = await hubDirtyCount(git, row.path);
    let fastForwarded = false;
    if (fastForward && fetched > 0 && dirty === 0) fastForwarded = await git.fastForwardTree(row.path, main.branch);
    await this.#catchUp(access.project);
    const held = fastForwarded
      ? null
      : fetched === 0
        ? 'up_to_date'
        : !fastForward
          ? 'not_asked'
          : dirty !== 0
            ? 'dirty'
            : 'diverged';
    return { tree: await this.#one(access, row), fetched, fastForwarded, held };
  }

  async push(access: ProjectAccess, actorId: string, treeId: string, wip: boolean): Promise<PushWorkingTreeResult> {
    this.#mustChange(access);
    const row = await this.#row(access.project, treeId);
    if (row.status !== 'active') throw new HttpError('conflict', `The tree is ${row.status}.`);
    if (row.machine_id !== null) {
      const pushed = await pushFromDevice(this.#ctx, access.project, actorId, row, wip);
      return {
        tree: await this.#one(access, pushed.row),
        branch: pushed.branch,
        head: pushed.head,
        commits: pushed.commits,
      };
    }
    // A hub tree's branch is in the canonical repository already: only `wip` has something to bring.
    const git = await this.#ctx.git(access.project);
    const head = (await git.resolve(`refs/heads/${row.branch}`)) ?? row.head_commit ?? row.base_commit;
    if (!wip) return { tree: await this.#one(access, row), branch: row.branch, head, commits: 0 };
    const branches = wipBranchCandidates(this.#ctx.hubName, row.branch);
    const saved = await git.saveWip(row.path, branches, WIP_COMMIT_SUBJECT).catch(asHttp);
    return {
      tree: await this.#one(access, row),
      branch: saved?.branch ?? row.branch,
      head: saved?.head ?? head,
      commits: saved === null ? 0 : 1,
    };
  }

  async #answer(
    scope: WipeScope,
    mode: WipeMode | null,
    results: readonly WipeTreeAnswer[],
    canChange: (row: TreeRow) => boolean,
  ): Promise<WipeWorkingTreesAnswer> {
    const rows: TreeRow[] = [];
    for (const result of results) {
      const row = await getTree(this.#ctx.db, result.treeId);
      if (row !== null) rows.push(row);
    }
    return { scope, mode, results, trees: await this.#view(rows, canChange) };
  }

  async wipeOne(access: ProjectAccess, actorId: string, treeId: string, mode: WipeMode | null) {
    this.#mustChange(access);
    await this.idle();
    const row = await this.#row(access.project, treeId);
    const result = await wipeTree(this.#ctx, access.project, row, mode, actorId);
    return this.#answer('tree', mode, [result], () => access.canChange);
  }

  /** Every tree of the project except the canonical repository (which is no tree). */
  async wipeProject(access: ProjectAccess, actorId: string, mode: WipeMode | null) {
    this.#mustChange(access);
    await this.#catchUp(access.project);
    const results: WipeTreeAnswer[] = [];
    for (const row of await treesOfProject(this.#ctx.db, access.project.id))
      results.push(await wipeTree(this.#ctx, access.project, row, mode, actorId));
    return this.#answer('project', mode, results, () => access.canChange);
  }

  /**
   * A device's trees the caller may see (`access(projectId)`: null when it cannot read the project, counted as
   * hidden). `machineId` HUB_DEVICE_ID is the hub.
   */
  async listDevice(
    machineId: string,
    actorId: string,
    access: (projectId: string) => Promise<ProjectAccess | null>,
  ): Promise<DeviceWorktrees> {
    const id = machineId === HUB_DEVICE_ID ? null : machineId;
    const device = await deviceOf(this.#ctx, id);
    if (id !== null && device.ownerId === null) throw new HttpError('not_found', 'The device does not exist.');
    const rows = await treesOfDevice(this.#ctx.db, id);
    const seen = new Map<string, ProjectAccess | null>();
    const visible: TreeRow[] = [];
    for (const row of rows) {
      if (!seen.has(row.project_id)) seen.set(row.project_id, await access(row.project_id));
      if (seen.get(row.project_id) != null) visible.push(row);
    }
    return {
      machineId,
      name: device.name,
      online: device.online,
      trees: await this.#view(visible, (row) => seen.get(row.project_id)?.canChange === true),
      queued: id === null ? 0 : await countWaiting(this.#ctx.db, id),
      hidden: rows.length - visible.length,
      canWipeAll: id === null || device.ownerId === actorId,
    };
  }

  async wipeDevice(
    machineId: string,
    actorId: string,
    mode: WipeMode | null,
    access: (projectId: string) => Promise<ProjectAccess | null>,
  ): Promise<WipeWorkingTreesAnswer> {
    const id = machineId === HUB_DEVICE_ID ? null : machineId;
    const device = await deviceOf(this.#ctx, id);
    if (id !== null && device.ownerId === null) throw new HttpError('not_found', 'The device does not exist.');
    if (id !== null && device.ownerId !== actorId)
      throw new HttpError('forbidden', 'Only the device’s owner wipes all of its trees.');
    const results: WipeTreeAnswer[] = [];
    const allowed = new Map<string, ProjectAccess | null>();
    for (const row of await treesOfDevice(this.#ctx.db, id)) {
      if (!allowed.has(row.project_id)) allowed.set(row.project_id, await access(row.project_id));
      const granted = allowed.get(row.project_id);
      if (granted?.canChange !== true) {
        results.push({
          treeId: row.id,
          outcome: 'refused',
          refusal: 'forbidden',
          dirtyFiles: row.dirty_files,
          ahead: row.ahead,
          savedTo: null,
          error: null,
        });
        continue;
      }
      results.push(await wipeTree(this.#ctx, granted.project, row, mode, actorId));
    }
    return this.#answer('device', mode, results, (row) => allowed.get(row.project_id)?.canChange === true);
  }

  /**
   * A device reported its trees (on every connect and after each change): the registry catches up, then whatever
   * waits in its queue runs. Runs one at a time per device; a failure is logged, never thrown at the link.
   */
  inventory(machineId: string, inventory: TreeInventoryMessage): Promise<void> {
    const before = this.#running.get(machineId) ?? Promise.resolve();
    const run = before.then(async () => {
      try {
        const seen = await reconcileDevice(this.#ctx, machineId, inventory);
        await runQueue(this.#ctx, machineId, seen);
      } catch (error) {
        this.#ctx.log.warn({ err: error, machineId }, 'trees: a device inventory could not be applied');
      }
    });
    this.#running.set(machineId, run);
    void run.finally(() => {
      if (this.#running.get(machineId) === run) this.#running.delete(machineId);
    });
    return run;
  }

  /** Waits for a device's inventory and queue run in flight (tests, and shutdown). */
  async settled(machineId: string): Promise<void> {
    await this.#running.get(machineId);
  }
}
