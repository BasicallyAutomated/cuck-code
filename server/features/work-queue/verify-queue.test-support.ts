/**
 * verify-queue's fixtures (A2b.1): a table that records every step's effect WITHOUT a unique key (so a doubled step
 * shows as two rows instead of an error), the recording executor that writes it, a harness module that wires the
 * queue for a test server (manual ticks, a short lease), and the person and project a run belongs to.
 */
import { sql, type Kysely } from 'kysely';
import type { RunWork } from '@cuckcode/agent-runtime';
import type { CoreTables } from '../../core/db/database.ts';
import { defineModule, type AppServices, type ServerModule } from '../../core/module.ts';
import type { Signed, TestServer } from '../../test/harness.ts';
import { LOCAL_ORG_ID } from '../auth/local.ts';
import type { RunExecutor } from './runner.ts';
import { configureWorkQueue, setRunExecutor, type WorkQueueOptions } from './state.ts';
import type { ParkCheck } from './park.ts';

export const EFFECTS_TABLE = 'verify_queue_effects';

export async function createEffectsTable(db: Kysely<CoreTables>): Promise<void> {
  await sql`create table if not exists verify_queue_effects (
    run_id uuid not null, step integer not null, holder text not null, at timestamptz not null default (now())
  )`.execute(db);
}

export interface Effect {
  readonly runId: string;
  readonly step: number;
}

export async function effectsOf(db: Kysely<CoreTables>): Promise<Effect[]> {
  const result = await sql<{ run_id: string; step: number }>`select run_id, step from verify_queue_effects`.execute(db);
  return result.rows.map((row) => ({ runId: row.run_id, step: row.step }));
}

/** Every (run, step) pair that has more than one effect: a doubled step. */
export function doubled(effects: readonly Effect[]): string[] {
  const seen = new Map<string, number>();
  for (const effect of effects) {
    const key = `${effect.runId}#${String(effect.step)}`;
    seen.set(key, (seen.get(key) ?? 0) + 1);
  }
  return [...seen].filter(([, n]) => n > 1).map(([key]) => key);
}

const sleep = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        reject(signal.reason instanceof Error ? signal.reason : new Error('aborted'));
      },
      { once: true },
    );
  });

export const stepOf = (checkpoint: string | null): number =>
  checkpoint === null ? 0 : Number(checkpoint.replace('step:', ''));

/**
 * Runs `steps` steps from the run's checkpoint, each `stepMs` long, each effect committed WITH its checkpoint
 * (`advance`). `durable: false` is the MUTANT: the effect commits on its own and the checkpoint after it, so a worker
 * that dies between the two leaves an effect its successor makes again.
 */
export function recordingExecutor(
  db: Kysely<CoreTables>,
  holder: string,
  options: { readonly steps: number; readonly stepMs: number; readonly durable?: boolean },
): RunExecutor {
  return async ({ row, signal, advance }) => {
    for (let step = stepOf(row.checkpoint) + 1; step <= options.steps; step += 1) {
      await sleep(options.stepMs, signal);
      const write = (into: Kysely<CoreTables>) =>
        sql`insert into verify_queue_effects (run_id, step, holder) values (${row.id}, ${step}, ${holder})`.execute(
          into,
        );
      if (options.durable === false) {
        await write(db);
        await sleep(options.stepMs, signal);
        await advance(`step:${String(step)}`);
      } else {
        await advance(`step:${String(step)}`, async (trx) => {
          await write(trx);
        });
      }
    }
  };
}

/** A module that wires the queue of a test server: timings, the park check, and executors per kind of work. */
export function queueHarness(wire: {
  readonly options?: Partial<WorkQueueOptions>;
  readonly parkCheck?: (services: AppServices) => ParkCheck;
  readonly executors?: (services: AppServices) => Partial<Record<RunWork['kind'], RunExecutor>>;
}): ServerModule {
  return defineModule({
    id: 'verify-queue-harness',
    http(_app, services) {
      configureWorkQueue(services, {
        // Manual: the test calls `tick`.
        pollMs: 3_600_000,
        sweepMs: 3_600_000,
        ...wire.options,
        ...(wire.parkCheck === undefined ? {} : { parkCheck: wire.parkCheck(services) }),
      });
      for (const [kind, executor] of Object.entries(wire.executors?.(services) ?? {})) {
        setRunExecutor(services, kind as RunWork['kind'], executor);
      }
    },
  });
}

export interface Owned {
  readonly me: Signed;
  readonly orgId: string;
  readonly projectId: string;
}

/** The one person, their organisation and an empty code project (L.11: nobody signs up; `_email` names nobody). */
export async function ownerOf(t: TestServer, _email: string): Promise<Owned> {
  const me = t.local;
  const project = await t.request('POST', '/v1/code/projects', {
    token: me.accessToken,
    body: { name: 'Queue', source: { kind: 'empty' } },
  });
  if (project.statusCode !== 200) throw new Error(`project: ${project.body}`);
  return { me, orgId: LOCAL_ORG_ID, projectId: project.json<{ id: string }>().id };
}
