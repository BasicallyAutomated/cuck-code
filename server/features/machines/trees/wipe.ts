/**
 * Wiping working trees (devices D6): one tree, every tree on a device, or every tree of a project — never the
 * canonical repository, which is no row and is refused by path besides.
 *
 *  - A tree holding work (`treeHoldsWork`: uncommitted files, commits the canonical repository lacks, or counts not
 *    known yet) is never wiped silently: without a `mode` it is answered `needs_choice`. `save` commits its
 *    uncommitted files as `wip/<device>/<branch>` (the next free `wip/<device>-<n>/<branch>` when an earlier save took
 *    that name) and its own commits with them through the collect rules, then wipes; `discard` wipes it as it is. A
 *    device save never trusts the registry's counts (stale between inventories): it pushes, reads the push's own
 *    report, and the wipe it then sends has the device check the head that report named; only a plain `discard`, or
 *    uncommitted files just saved, lets the device delete uncommitted files.
 *  - A device tree whose device is offline is QUEUED durably (`device_operations`) and runs after the device's next
 *    `tree.inventory`. A wipe cut off by a dropped connection goes back to the queue; one the device answers `dirty` or
 *    `changed` (it gained work since the hub looked) leaves the tree active with the reason. A wipe sent to a connected
 *    device is a `running` queue row while it runs, so a hub stopped mid-wipe runs it again after the next inventory.
 *  - The device deletes only a folder whose own git config names the tree id (packages/cli/src/worker/trees.ts): a
 *    hub record pointing at some other folder is refused there.
 *  - Every wipe, queued wipe and closed record is audited in the device's event log.
 */
import type { WipeMode, WipeRefusal, WipeTreeAnswer } from '../../../../src/api/contract/worktrees.ts';
import { treeHoldsWork, WIP_COMMIT_SUBJECT, wipBranchCandidates } from '../../../../src/api/contract/worktrees.ts';
import { TREE_DISCONNECTED } from '../../../../packages/tool-host/src/wire/worker-trees.ts';
import type { OpenProject } from '../../code/workspace.ts';
import { sameFolder } from '../../git/real-path.ts';
import { deviceOf, type TreesContext } from './context.ts';
import { pushFromDevice } from './devices.ts';
import { hubDirtyCount } from './hub.ts';
import {
  audit,
  getTree,
  markWiped,
  openOperationOf,
  patchTree,
  queueWipe,
  setOperation,
  waitingFor,
  type OperationRow,
  type TreeRow,
} from './registry.ts';

const answer = (
  row: Pick<TreeRow, 'id' | 'dirty_files' | 'ahead'>,
  outcome: WipeTreeAnswer['outcome'],
  extra: Partial<Pick<WipeTreeAnswer, 'refusal' | 'savedTo' | 'error'>> = {},
): WipeTreeAnswer => ({
  treeId: row.id,
  outcome,
  refusal: extra.refusal ?? null,
  dirtyFiles: row.dirty_files,
  ahead: row.ahead,
  savedTo: extra.savedTo ?? null,
  error: extra.error ?? null,
});

const refused = (row: TreeRow, refusal: WipeRefusal, error: string | null = null) =>
  answer(row, 'refused', { refusal, error });

/** The wip branch names of a tree on `device`, first free wins (a detached snapshot has no branch: its commit names it). */
const wipOf = (device: string, row: TreeRow): readonly string[] =>
  wipBranchCandidates(
    device,
    row.branch.startsWith('(') ? `snapshot-${(row.head_commit ?? row.base_commit).slice(0, 12)}` : row.branch,
  );

/**
 * The device wipes running in this process. A wipe sent to a connected device is a `running` queue row too (so a hub
 * that stops mid-wipe runs it again after the device's next inventory, never leaving the tree `wiping` for good); this
 * set keeps that same inventory (a device reports after every tree order, the save's push included) from starting it a
 * second time while it is still in flight here.
 */
const inFlight = new Set<string>();

async function closeRecord(
  ctx: TreesContext,
  row: TreeRow,
  actorId: string | null,
  why: string,
): Promise<WipeTreeAnswer> {
  await markWiped(ctx.db, row.id, ctx.now());
  await audit(ctx.db, row.machine_id, actorId, 'tree.wipe', { treeId: row.id, projectId: row.project_id, closed: why });
  return answer(row, 'wiped');
}

async function wipeHubTree(
  ctx: TreesContext,
  project: OpenProject,
  row: TreeRow,
  mode: WipeMode | null,
  actorId: string | null,
): Promise<WipeTreeAnswer> {
  const git = await ctx.git(project);
  const listed = (await git.listWorktrees()).some((tree) => sameFolder(tree.path, row.path));
  if (!listed || row.status === 'missing') return closeRecord(ctx, row, actorId, 'not on the hub any more');
  const dirty = await hubDirtyCount(git, row.path);
  const now = { ...row, dirty_files: dirty, ahead: 0 };
  if (treeHoldsWork({ dirtyFiles: dirty, ahead: 0 }) && mode === null) return answer(now, 'needs_choice');
  let savedTo: string | null = null;
  try {
    if (mode === 'save' && dirty !== 0) {
      savedTo = (await git.saveWip(row.path, wipOf(ctx.hubName, row), WIP_COMMIT_SUBJECT))?.branch ?? null;
    }
    await git.removeWorktree(row.path, { force: true });
  } catch (error) {
    const message = error instanceof Error ? error.message.slice(0, 500) : 'the wipe failed';
    await patchTree(ctx.db, row.id, { status: 'failed', wipe_error: message });
    await audit(ctx.db, null, actorId, 'tree.wipe', {
      treeId: row.id,
      projectId: row.project_id,
      mode,
      error: message,
    });
    return answer(now, 'refused', { refusal: 'failed', error: message });
  }
  await markWiped(ctx.db, row.id, ctx.now());
  await audit(ctx.db, null, actorId, 'tree.wipe', { treeId: row.id, projectId: row.project_id, mode, savedTo });
  return answer(now, 'wiped', { savedTo });
}

/** Puts a device tree's wipe (back) in the durable queue. */
async function enqueue(
  ctx: TreesContext,
  row: TreeRow,
  mode: WipeMode | null,
  actorId: string | null,
): Promise<WipeTreeAnswer> {
  if (row.machine_id === null) throw new Error('a hub tree is never queued');
  await queueWipe(ctx.db, { machineId: row.machine_id, treeId: row.id, mode, by: actorId });
  await patchTree(ctx.db, row.id, { status: 'wipe_queued' });
  await audit(ctx.db, row.machine_id, actorId, 'tree.wipe.queued', { treeId: row.id, projectId: row.project_id, mode });
  return answer(row, 'queued');
}

/**
 * A device tree's `save` before its wipe. The registry's counts can be stale (a device reports its trees on connect
 * and after a tree order, not after every edit), so the save never trusts them: the tree's branch is pushed, and the
 * push's own report says whether uncommitted files are there now; if so they go on the wip branch too. Answers where
 * the work went (null: nothing was new), the head the device reported, and whether uncommitted files were saved (the
 * folder is then wiped with them, its head checked against that report).
 */
async function saveBeforeWipe(
  ctx: TreesContext,
  project: OpenProject,
  row: TreeRow,
  actorId: string | null,
): Promise<{ readonly savedTo: string | null; readonly head: string | null; readonly savedFiles: boolean }> {
  // A detached tree has no branch to push: it is wiped only when the device finds it clean and unmoved.
  if (row.branch.startsWith('(')) return { savedTo: null, head: row.head_commit, savedFiles: false };
  let pushed = await pushFromDevice(ctx, project, actorId, row, row.dirty_files === null || row.dirty_files > 0);
  let savedFiles = pushed.branch !== row.branch;
  if (!savedFiles && (pushed.row.dirty_files === null || pushed.row.dirty_files > 0)) {
    pushed = await pushFromDevice(ctx, project, actorId, pushed.row, true);
    savedFiles = true;
  }
  return {
    savedTo: savedFiles || pushed.commits > 0 ? pushed.branch : null,
    head: pushed.row.head_commit ?? row.head_commit,
    savedFiles,
  };
}

/** Runs one device wipe now (its device is connected); `op` is the queue row it comes from, if any. */
export async function wipeOnDevice(
  ctx: TreesContext,
  project: OpenProject,
  row: TreeRow,
  mode: WipeMode | null,
  actorId: string | null,
  op: OperationRow | null,
): Promise<WipeTreeAnswer> {
  const machineId = row.machine_id;
  if (machineId === null) throw new Error('not a device tree');
  const link = ctx.machines.linkOf(machineId);
  if (link?.treeRefusal('tree.wipe') !== null) {
    if (op !== null) return answer(row, 'queued');
    return enqueue(ctx, row, mode, actorId);
  }
  if (inFlight.has(row.id)) return refused(row, 'wiping');
  inFlight.add(row.id);
  try {
    // Every device wipe is a queue row while it runs: a hub stopped mid-wipe runs it again on the next inventory.
    const operation = op ?? (await queueWipe(ctx.db, { machineId, treeId: row.id, mode, by: actorId }));
    return await runWipe(ctx, project, row, mode, actorId, operation, link);
  } finally {
    inFlight.delete(row.id);
  }
}

async function runWipe(
  ctx: TreesContext,
  project: OpenProject,
  row: TreeRow,
  mode: WipeMode | null,
  actorId: string | null,
  op: OperationRow,
  link: NonNullable<ReturnType<TreesContext['machines']['linkOf']>>,
): Promise<WipeTreeAnswer> {
  const machineId = row.machine_id;
  if (machineId === null) throw new Error('not a device tree');
  const finish = async (status: OperationRow['status'], error: string | null = null) => {
    await setOperation(ctx.db, op.id, { status, finished_at: ctx.now(), error, attempts: op.attempts + 1 });
  };
  await setOperation(ctx.db, op.id, { status: 'running', started_at: ctx.now() });
  await patchTree(ctx.db, row.id, { status: 'wiping', wipe_error: null });
  let savedTo: string | null = null;
  // `discard` only when the person chose it, or when the uncommitted files were just saved; every other wipe has the
  // device refuse uncommitted files, and every wipe but a plain discard has it refuse a head that moved.
  let discard = mode === 'discard';
  let expectHead = discard ? null : row.head_commit;
  if (mode === 'save') {
    try {
      const saved = await saveBeforeWipe(ctx, project, row, actorId);
      savedTo = saved.savedTo;
      expectHead = saved.head;
      discard = saved.savedFiles;
    } catch (error) {
      const message = error instanceof Error ? error.message.slice(0, 500) : 'the save failed';
      await patchTree(ctx.db, row.id, { status: 'active', wipe_error: message });
      await finish('failed', message);
      await audit(ctx.db, machineId, actorId, 'tree.wipe', {
        treeId: row.id,
        projectId: row.project_id,
        mode,
        error: message,
      });
      return answer(row, 'refused', { refusal: 'failed', error: message });
    }
  }
  const result = await link.tree({ type: 'tree.wipe', id: op.id, treeId: row.id, discard, expectHead });
  if (result.ok || result.reason === 'not_found') {
    await markWiped(ctx.db, row.id, ctx.now());
    await finish('done');
    await audit(ctx.db, machineId, actorId, 'tree.wipe', { treeId: row.id, projectId: row.project_id, mode, savedTo });
    return answer(row, 'wiped', { savedTo });
  }
  if (result.error === TREE_DISCONNECTED) {
    // The connection dropped before the answer: back in the queue, run after the device's next inventory (which also
    // tells whether it was done already).
    await setOperation(ctx.db, op.id, { status: 'queued', attempts: op.attempts + 1 });
    await patchTree(ctx.db, row.id, { status: 'wipe_queued' });
    return answer(row, 'queued', { savedTo });
  }
  const refusal: WipeRefusal =
    result.reason === 'dirty' || result.reason === 'changed'
      ? 'changed'
      : result.reason === 'not_cuck_tree'
        ? 'not_cuck_tree'
        : 'failed';
  await patchTree(ctx.db, row.id, {
    status: refusal === 'changed' ? 'active' : 'failed',
    wipe_error: result.error.slice(0, 2000),
  });
  await finish('failed', result.error.slice(0, 2000));
  await audit(ctx.db, machineId, actorId, 'tree.wipe', {
    treeId: row.id,
    projectId: row.project_id,
    mode,
    refusal,
    error: result.error.slice(0, 500),
  });
  return answer(row, 'refused', { refusal, error: result.error.slice(0, 500), savedTo });
}

/** One tree's wipe, wherever it lives (the person's call: tree, device or project scope). */
export async function wipeTree(
  ctx: TreesContext,
  project: OpenProject,
  row: TreeRow,
  mode: WipeMode | null,
  actorId: string | null,
): Promise<WipeTreeAnswer> {
  if (row.status === 'wiped') return refused(row, 'already_wiped');
  if (row.status === 'wiping') return refused(row, 'wiping');
  // The canonical repository is never a working tree (D1): refused by path whatever a row says.
  if (row.machine_id === null && sameFolder(row.path, project.dir)) return refused(row, 'canonical');
  if (row.machine_id === null) return wipeHubTree(ctx, project, row, mode, actorId);
  if (row.status === 'missing') return closeRecord(ctx, row, actorId, 'not on its device any more');
  if (treeHoldsWork({ dirtyFiles: row.dirty_files, ahead: row.ahead }) && mode === null)
    return answer(row, 'needs_choice');
  const device = await deviceOf(ctx, row.machine_id);
  if (!device.online) return enqueue(ctx, row, mode, actorId);
  return wipeOnDevice(ctx, project, row, mode, actorId, await openOperationOf(ctx.db, row.id));
}

/**
 * What a device must do now that it reported its trees: every queued wipe, oldest first. A tree its complete report
 * lacks is gone already (its record is closed); one it reports is wiped with the mode the person chose.
 */
export async function runQueue(
  ctx: TreesContext,
  machineId: string,
  seen: { readonly reported: ReadonlySet<string>; readonly complete: boolean },
): Promise<number> {
  let ran = 0;
  for (const op of await waitingFor(ctx.db, machineId)) {
    if (inFlight.has(op.tree_id)) continue; // running in this process now (its own row): never a second time
    const row = await getTree(ctx.db, op.tree_id);
    if (row === null || row.status === 'wiped') {
      await setOperation(ctx.db, op.id, { status: 'done', finished_at: ctx.now() });
      continue;
    }
    if (seen.complete && !seen.reported.has(row.id)) {
      await closeRecord(ctx, row, op.requested_by, 'not on its device any more');
      await setOperation(ctx.db, op.id, { status: 'done', finished_at: ctx.now() });
      continue;
    }
    let project: OpenProject;
    try {
      project = await ctx.project(row.project_id);
    } catch {
      await setOperation(ctx.db, op.id, { status: 'failed', finished_at: ctx.now(), error: 'the project is gone' });
      continue;
    }
    const fresh = (await getTree(ctx.db, row.id)) ?? row;
    await wipeOnDevice(ctx, project, fresh, op.mode, op.requested_by, op);
    ran += 1;
  }
  return ran;
}
