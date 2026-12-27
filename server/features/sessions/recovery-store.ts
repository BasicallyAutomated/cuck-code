/**
 * Usage recovery (migration 0041): the durable state that lets a chat continue its saved conversation after a harness
 * usage limit (Auto Resume), and the per-account holds that keep automation off an account until its usage resets.
 * Durable so a restart keeps the schedule; `generation` names the run (a new failure or a Cancel bumps
 * `agent_sessions.recovery_generation`, so a stale timer recognises it was replaced), and `claimRecovery` is the
 * atomic flip that stops two timers (or a restart) from running the same recovery twice.
 */
import type { CodeSessionRecovery } from '../../../src/api/contract/index.ts';
import type { AppServices } from '../../core/module.ts';
import { asOwner, sessionsDb, type SessionOwner } from './store.ts';

/** A stored recovery row as the table answers it (migration 0041): ISO UTC text, ids as text. */
interface RecoveryRow {
  generation: number;
  state: 'waiting' | 'running';
  run_at: string;
  account_id: string | null;
  failed_turn_id: string;
}

/** A stored row as the contract's `CodeSessionRecovery` (the same fields in camelCase). */
const toRecovery = (row: RecoveryRow): CodeSessionRecovery => ({
  generation: row.generation,
  state: row.state,
  runAt: row.run_at,
  accountId: row.account_id,
  failedTurnId: row.failed_turn_id,
});

const RECOVERY_COLUMNS = ['generation', 'state', 'run_at', 'account_id', 'failed_turn_id'] as const;

/** The chat's pending recovery, or null when none is scheduled (its row is gone). */
export async function recoveryOf(
  services: AppServices,
  owner: SessionOwner,
  sessionId: string,
): Promise<CodeSessionRecovery | null> {
  const row = await asOwner(services, owner, (db) =>
    db.selectFrom('session_recoveries').select(RECOVERY_COLUMNS).where('session_id', '=', sessionId).executeTakeFirst(),
  );
  return row === undefined ? null : toRecovery(row);
}

/**
 * Schedules the chat's recovery for `runAt` (a newer failure replaces an older schedule): `recovery_generation` is
 * bumped and the row upserted as 'waiting' with the new generation, in ONE transaction — `asOwner`'s callback runs
 * inside the request transaction (store.ts: "in its own transaction"), so the bump and the upsert commit or roll
 * back together, and no timer holding an older generation can claim the row.
 */
export async function scheduleRecovery(
  services: AppServices,
  owner: SessionOwner,
  sessionId: string,
  input: { readonly runAt: Date; readonly accountId: string | null; readonly failedTurnId: string },
): Promise<CodeSessionRecovery> {
  return asOwner(services, owner, async (db) => {
    const bumped = await db
      .updateTable('agent_sessions')
      .set((eb) => ({ recovery_generation: eb('recovery_generation', '+', 1) }))
      .where('id', '=', sessionId)
      .returning('recovery_generation')
      .executeTakeFirstOrThrow();
    const generation = bumped.recovery_generation; // an integer column: a number as it comes
    const values = {
      session_id: sessionId,
      generation,
      state: 'waiting',
      run_at: input.runAt.toISOString(),
      account_id: input.accountId,
      failed_turn_id: input.failedTurnId,
    } satisfies RecoveryRow & { session_id: string };
    const row = await db
      .insertInto('session_recoveries')
      .values(values)
      .onConflict((conflict) => conflict.column('session_id').doUpdateSet(values))
      .returning(RECOVERY_COLUMNS)
      .executeTakeFirstOrThrow();
    return toRecovery(row);
  });
}

/**
 * Cancels the chat's pending recovery: the generation is bumped (so a scheduled job holding the old generation sees
 * it is stale and does nothing) and the row deleted, in one transaction.
 */
export async function cancelRecovery(services: AppServices, owner: SessionOwner, sessionId: string): Promise<void> {
  await asOwner(services, owner, async (db) => {
    await db
      .updateTable('agent_sessions')
      .set((eb) => ({ recovery_generation: eb('recovery_generation', '+', 1) }))
      .where('id', '=', sessionId)
      .execute();
    await db.deleteFrom('session_recoveries').where('session_id', '=', sessionId).execute();
  });
}

/**
 * Claims the recovery for the timer that holds `generation`: the row flips 'waiting' → 'running' ONLY while its
 * generation still equals `generation` (one UPDATE … WHERE session_id, generation, state='waiting'; null when no row
 * changed — a replaced schedule, a Cancel, or another timer already claimed it). This is what stops two timers or a
 * restart from running the same recovery twice.
 */
export async function claimRecovery(
  services: AppServices,
  owner: SessionOwner,
  sessionId: string,
  generation: number,
): Promise<CodeSessionRecovery | null> {
  const row = await asOwner(services, owner, (db) =>
    db
      .updateTable('session_recoveries')
      .set({ state: 'running' })
      .where('session_id', '=', sessionId)
      .where('generation', '=', generation)
      .where('state', '=', 'waiting')
      .returning(RECOVERY_COLUMNS)
      .executeTakeFirst(),
  );
  return row === undefined ? null : toRecovery(row);
}

/** Clears the recovery once its continuation ran (or gave up): the row is deleted only if its generation still equals `generation` (a newer failure's schedule survives). */
export async function finishRecovery(
  services: AppServices,
  owner: SessionOwner,
  sessionId: string,
  generation: number,
): Promise<void> {
  await asOwner(services, owner, (db) =>
    db
      .deleteFrom('session_recoveries')
      .where('session_id', '=', sessionId)
      .where('generation', '=', generation)
      .execute(),
  );
}

/**
 * Puts a claimed recovery back in the queue for another try (a reschedule to `runAt`, or a failed continuation the
 * job queue will redeliver): the row flips 'running' → 'waiting' and its run_at moves, ONLY while its generation
 * still equals `generation`. True when a row changed.
 */
export async function retryRecovery(
  services: AppServices,
  owner: SessionOwner,
  sessionId: string,
  generation: number,
  runAt: Date,
): Promise<boolean> {
  const row = await asOwner(services, owner, (db) =>
    db
      .updateTable('session_recoveries')
      .set({ state: 'waiting', run_at: runAt.toISOString() })
      .where('session_id', '=', sessionId)
      .where('generation', '=', generation)
      .returning(RECOVERY_COLUMNS)
      .executeTakeFirst(),
  );
  return row !== undefined;
}

/**
 * Holds an account off automation until `resetsAt` (null: the reset is unknown — it stays unavailable to automation
 * until a successful use or a manual reset). The rows are per-account, not per-person: they are written on the bare
 * handle (`services.db`, the one outside a request's transaction that the job worker and system routes use, core/module.ts),
 * like the other account-wide reads (../accounts/model-lists.ts), since no one's request scopes them and tenancy
 * ignores its scope in this build (core/db/tenancy.ts, L.12).
 */
export async function holdAccount(
  services: AppServices,
  accountId: string,
  resetsAt: Date | null,
  now: Date,
): Promise<void> {
  const values = {
    account_id: accountId,
    resets_at: resetsAt === null ? null : resetsAt.toISOString(),
    held_at: now.toISOString(),
  };
  await sessionsDb(services.db)
    .insertInto('account_automation_holds')
    .values(values)
    .onConflict((conflict) => conflict.column('account_id').doUpdateSet(values))
    .execute();
}

/** Drops the account's hold: a manual reset or a successful use (a hold nobody placed is a no-op). */
export async function releaseAccountHold(services: AppServices, accountId: string): Promise<void> {
  await sessionsDb(services.db).deleteFrom('account_automation_holds').where('account_id', '=', accountId).execute();
}

/** Every held account: id → the reset instant, null when unknown (stays unavailable to automation until released). */
export async function accountHolds(services: AppServices): Promise<ReadonlyMap<string, Date | null>> {
  const rows = await sessionsDb(services.db)
    .selectFrom('account_automation_holds')
    .select(['account_id', 'resets_at'])
    .execute();
  const holds = new Map<string, Date | null>();
  for (const row of rows) holds.set(row.account_id, row.resets_at === null ? null : new Date(row.resets_at));
  return holds;
}

/**
 * Whether automation may use the account now: true when there is no hold, or the hold's known reset is at or before
 * `now`; false for an unknown (null) reset or a reset still in the future. A hold never blocks manual use.
 */
export function automationAvailable(holds: ReadonlyMap<string, Date | null>, accountId: string, now: Date): boolean {
  if (!holds.has(accountId)) return true;
  // `Map.get` answers `Date | null | undefined`: null is an unknown reset (unavailable), undefined would mean the
  // hold vanished between the `has` and the `get` (also unavailable). Only a known reset at or before `now` opens.
  const resetsAt = holds.get(accountId);
  return resetsAt !== null && resetsAt !== undefined && resetsAt.getTime() <= now.getTime();
}
