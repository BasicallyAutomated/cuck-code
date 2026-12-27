/**
 * The working-tree registry's tables (devices D5; ../migrations/0008_worktrees.sql): `code_worktrees`, one row per
 * tree on the hub or a device, and `device_operations`, the durable queue of what an offline device must do when it
 * next connects (a wipe). Server-wide, read and written on the app's handle (the system scope) behind the project's and
 * the device's own checks (./service.ts). The canonical repository is never a row.
 */
import type { Generated, Kysely, Selectable } from 'kysely';
import type {
  WipeMode,
  WorkingTree,
  WorkingTreeInputsState,
  WorkingTreeLocation,
  WorkingTreePurpose,
  WorkingTreeStatus,
} from '../../../../src/api/contract/worktrees.ts';
import type { CoreTables } from '../../../core/db/database.ts';

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs T to be a Record
export type TreesTables = {
  code_worktrees: {
    id: Generated<string>;
    project_id: string;
    machine_id: string | null;
    location: WorkingTreeLocation;
    path: string;
    branch: string;
    base_commit: string;
    synced_commit: string | null;
    head_commit: string | null;
    dirty_files: number | null;
    ahead: number | null;
    behind: number | null;
    purpose: WorkingTreePurpose;
    lane_id: string | null;
    session_id: string | null;
    status: Generated<WorkingTreeStatus>;
    inputs: unknown;
    created_by: string | null;
    last_seen_at: Date | null;
    created_at: Generated<Date>;
    wiped_at: Date | null;
    wipe_error: string | null;
  };
  device_operations: {
    id: Generated<string>;
    machine_id: string;
    tree_id: string;
    kind: 'wipe' | 'sync' | 'push';
    mode: WipeMode | null;
    status: Generated<'queued' | 'running' | 'done' | 'failed' | 'cancelled'>;
    attempts: Generated<number>;
    requested_by: string | null;
    requested_at: Generated<Date>;
    started_at: Date | null;
    finished_at: Date | null;
    error: string | null;
  };
  machines: { id: string; name: string; owner_id: string; revoked_at: Date | null };
  machine_events: { machine_id: string; actor_id: string | null; action: string; details: string };
};

export type TreeRow = Selectable<TreesTables['code_worktrees']>;
export type OperationRow = Selectable<TreesTables['device_operations']>;
export type TreesDb = Kysely<TreesTables>;
export type TreePatch = Partial<Omit<TreeRow, 'id' | 'project_id' | 'machine_id' | 'created_at'>>;

export const treesDb = (db: Kysely<CoreTables>): TreesDb => db.$extendTables<TreesTables>();

/** The columns a new row takes (the database fills id, status and created_at when they are absent). */
export interface NewTree {
  readonly id?: string;
  readonly projectId: string;
  readonly machineId: string | null;
  readonly location: WorkingTreeLocation;
  readonly path: string;
  readonly branch: string;
  readonly baseCommit: string;
  readonly syncedCommit?: string | null;
  readonly headCommit?: string | null;
  readonly purpose: WorkingTreePurpose;
  readonly laneId?: string | null;
  readonly sessionId?: string | null;
  readonly createdBy?: string | null;
  readonly now: Date;
}

export async function insertTree(db: TreesDb, tree: NewTree): Promise<TreeRow> {
  return db
    .insertInto('code_worktrees')
    .values({
      ...(tree.id === undefined ? {} : { id: tree.id }),
      project_id: tree.projectId,
      machine_id: tree.machineId,
      location: tree.location,
      path: tree.path,
      branch: tree.branch.slice(0, 250),
      base_commit: tree.baseCommit,
      synced_commit: tree.syncedCommit ?? null,
      head_commit: tree.headCommit ?? null,
      purpose: tree.purpose,
      lane_id: tree.laneId ?? null,
      session_id: tree.sessionId ?? null,
      status: 'active',
      created_by: tree.createdBy ?? null,
      last_seen_at: tree.now,
      created_at: tree.now,
      inputs: null,
      wiped_at: null,
      wipe_error: null,
      dirty_files: null,
      ahead: null,
      behind: null,
    })
    .returningAll()
    .executeTakeFirstOrThrow();
}

export async function getTree(db: TreesDb, id: string): Promise<TreeRow | null> {
  return (await db.selectFrom('code_worktrees').selectAll().where('id', '=', id).executeTakeFirst()) ?? null;
}

/** The live (not wiped) tree at `path` on a device (null: the hub). */
export async function liveAt(db: TreesDb, machineId: string | null, path: string): Promise<TreeRow | null> {
  let query = db.selectFrom('code_worktrees').selectAll().where('path', '=', path).where('status', '<>', 'wiped');
  query = machineId === null ? query.where('machine_id', 'is', null) : query.where('machine_id', '=', machineId);
  return (await query.executeTakeFirst()) ?? null;
}

/** A project's trees not wiped, newest first. */
export async function treesOfProject(db: TreesDb, projectId: string): Promise<readonly TreeRow[]> {
  return db
    .selectFrom('code_worktrees')
    .selectAll()
    .where('project_id', '=', projectId)
    .where('status', '<>', 'wiped')
    .orderBy('created_at', 'desc')
    .orderBy('id')
    .execute();
}

/** A device's trees not wiped (null: the hub's), newest first. */
export async function treesOfDevice(db: TreesDb, machineId: string | null): Promise<readonly TreeRow[]> {
  let query = db.selectFrom('code_worktrees').selectAll().where('status', '<>', 'wiped');
  query = machineId === null ? query.where('machine_id', 'is', null) : query.where('machine_id', '=', machineId);
  return query.orderBy('created_at', 'desc').orderBy('id').execute();
}

export async function patchTree(db: TreesDb, id: string, patch: TreePatch): Promise<TreeRow | null> {
  if (Object.keys(patch).length === 0) return getTree(db, id);
  const values = { ...patch, ...(patch.inputs === undefined ? {} : { inputs: JSON.stringify(patch.inputs) }) };
  return (
    (await db.updateTable('code_worktrees').set(values).where('id', '=', id).returningAll().executeTakeFirst()) ?? null
  );
}

/** The row says its tree is gone (kept for the audit; lists leave it out). */
export async function markWiped(db: TreesDb, id: string, now: Date): Promise<void> {
  await db
    .updateTable('code_worktrees')
    .set({ status: 'wiped', wiped_at: now, wipe_error: null })
    .where('id', '=', id)
    .where('status', '<>', 'wiped')
    .execute();
}

// ── the device queue ───────────────────────────────────────────────────────────────────────────────

/** Queues a wipe for an offline device (one open operation per tree: a second one is answered with the first). */
export async function queueWipe(
  db: TreesDb,
  op: {
    readonly machineId: string;
    readonly treeId: string;
    readonly mode: WipeMode | null;
    readonly by: string | null;
  },
): Promise<OperationRow> {
  const open = await db
    .selectFrom('device_operations')
    .selectAll()
    .where('tree_id', '=', op.treeId)
    .where('status', 'in', ['queued', 'running'])
    .executeTakeFirst();
  if (open !== undefined) {
    if (open.status === 'queued' && open.mode !== op.mode)
      return db
        .updateTable('device_operations')
        .set({ mode: op.mode })
        .where('id', '=', open.id)
        .returningAll()
        .executeTakeFirstOrThrow();
    return open;
  }
  return db
    .insertInto('device_operations')
    .values({
      machine_id: op.machineId,
      tree_id: op.treeId,
      kind: 'wipe',
      mode: op.mode,
      requested_by: op.by,
      started_at: null,
      finished_at: null,
      error: null,
    })
    .returningAll()
    .executeTakeFirstOrThrow();
}

/** What a device must do now that it connected, oldest first (a `running` one was cut off by a restart: again). */
export async function waitingFor(db: TreesDb, machineId: string): Promise<readonly OperationRow[]> {
  return db
    .selectFrom('device_operations')
    .selectAll()
    .where('machine_id', '=', machineId)
    .where('status', 'in', ['queued', 'running'])
    .orderBy('requested_at')
    .orderBy('id')
    .execute();
}

export async function countWaiting(db: TreesDb, machineId: string): Promise<number> {
  const row = await db
    .selectFrom('device_operations')
    .select((eb) => eb.fn.countAll<number | string>().as('n'))
    .where('machine_id', '=', machineId)
    .where('status', 'in', ['queued', 'running'])
    .executeTakeFirst();
  return Number(row?.n ?? 0);
}

export async function setOperation(
  db: TreesDb,
  id: string,
  patch: Partial<Pick<OperationRow, 'status' | 'attempts' | 'started_at' | 'finished_at' | 'error'>>,
): Promise<void> {
  await db.updateTable('device_operations').set(patch).where('id', '=', id).execute();
}

/** The open operation of a tree, if any. */
export async function openOperationOf(db: TreesDb, treeId: string): Promise<OperationRow | null> {
  return (
    (await db
      .selectFrom('device_operations')
      .selectAll()
      .where('tree_id', '=', treeId)
      .where('status', 'in', ['queued', 'running'])
      .executeTakeFirst()) ?? null
  );
}

// ── the audit ──────────────────────────────────────────────────────────────────────────────────────

/** Every wipe (and create, sync, push) is written to the device's event log (`machine_events`; `hub` for the hub). */
export async function audit(
  db: TreesDb,
  machineId: string | null,
  actorId: string | null,
  action: string,
  details: Readonly<Record<string, unknown>>,
): Promise<void> {
  await db
    .insertInto('machine_events')
    .values({ machine_id: machineId ?? 'hub', actor_id: actorId, action, details: JSON.stringify(details) })
    .execute();
}

// ── the view ───────────────────────────────────────────────────────────────────────────────────────

function inputsOf(raw: unknown): WorkingTreeInputsState | null {
  const value = typeof raw === 'string' ? (JSON.parse(raw) as unknown) : raw;
  if (typeof value !== 'object' || value === null) return null;
  const state = value as { linked?: unknown; missing?: unknown };
  const list = (entry: unknown): string[] =>
    Array.isArray(entry) ? entry.filter((item): item is string => typeof item === 'string') : [];
  return { linked: list(state.linked), missing: list(state.missing) };
}

const iso = (value: Date | string | null): string | null =>
  value === null ? null : (value instanceof Date ? value : new Date(value)).toISOString();

/** A row as the contract shows it. */
export function viewOf(
  row: TreeRow,
  device: { readonly name: string; readonly online: boolean },
  canChange: boolean,
): WorkingTree {
  return {
    id: row.id,
    projectId: row.project_id,
    machineId: row.machine_id,
    deviceName: device.name,
    deviceOnline: device.online,
    location: row.location,
    path: row.path,
    branch: row.branch,
    baseCommit: row.base_commit,
    syncedCommit: row.synced_commit,
    headCommit: row.head_commit,
    dirtyFiles: row.dirty_files,
    ahead: row.ahead,
    behind: row.behind,
    purpose: row.purpose,
    owner: { laneId: row.lane_id, sessionId: row.session_id },
    status: row.status,
    lastSeenAt: iso(row.last_seen_at),
    createdAt: iso(row.created_at) ?? new Date(0).toISOString(),
    wipedAt: iso(row.wiped_at),
    wipeError: row.wipe_error,
    inputs: inputsOf(row.inputs),
    canChange,
  };
}
