/**
 * The working-tree operations the AI surfaces reach (devices D8): `list_worktrees`, `create_worktree` (a hub tree on
 * local disk, 2026-12-02) and `wipe_worktree` in a session
 * (packages/agent-runtime/src/tools/worktrees, attached as WORKTREES by ../sessions/service.ts) and on this app's own
 * MCP server (../mcp/tools/worktrees.ts). Both go through ONE set of operations, the same ones the app's routes run
 * (`listProjectWorktrees`, `listDeviceWorktrees`, `wipeWorktree`), so a tool can never do what the panel could not:
 * the canonical repository is refused there, a tree holding work answers `needs_choice` without a mode, an offline
 * device's wipe is queued, every wipe is audited.
 *
 * The machines module registers them once at start (`provideWorktreeOperations(app, worktreeOperationsFor(…))`,
 * ./trees/operations.ts). Before that, `worktreeOperationsOf` is undefined: the session gets no worktree tools and the
 * MCP tools answer `unavailable`.
 */
import type {
  CreateWorkingTreeRequest,
  DeviceWorktrees,
  ProjectWorktrees,
  WipeWorkingTreesAnswer,
  WipeWorkingTreesRequest,
  WorkingTree,
} from '../../../src/api/contract/index.ts';
import { treeHoldsWork } from '../../../src/api/contract/index.ts';
import type {
  DeviceTreesView,
  ProjectTreesView,
  TreesAnswer,
  WorktreeView,
  WorktreesToolPort,
} from '../../../packages/agent-runtime/src/tools/worktrees/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import { HttpError } from '../../core/errors.ts';
import type { AppServices } from '../../core/module.ts';

/** What the routes and the tools share: each runs as `principal`, with the project's and device's own checks. */
export interface WorktreeOperations {
  listProject(principal: Principal, projectId: string): Promise<ProjectWorktrees>;
  listDevice(principal: Principal, machineId: string): Promise<DeviceWorktrees>;
  wipeTree(
    principal: Principal,
    projectId: string,
    treeId: string,
    request: WipeWorkingTreesRequest,
  ): Promise<WipeWorkingTreesAnswer>;
  /**
   * A tree on the hub (`create_worktree`): the route's own create, so it lands under WORKTREES_ROOT, never inside the
   * project folder, and is recorded in the registry. Absent (an older host): no create tool is offered.
   */
  createTree?(principal: Principal, projectId: string, request: CreateWorkingTreeRequest): Promise<WorkingTree>;
}

const OPERATIONS = new WeakMap<AppServices, WorktreeOperations>();

/** The machines module registers the operations once the registry is ready. */
export function provideWorktreeOperations(app: AppServices, operations: WorktreeOperations): void {
  OPERATIONS.set(app, operations);
}

export const worktreeOperationsOf = (app: AppServices): WorktreeOperations | undefined => OPERATIONS.get(app);

/** The operations, or `unavailable` (the MCP tools' answer before the registry is ready). */
export function worktreeOperations(app: AppServices): WorktreeOperations {
  const found = OPERATIONS.get(app);
  if (found === undefined) throw new HttpError('unavailable', 'Working trees are not ready yet.');
  return found;
}

/** A tree as the model sees it (no owner refs, no timestamps it does not need). */
export function treeView(tree: WorkingTree): WorktreeView {
  return {
    id: tree.id,
    projectId: tree.projectId,
    device: tree.deviceName,
    deviceOnline: tree.deviceOnline,
    machineId: tree.machineId,
    path: tree.path,
    branch: tree.branch,
    purpose: tree.purpose,
    status: tree.status,
    dirtyFiles: tree.dirtyFiles,
    ahead: tree.ahead,
    behind: tree.behind,
    holdsWork: treeHoldsWork(tree),
    lastSeenAt: tree.lastSeenAt,
    missingInputs: tree.inputs?.missing ?? [],
    wipeError: tree.wipeError,
  };
}

export const projectTreesView = (data: ProjectWorktrees): ProjectTreesView => ({
  projectId: data.projectId,
  canonical: data.canonical,
  trees: data.trees.map(treeView),
});

export const deviceTreesView = (data: DeviceWorktrees): DeviceTreesView => ({
  machineId: data.machineId,
  name: data.name,
  online: data.online,
  trees: data.trees.map(treeView),
  queued: data.queued,
  hidden: data.hidden,
});

/** An HTTP refusal as the tool's answer: a project or tree the person may not see is `withheld`, never "none". */
async function answering<T>(work: () => Promise<T>): Promise<TreesAnswer<T>> {
  try {
    return { ok: true, value: await work() };
  } catch (error) {
    if (error instanceof HttpError) {
      if (error.code === 'not_found') return { ok: false, reason: 'withheld', message: error.message };
      if (error.code === 'forbidden' || error.code === 'conflict' || error.code === 'validation')
        return { ok: false, reason: 'refused', message: error.message };
      return { ok: false, reason: 'failed', message: error.message };
    }
    throw error;
  }
}

/** The session port for one person (undefined before the machines module registered the operations). */
export function worktreesToolPortOf(app: AppServices, principal: Principal): WorktreesToolPort | undefined {
  const operations = OPERATIONS.get(app);
  if (operations === undefined) return undefined;
  const createTree = operations.createTree?.bind(operations);
  return {
    listProject: (_session, projectId) =>
      answering(async () => projectTreesView(await operations.listProject(principal, projectId))),
    listDevice: (_session, machineId) =>
      answering(async () => deviceTreesView(await operations.listDevice(principal, machineId))),
    wipe: (_session, input) =>
      answering(async () => {
        const answer = await operations.wipeTree(
          principal,
          input.projectId,
          input.treeId,
          input.mode === null ? {} : { mode: input.mode },
        );
        const result = answer.results.find((entry) => entry.treeId === input.treeId);
        if (result === undefined) throw new HttpError('not_found', 'That working tree does not exist.');
        return result;
      }),
    ...(createTree === undefined
      ? {}
      : {
          create: (_session, input) =>
            answering(async () =>
              treeView(await createTree(principal, input.projectId, hubTreeRequest(input.branch, input.base))),
            ),
        }),
  };
}

/** What `create_worktree` sends the tree service: a tree on the hub (never a device: the point is this local disk). */
export const hubTreeRequest = (branch: string, base: string | null): CreateWorkingTreeRequest => ({
  machineId: null,
  branch,
  ...(base === null ? {} : { base }),
  purpose: 'manual',
});
