/**
 * Working trees on paired devices (devices D3–D5; protocol 1.5, packages/tool-host/src/protocol/worker-trees.ts). The
 * bytes are git bundles over the hub's HTTPS (../sync.ts serves them as device transfers), never the worker socket and
 * never a local-path clone of the share (D4):
 *
 *  - create: the tree's branch is made in the canonical repository when it does not exist (`createBranch`), bundled
 *    whole, and cloned by the device into `<trees>/<projectId>/<branch, / as _>`; the row is written FIRST (so the
 *    device's inventory, which may arrive before the answer, finds it) and dropped again if the device refuses.
 *  - sync: an incremental bundle of the canonical branch from the tree's `synced_commit` (its prerequisite).
 *  - push: the device bundles its branch past the hub's commit of it (or, with `wip`, its uncommitted work on
 *    `wip/<device>/<branch>`), and the git service's collect lets it in by its rules or refuses (nothing moves then).
 *  - `reconcile` takes a device's `tree.inventory`: each reported tree refreshes its row, an unregistered Cuck Code
 *    tree is adopted, and a registered one a COMPLETE report lacks becomes `missing`.
 */
import { randomUUID } from 'node:crypto';
import { unlink } from 'node:fs/promises';
import path from 'node:path';
import type {
  CreateWorkingTreeRequest,
  SyncHoldReason,
  WorkingTreePurpose,
} from '../../../../src/api/contract/worktrees.ts';
import { WIP_COMMIT_SUBJECT, wipBranchCandidates, worktreeFolderName } from '../../../../src/api/contract/worktrees.ts';
import type { TreeInventoryMessage, TreeReport } from '../../../../packages/tool-host/src/protocol/worker-trees.ts';
import type { TreeOrder } from '../../../../packages/tool-host/src/wire/worker-trees.ts';
import { confinedDir, openConfined } from '../../../../packages/tool-host/src/node/transfer-file.ts';
import { HttpError } from '../../../core/errors.ts';
import type { OpenProject } from '../../code/workspace.ts';
import type { CuckGitService } from '../../git/service.ts';
import { bundleName, COLLECT_MAX_BYTES, digest, relative, SEGMENTS, TransferRefused } from '../sync.ts';
import { asHttp, deviceOf, type TreesContext } from './context.ts';
import { canonicalOf } from './hub.ts';
import { audit, getTree, insertTree, patchTree, treesOfDevice, type TreeRow } from './registry.ts';

const SHA = /^[0-9a-f]{40,64}$/;

/** The device's live link, refusing one that is offline or does not speak the frame. */
function linkFor(ctx: TreesContext, machineId: string, frame: TreeOrder['type']) {
  const link = ctx.machines.linkOf(machineId);
  if (link === undefined) throw new HttpError('conflict', 'The device is not connected.');
  const refused = link.treeRefusal(frame);
  if (refused !== null) throw new HttpError('conflict', refused);
  return link;
}

/**
 * What the hub knows of a device tree's work from its report: commits the canonical repository cannot reach (0 once
 * its head is on a canonical branch), and canonical commits it lacks.
 */
async function countsOf(git: CuckGitService, report: TreeReport, mainBranch: string) {
  let ahead: number | null = report.aheadOfSynced;
  if (report.head !== null && (await git.reachable(report.head))) ahead = 0;
  const behind =
    report.syncedCommit === null ? null : await git.countBetween(report.syncedCommit, `refs/heads/${mainBranch}`);
  return { ahead, behind };
}

/** A device's report of a tree, written onto its row. */
export async function applyReport(
  ctx: TreesContext,
  git: CuckGitService,
  row: Pick<TreeRow, 'id'>,
  report: TreeReport,
  linked?: readonly string[],
): Promise<TreeRow | null> {
  const main = (await canonicalOf(git)).branch;
  const { ahead, behind } = await countsOf(git, report, main);
  const current = await getTree(ctx.db, row.id);
  const declared = current?.inputs ?? null;
  const inputs =
    linked !== undefined
      ? { linked, missing: report.missingInputs }
      : declared === null
        ? report.missingInputs.length === 0
          ? null
          : { linked: [], missing: report.missingInputs }
        : {
            ...(typeof declared === 'string' ? (JSON.parse(declared) as object) : declared),
            missing: report.missingInputs,
          };
  return patchTree(ctx.db, row.id, {
    path: report.folder,
    ...(report.branch === null ? {} : { branch: report.branch }),
    head_commit: report.head !== null && SHA.test(report.head) ? report.head : null,
    synced_commit: report.syncedCommit !== null && SHA.test(report.syncedCommit) ? report.syncedCommit : null,
    dirty_files: report.dirtyFiles,
    ahead,
    behind,
    inputs,
    last_seen_at: ctx.now(),
    ...(current?.status === 'missing' ? { status: 'active' as const } : {}),
  });
}

/** A bundle slot in the canonical repository's own `.git/cuck-transfers/` (never its working tree). */
async function slot(git: CuckGitService) {
  const dir = await confinedDir(git.repoRoot, SEGMENTS);
  const name = bundleName();
  return { dir, name, rel: relative(name), drop: () => unlink(path.join(dir, name)).catch(() => undefined) };
}

export async function createOnDevice(
  ctx: TreesContext,
  project: OpenProject,
  actorId: string,
  request: CreateWorkingTreeRequest & { readonly machineId: string },
): Promise<TreeRow> {
  const device = await deviceOf(ctx, request.machineId);
  if (device.ownerId === null) throw new HttpError('not_found', 'The device does not exist.');
  if (device.ownerId !== actorId) throw new HttpError('forbidden', 'Only the device’s owner makes trees on it.');
  const link = linkFor(ctx, request.machineId, 'tree.create');
  const git = await ctx.git(project);
  const main = await canonicalOf(git);
  if (request.branch === main.branch || git.isProtected(request.branch))
    throw new HttpError('validation', `A tree never works on ${request.branch}: that is the canonical branch.`);
  const base = await git.resolve(request.base ?? main.branch);
  if (base === null) throw new HttpError('validation', `No such base: ${request.base ?? main.branch}.`);
  let head = await git.resolve(`refs/heads/${request.branch}`);
  let made = false;
  try {
    if (head === null) {
      head = (await git.createBranch(request.branch, base)).head;
      made = true;
    }
  } catch (error) {
    asHttp(error);
  }
  // The canonical commit the tree starts from: its prerequisite for every later sync, in the device's clone too.
  const synced = (await git.mergeBase(head, base)) ?? head;
  const id = randomUUID();
  const folder = `${project.id}/${worktreeFolderName(request.branch)}`;
  const purpose: WorkingTreePurpose = request.purpose ?? 'manual';
  const row = await insertTree(ctx.db, {
    id,
    projectId: project.id,
    machineId: request.machineId,
    location: 'device',
    path: `pending:${folder}`,
    branch: request.branch,
    baseCommit: synced,
    syncedCommit: synced,
    headCommit: head,
    purpose,
    createdBy: actorId,
    now: ctx.now(),
  });
  const bundle = await slot(git);
  let transfer: { close(): Promise<void> } | null = null;
  try {
    await git.bundleBranch(request.branch, bundle.rel);
    const { size, sha256 } = await digest(bundle.dir, bundle.name);
    const opened = ctx.sync.openDeviceTransfer(request.machineId, 'clone', bundle.dir, bundle.name, size);
    transfer = opened;
    const mode = request.inputs ?? 'link';
    const inputs = mode === 'none' ? [] : (await ctx.inputsOf(project.id)).map((input) => ({ path: input, mode }));
    // A built-in worker has no CLI to keep a source: the server's goes with this create (a CLI worker gets none).
    const source = inputs.length === 0 ? null : ((await ctx.sourceOf?.(request.machineId, project.id)) ?? null);
    const result = await link.tree({
      type: 'tree.create',
      id: randomUUID(),
      treeId: id,
      projectId: project.id,
      folder,
      branch: request.branch,
      base: synced,
      head,
      path: opened.path,
      token: opened.token,
      size,
      sha256,
      inputs,
      ...(source === null ? {} : { source }),
    });
    if (!result.ok || result.tree === null) {
      throw new HttpError('conflict', result.ok ? 'The device answered no tree.' : result.error);
    }
    if (inputs.length > 0) await patchTree(ctx.db, id, { inputs: { linked: [], missing: [] } });
    const written = await applyReport(ctx, git, row, result.tree, result.linkedInputs ?? []);
    await audit(ctx.db, request.machineId, actorId, 'tree.create', {
      treeId: id,
      projectId: project.id,
      branch: request.branch,
    });
    return written ?? row;
  } catch (error) {
    await ctx.db.deleteFrom('code_worktrees').where('id', '=', id).execute();
    if (made) await git.deleteBranch(request.branch, { expected: head }).catch(() => undefined);
    return asHttp(error);
  } finally {
    await transfer?.close();
    await bundle.drop();
  }
}

/** Brings the canonical branch's new commits into a device tree (an incremental bundle from its synced commit). */
export async function syncOnDevice(
  ctx: TreesContext,
  project: OpenProject,
  actorId: string,
  row: TreeRow,
  fastForward: boolean,
): Promise<{ row: TreeRow; fetched: number; fastForwarded: boolean; held: SyncHoldReason | null }> {
  if (row.machine_id === null) throw new HttpError('validation', 'Not a device tree.');
  const git = await ctx.git(project);
  const main = await canonicalOf(git);
  if (main.head === null) throw new HttpError('conflict', 'The canonical repository has no commit yet.');
  const from = row.synced_commit;
  if (from === null)
    throw new HttpError('conflict', 'The tree’s synced commit is not known yet; wait for its device to report it.');
  if (from === main.head) return { row, fetched: 0, fastForwarded: false, held: 'up_to_date' };
  const link = linkFor(ctx, row.machine_id, 'tree.sync');
  const bundle = await slot(git);
  let transfer: { close(): Promise<void> } | null = null;
  try {
    const { head } = await git.bundleRange(main.branch, from, bundle.rel);
    const { size, sha256 } = await digest(bundle.dir, bundle.name);
    const opened = ctx.sync.openDeviceTransfer(row.machine_id, 'clone', bundle.dir, bundle.name, size);
    transfer = opened;
    const result = await link.tree({
      type: 'tree.sync',
      id: randomUUID(),
      treeId: row.id,
      branch: main.branch,
      from,
      head,
      path: opened.path,
      token: opened.token,
      size,
      sha256,
      fastForward,
    });
    if (!result.ok || result.tree === null) throw new HttpError('conflict', result.ok ? 'No tree.' : result.error);
    const written = (await applyReport(ctx, git, row, result.tree)) ?? row;
    await audit(ctx.db, row.machine_id, actorId, 'tree.sync', { treeId: row.id, from, head });
    const fetched = result.fetched ?? 0;
    const fastForwarded = result.fastForwarded === true;
    const held: SyncHoldReason | null = fastForwarded
      ? null
      : fetched === 0
        ? 'up_to_date'
        : !fastForward
          ? 'not_asked'
          : result.tree.dirtyFiles > 0
            ? 'dirty'
            : 'diverged';
    return { row: written, fetched, fastForwarded, held };
  } catch (error) {
    return asHttp(error);
  } finally {
    await transfer?.close();
    await bundle.drop();
  }
}

/**
 * Brings a device tree's branch back through the collect rules; with `wip`, its uncommitted work goes on
 * `wip/<device>/<branch>` (made at the hub's commit of the tree's branch) and that is collected instead.
 */
export async function pushFromDevice(
  ctx: TreesContext,
  project: OpenProject,
  actorId: string | null,
  row: TreeRow,
  wip: boolean,
): Promise<{ row: TreeRow; branch: string; head: string; commits: number }> {
  if (row.machine_id === null) throw new HttpError('validation', 'Not a device tree.');
  const git = await ctx.git(project);
  const link = linkFor(ctx, row.machine_id, 'tree.push');
  const device = await deviceOf(ctx, row.machine_id);
  // The canonical repository lost the branch (deleted by hand): it is made again where the tree started.
  const expected =
    (await git.resolve(`refs/heads/${row.branch}`)) ??
    (await git.createBranch(row.branch, row.base_commit).catch(asHttp)).head;
  // The first free wip name: an earlier save of this branch from this device keeps its own (never cleared).
  const wipBranch = wip
    ? await git.createFirstFree(wipBranchCandidates(device.name, row.branch), expected).catch(asHttp)
    : null;
  const target = wipBranch ?? row.branch;
  const bundle = await slot(git);
  await (await openConfined(bundle.dir, bundle.name, 'create')).close();
  const transfer = ctx.sync.openDeviceTransfer(row.machine_id, 'collect', bundle.dir, bundle.name, 0);
  try {
    const result = await link.tree({
      type: 'tree.push',
      id: randomUUID(),
      treeId: row.id,
      branch: row.branch,
      base: expected,
      maxBytes: COLLECT_MAX_BYTES,
      path: transfer.path,
      token: transfer.token,
      wip: wipBranch === null ? null : { branch: wipBranch, message: WIP_COMMIT_SUBJECT },
    });
    if (!result.ok) throw new TransferRefused(result.error);
    let head = expected;
    let commits = 0;
    if ((result.size ?? 0) > 0) {
      const got = await digest(bundle.dir, bundle.name);
      if (got.size !== result.size || got.sha256 !== result.sha256)
        throw new TransferRefused('the pushed bundle did not arrive intact');
      const collected = await git.collect({ bundle: bundle.rel, branch: target, expected });
      head = collected.head;
      commits = collected.commits.length;
    }
    const written = result.tree === null ? row : ((await applyReport(ctx, git, row, result.tree)) ?? row);
    await audit(ctx.db, row.machine_id, actorId, 'tree.push', { treeId: row.id, branch: target, head, commits });
    return { row: written, branch: target, head, commits };
  } catch (error) {
    // A refused push leaves no empty wip branch behind; the tree's own branch never moved.
    if (wipBranch !== null) await git.deleteBranch(wipBranch, { expected }).catch(() => undefined);
    return asHttp(error);
  } finally {
    await transfer.close();
    await bundle.drop();
  }
}

/**
 * A device's `tree.inventory` (D5): each reported Cuck Code tree refreshes its row or is adopted; a registered tree a
 * COMPLETE report lacks becomes `missing` (a pending create, or a wipe in flight, is left to its own call).
 */
export async function reconcileDevice(
  ctx: TreesContext,
  machineId: string,
  inventory: TreeInventoryMessage,
): Promise<{ readonly reported: ReadonlySet<string>; readonly complete: boolean }> {
  const rows = await treesOfDevice(ctx.db, machineId);
  const seen = new Set<string>();
  for (const report of inventory.trees) {
    const known =
      (report.treeId === null ? undefined : rows.find((row) => row.id === report.treeId)) ??
      rows.find((row) => row.path === report.folder);
    const projectId = known?.project_id ?? report.projectId;
    if (projectId === null) continue;
    let project: OpenProject;
    try {
      project = await ctx.project(projectId);
    } catch {
      continue; // a tree of a project this hub does not have (or no longer has): not adopted
    }
    const git = await ctx.git(project);
    let row = known ?? null;
    if (row === null) {
      if (report.head === null || !SHA.test(report.head)) continue;
      const existing = report.treeId === null ? null : await getTree(ctx.db, report.treeId);
      if (existing !== null) {
        if (existing.machine_id !== machineId || existing.status === 'wiped') continue; // never another device's id
        row = existing;
      } else {
        row = await insertTree(ctx.db, {
          ...(report.treeId === null ? {} : { id: report.treeId }),
          projectId,
          machineId,
          location: 'device',
          path: report.folder,
          branch: report.branch ?? `(${report.head.slice(0, 12)})`,
          baseCommit: report.syncedCommit ?? report.head,
          syncedCommit: report.syncedCommit,
          headCommit: report.head,
          purpose: report.laneId === null ? 'manual' : 'lane',
          now: ctx.now(),
        });
      }
    }
    seen.add(row.id);
    if (row.status === 'active' || row.status === 'missing' || row.status === 'failed' || row.status === 'wipe_queued')
      await applyReport(ctx, git, row, report);
  }
  if (!inventory.complete) return { reported: seen, complete: false };
  for (const row of rows) {
    if (seen.has(row.id) || row.path.startsWith('pending:')) continue;
    if (row.status === 'active' || row.status === 'failed') await patchTree(ctx.db, row.id, { status: 'missing' });
  }
  return { reported: seen, complete: true };
}
