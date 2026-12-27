/**
 * The queue's per-server state: the store, the executors each kind of work runs through, the park check and the
 * worker. One per app (keyed by its services, like the sessions' live registry), so two test servers in one process
 * never share a worker. Other modules register their executor at build time (`setRunExecutor` in their `http`
 * hook); the worker starts when the server is ready (./module.ts).
 */
import { hostname } from 'node:os';
import { randomUUID } from 'node:crypto';
import { sql } from 'kysely';
import type { RunWork } from '@cuckcode/agent-runtime';
import type { AppServices } from '../../core/module.ts';
import { moduleRuns } from '../../core/running-modules.ts';
import { defaultParkCheck, type ParkCheck } from './park.ts';
import type { QueueRunner, RunExecutor, RunnerOptions } from './runner.ts';
import { PgWorkQueue } from './store.ts';

export interface WorkQueueOptions extends RunnerOptions {
  /** How often the resume sweep runs (expired leases back to queued, parked runs re-checked). */
  readonly sweepMs: number;
}

export const WORK_QUEUE_DEFAULTS: Omit<WorkQueueOptions, 'holder'> = {
  leaseMs: 30_000,
  pollMs: 1_000,
  concurrency: 4,
  sweepMs: 60_000,
};

export interface WorkQueueState {
  readonly queue: PgWorkQueue;
  readonly executors: Map<RunWork['kind'], RunExecutor>;
  options: WorkQueueOptions;
  parkCheck: ParkCheck;
  /**
   * Whether the inbox item a run parked `waiting_on_person` names is still open (the person can still answer it).
   * False when it is gone, resolved or dismissed: then nothing will ever answer it and the sweep checks the park again.
   */
  personWaitOpen: (attentionId: string) => Promise<boolean>;
  /**
   * The sessions answering a reply in this process now (../sessions/live.ts): a queued turn of one that has not
   * started waits in the queue until the session is idle (./waits.ts). None until the module's http hook wires the
   * live turns.
   */
  answering: () => ReadonlySet<string>;
  runner: QueueRunner | null;
}

/**
 * An attention item is open while its row exists with status `open`. Without the attention module (a local build that
 * leaves it out) there is no inbox to answer in: unknown, so the run stays as it is (true).
 */
async function attentionItemOpen(services: AppServices, attentionId: string): Promise<boolean> {
  if (!moduleRuns(services, 'attention')) return true;
  const row = await sql<{ status: string }>`select status from attention_items where id = ${attentionId}`.execute(
    services.db,
  );
  return row.rows[0]?.status === 'open';
}

const states = new WeakMap<AppServices, WorkQueueState>();

export function workQueueOf(services: AppServices): WorkQueueState {
  let state = states.get(services);
  if (state === undefined) {
    state = {
      queue: new PgWorkQueue(services.db, services.now),
      executors: new Map(),
      options: { ...WORK_QUEUE_DEFAULTS, holder: `${hostname()}:${String(process.pid)}:${randomUUID().slice(0, 8)}` },
      parkCheck: defaultParkCheck(services),
      personWaitOpen: (attentionId) => attentionItemOpen(services, attentionId),
      answering: () => new Set(),
      runner: null,
    };
    states.set(services, state);
  }
  return state;
}

/** The executor `kind` of work runs through on this server (the last registration wins). */
export function setRunExecutor(services: AppServices, kind: RunWork['kind'], executor: RunExecutor): void {
  workQueueOf(services).executors.set(kind, executor);
}

/** Changes the worker's timings or the park check before it starts (tests, the verifier's child server). */
export function configureWorkQueue(
  services: AppServices,
  change: Partial<WorkQueueOptions> & { readonly parkCheck?: ParkCheck },
): void {
  const state = workQueueOf(services);
  const { parkCheck, ...options } = change;
  state.options = { ...state.options, ...options };
  if (parkCheck !== undefined) state.parkCheck = parkCheck;
}
