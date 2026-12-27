/**
 * Server-side scheduled runs (A5.5): a schedule is a row the SERVER settles on its tick, so it fires while the
 * person's machine is off (no client is involved anywhere in this file). Each (schedule, slot) fires at most once:
 * the slot is claimed with a compare-and-swap on the last fired slot before the run is queued, and the queued run's
 * key repeats it, so two servers ticking together queue one run. A schedule fires AS its owner (the run carries the
 * owner's id; the work queue re-resolves what they may do).
 */
import { cronProblem, cronSlotKey, cronSlotToFire, type CronSpec } from './cron.ts';

export interface ScheduleDef {
  readonly id: string;
  readonly ownerId: string;
  readonly projectId: string;
  readonly prompt: string;
  readonly spec: CronSpec;
  readonly enabled: boolean;
  readonly createdAt: number;
  readonly lastSlot: number | null;
  /** Stop after this many runs (null = no limit). */
  readonly maxRuns: number | null;
  readonly runs: number;
}

export interface ScheduleStore {
  all(): Promise<readonly ScheduleDef[]>;
  insert(def: ScheduleDef): Promise<void>;
  remove(id: string, ownerId: string): Promise<boolean>;
  /** Moves lastSlot to `slot` only while it still equals `expected`; counts the run. False = someone else did. */
  claim(id: string, expected: number | null, slot: number): Promise<boolean>;
  disable(id: string): Promise<void>;
}

export interface QueuedScheduleRun {
  readonly key: string;
  readonly scheduleId: string;
  readonly ownerId: string;
  readonly projectId: string;
  readonly prompt: string;
  readonly slot: number;
}

export interface ScheduleRunSink {
  /** Queues the run (idempotent on `key`). */
  enqueue(run: QueuedScheduleRun): Promise<void>;
}

/** A store and a sink bound to one transaction (the claim and the queued run commit together, or neither). */
export interface ScheduleScope {
  readonly store: ScheduleStore;
  readonly sink: ScheduleRunSink;
}

export interface ScheduleDeps {
  readonly store: ScheduleStore;
  readonly sink: ScheduleRunSink;
  /**
   * Runs one schedule's claim, its queued run and its limit in ONE transaction (a database store: ./store.ts). Absent:
   * `store` and `sink` as they are (the memory store).
   */
  readonly within?: <T>(work: (scope: ScheduleScope) => Promise<T>) => Promise<T>;
  /** Test seam: a broken slot decision. Never set by the app. */
  readonly decide?: { readonly slot?: typeof cronSlotToFire; readonly claimed?: (won: boolean) => boolean };
}

export class ScheduleProblem extends Error {}

export async function createSchedule(
  store: ScheduleStore,
  input: Omit<ScheduleDef, 'enabled' | 'lastSlot' | 'runs'>,
): Promise<ScheduleDef> {
  const problem = cronProblem(input.spec);
  if (problem !== null) throw new ScheduleProblem(problem);
  if (input.prompt.trim() === '' || input.prompt.length > 4000)
    throw new ScheduleProblem('the prompt is 1 to 4000 characters');
  const def: ScheduleDef = { ...input, enabled: true, lastSlot: null, runs: 0 };
  await store.insert(def);
  return def;
}

/** One tick: fires every enabled schedule whose latest passed slot has not fired. Answers the runs it queued. */
export async function tickSchedules(deps: ScheduleDeps, now: number): Promise<readonly QueuedScheduleRun[]> {
  const queued: QueuedScheduleRun[] = [];
  for (const def of await deps.store.all()) {
    if (!def.enabled || (def.maxRuns !== null && def.runs >= def.maxRuns)) continue;
    const slot = (deps.decide?.slot ?? cronSlotToFire)(def.spec, now, def.lastSlot, def.createdAt);
    if (slot === null) continue;
    const within = deps.within ?? (<T>(work: (scope: ScheduleScope) => Promise<T>) => work(deps));
    const run = await within(async ({ store, sink }): Promise<QueuedScheduleRun | null> => {
      const won = await store.claim(def.id, def.lastSlot, slot);
      if (!(deps.decide?.claimed ?? ((w: boolean) => w))(won)) return null;
      const fired: QueuedScheduleRun = {
        key: cronSlotKey(def.id, slot),
        scheduleId: def.id,
        ownerId: def.ownerId,
        projectId: def.projectId,
        prompt: def.prompt,
        slot,
      };
      await sink.enqueue(fired);
      if (def.maxRuns !== null && def.runs + 1 >= def.maxRuns) await store.disable(def.id);
      return fired;
    });
    if (run !== null) queued.push(run);
  }
  return queued;
}

/** An in-memory store: the tests' and the verifier's, and the shape a database store keeps. */
export function memoryScheduleStore(): ScheduleStore & { readonly rows: Map<string, ScheduleDef> } {
  const rows = new Map<string, ScheduleDef>();
  return {
    rows,
    all: () => Promise.resolve([...rows.values()].map((r) => ({ ...r }))),
    insert: (def) => {
      rows.set(def.id, def);
      return Promise.resolve();
    },
    remove: (id, ownerId) => Promise.resolve(rows.get(id)?.ownerId === ownerId && rows.delete(id)),
    claim: (id, expected, slot) => {
      const row = rows.get(id);
      if (row === undefined) return Promise.resolve(false);
      if (row.lastSlot !== expected) return Promise.resolve(false);
      rows.set(id, { ...row, lastSlot: slot, runs: row.runs + 1 });
      return Promise.resolve(true);
    },
    disable: (id) => {
      const row = rows.get(id);
      if (row !== undefined) rows.set(id, { ...row, enabled: false });
      return Promise.resolve();
    },
  };
}
