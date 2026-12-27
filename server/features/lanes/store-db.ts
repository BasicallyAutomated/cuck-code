/**
 * The lanes' persisted store (A2.21's open sub-line "lane records in memory (a `cuck_lanes` table)"; devices D5):
 * `CuckLane` records kept past a restart in ./migrations/0001_cuck_lanes.sql. The table is read ONCE when the app
 * starts (`load`, the lanes module's ready hook) and the records are then served from memory, every write a whole-
 * record compare-and-swap on `version` there (like ./store.ts) and written behind to the table in order (`flush`
 * waits for it). Why behind: lanes are opened, read and closed from inside request transactions (a task's branch, the
 * lanes view), and SQLite's one connection would wait for itself if the store queried the app's handle there. With
 * the records in the table, the hourly cleanup sees every project's ended lanes after a restart, not only the projects
 * this process opened since it started (./workspace.ts).
 */
import type { Kysely, Selectable } from 'kysely';
import type { PermissionMode } from '../../../src/api/contract/agent-parts.ts';
import type { LaneStatus, LaneWorker, TestJobStatus } from '../../../src/api/contract/agents.ts';
import type { CoreTables } from '../../core/db/database.ts';
import type { CuckLane, LaneStore } from './store.ts';

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs T to be a Record
export type LanesTables = {
  cuck_lanes: {
    id: string;
    project_id: string;
    title: string;
    branch: string;
    base: string;
    base_commit: string;
    tree_path: string;
    machine_id: string | null;
    lease_id: string | null;
    workers: unknown;
    opened_by: string | null;
    mode: PermissionMode;
    claims: unknown;
    status: LaneStatus;
    depends_on: unknown;
    last_test: unknown;
    created_at: Date;
    updated_at: Date;
    ended_at: Date | null;
    tree_removed: boolean | number;
    version: number;
  };
};

type Row = Selectable<LanesTables['cuck_lanes']>;

export const lanesDb = (db: Kysely<CoreTables>) => db.$extendTables<LanesTables>();

/** A JSON column as written (a string) or as the driver parsed it. */
function json(raw: unknown): unknown {
  if (typeof raw !== 'string') return raw;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
}

const strings = (raw: unknown): string[] => {
  const value = json(raw);
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : [];
};

function workersOf(raw: unknown): LaneWorker[] {
  const value = json(raw);
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry: unknown): LaneWorker[] => {
    if (typeof entry !== 'object' || entry === null) return [];
    const worker = entry as Partial<LaneWorker>;
    if (worker.kind !== 'session' && worker.kind !== 'subagent' && worker.kind !== 'person') return [];
    if (typeof worker.id !== 'string' || typeof worker.name !== 'string') return [];
    return [{ kind: worker.kind, id: worker.id, name: worker.name }];
  });
}

function lastTestOf(raw: unknown): CuckLane['lastTest'] {
  const value = json(raw);
  if (typeof value !== 'object' || value === null) return null;
  const test = value as { status?: unknown; commit?: unknown };
  if (typeof test.status !== 'string' || typeof test.commit !== 'string') return null;
  return { status: test.status as TestJobStatus, commit: test.commit };
}

const at = (value: Date | string | null): number | null =>
  value === null ? null : (value instanceof Date ? value : new Date(value)).getTime();

export const laneOf = (row: Row): CuckLane => ({
  id: row.id,
  projectId: row.project_id,
  title: row.title,
  branch: row.branch,
  base: row.base,
  baseCommit: row.base_commit,
  tree: { path: row.tree_path === '-' ? '' : row.tree_path, machineId: row.machine_id, leaseId: row.lease_id },
  workers: workersOf(row.workers),
  openedBy: row.opened_by,
  mode: row.mode,
  claims: strings(row.claims),
  status: row.status,
  dependsOn: strings(row.depends_on),
  lastTest: lastTestOf(row.last_test),
  createdAt: at(row.created_at) ?? 0,
  updatedAt: at(row.updated_at) ?? 0,
  endedAt: at(row.ended_at),
  treeRemoved: Boolean(row.tree_removed),
  version: row.version,
});

/** The columns a write changes (everything but the id, the project and the creation time). */
const columns = (lane: CuckLane) => ({
  title: lane.title,
  branch: lane.branch,
  base: lane.base,
  base_commit: lane.baseCommit,
  // A worker lane's tree has no folder on the hub until it is placed: the column wants one character at least.
  tree_path: lane.tree.path === '' ? '-' : lane.tree.path,
  machine_id: lane.tree.machineId,
  lease_id: lane.tree.leaseId ?? null,
  workers: JSON.stringify(lane.workers),
  opened_by: lane.openedBy,
  mode: lane.mode,
  claims: JSON.stringify(lane.claims),
  status: lane.status,
  depends_on: JSON.stringify(lane.dependsOn),
  last_test: lane.lastTest === null ? null : JSON.stringify(lane.lastTest),
  updated_at: new Date(lane.updatedAt),
  ended_at: lane.endedAt === null ? null : new Date(lane.endedAt),
  tree_removed: lane.treeRemoved,
});

export class PersistedLaneStore implements LaneStore {
  readonly #db: ReturnType<typeof lanesDb>;
  readonly #onMerged: ((lane: CuckLane) => void) | undefined;
  readonly #onError: (error: unknown) => void;
  readonly #lanes = new Map<string, CuckLane>();
  #loaded: Promise<void> | null = null;
  /** The table writes, in order: each waits for the one before (and for any request transaction holding SQLite). */
  #writes: Promise<void> = Promise.resolve();

  constructor(
    db: Kysely<CoreTables>,
    options: { readonly onMerged?: (lane: CuckLane) => void; readonly onError?: (error: unknown) => void } = {},
  ) {
    this.#db = lanesDb(db);
    this.#onMerged = options.onMerged;
    this.#onError = options.onError ?? (() => undefined);
  }

  /** Reads the table into memory once (call it outside any request transaction: the lanes module's ready hook). */
  load(): Promise<void> {
    this.#loaded ??= (async () => {
      const rows = await this.#db.selectFrom('cuck_lanes').selectAll().execute();
      for (const row of rows) if (!this.#lanes.has(row.id)) this.#lanes.set(row.id, laneOf(row));
    })();
    return this.#loaded;
  }

  /** Waits until every write so far is in the table. */
  flush(): Promise<void> {
    return this.#writes;
  }

  #persist(write: (db: ReturnType<typeof lanesDb>) => Promise<unknown>): void {
    this.#writes = this.#writes.then(async () => {
      try {
        await write(this.#db);
      } catch (error) {
        // The record stays right in memory; the next write of the lane writes its whole row again.
        this.#onError(error);
      }
    });
  }

  #upsert(lane: CuckLane): void {
    this.#persist((db) =>
      db
        .insertInto('cuck_lanes')
        .values({
          id: lane.id,
          project_id: lane.projectId,
          created_at: new Date(lane.createdAt),
          version: lane.version,
          ...columns(lane),
        })
        .onConflict((conflict) => conflict.column('id').doUpdateSet({ ...columns(lane), version: lane.version }))
        .execute(),
    );
  }

  insert(lane: CuckLane): Promise<void> {
    if (this.#lanes.has(lane.id)) return Promise.reject(new Error(`lane ${lane.id} exists`));
    this.#lanes.set(lane.id, lane);
    this.#upsert(lane);
    return Promise.resolve();
  }

  get(laneId: string): Promise<CuckLane | null> {
    return Promise.resolve(this.#lanes.get(laneId) ?? null);
  }

  listByProject(projectId: string): Promise<readonly CuckLane[]> {
    return Promise.resolve(
      [...this.#lanes.values()]
        .filter((lane) => lane.projectId === projectId)
        .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id)),
    );
  }

  /** Every lane that ended and still has its tree, across projects (the hourly cleanup). */
  endedWithTrees(): readonly CuckLane[] {
    return [...this.#lanes.values()].filter((lane) => lane.endedAt !== null && !lane.treeRemoved);
  }

  /** The lanes waiting on their base (the merge back's retries), and those queued, across projects (no git). */
  waitingOrReady(): readonly CuckLane[] {
    return [...this.#lanes.values()].filter((lane) => lane.status === 'waiting' || lane.status === 'ready');
  }

  /** The lanes being merged, across projects (no git): a run holds them, or one that ended left them (recovered). */
  merging(): readonly CuckLane[] {
    return [...this.#lanes.values()].filter((lane) => lane.status === 'merging');
  }

  /** The open lanes of a project, oldest first (no git). */
  openOfProject(projectId: string): readonly CuckLane[] {
    return [...this.#lanes.values()]
      .filter((lane) => lane.projectId === projectId && lane.status !== 'merged' && lane.status !== 'abandoned')
      .sort((a, b) => a.createdAt - b.createdAt);
  }

  replace(lane: CuckLane, expected: number): Promise<boolean> {
    const current = this.#lanes.get(lane.id);
    if (current?.version !== expected) return Promise.resolve(false);
    const written = { ...lane, version: expected + 1 };
    this.#lanes.set(lane.id, written);
    this.#upsert(written);
    if (written.status === 'merged' && current.status !== 'merged') {
      try {
        this.#onMerged?.(written);
      } catch {
        // An observer never breaks a merge.
      }
    }
    return Promise.resolve(true);
  }
}
