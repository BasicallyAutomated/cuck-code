/**
 * How a session recovers after a harness usage limit (2026-12-13; migration 0041):
 *
 *  - `autoResume`: when the harness's usage limit stops a turn, the session resumes itself once the
 *    account's reset time passes. Off by default.
 *  - `accountCycling` + `accountCycle`: instead of waiting for a single account to reset, the session
 *    cycles through a list of other accounts (at most `MAX_ACCOUNT_CYCLE`) in order. The current
 *    account is still eligible — it goes last, after the others have been tried. Off by default.
 *
 * Both settings are per-session (per chat): a chat that is fine with waiting keeps auto-resume off,
 * and a chat whose person wants to keep working through a limit can turn it on and name the cycle.
 *
 * `accountsToCycle` gives the order to try: the cycle list starting after `current`, wrapping round,
 * with `current` last (it is still eligible once the others are exhausted). If `current` is not in
 * the list, the list as-is.
 */
import type { Kysely } from 'kysely';
import type { CoreTables } from '../../core/db/database.ts';
import { sessionsDb } from './store.ts';

/** At most this many accounts in a cycle (a few extras for failover; not a directory). */
export const MAX_ACCOUNT_CYCLE = 32;

/**
 * A stored account-cycle list, cleaned: accepts an array or a JSON string of an array; keeps only
 * non-empty strings of at most 120 characters, distinct, in the given order, at most
 * `MAX_ACCOUNT_CYCLE`. Malformed input (not a JSON array, or a non-array after parse) returns [].
 */
export function cleanAccountCycle(value: unknown): string[] {
  let list: unknown = value;
  if (typeof value === 'string') {
    try {
      list = JSON.parse(value) as unknown;
    } catch {
      return [];
    }
  }
  if (!Array.isArray(list)) return [];
  const out: string[] = [];
  for (const entry of list) {
    if (typeof entry !== 'string' || entry.length === 0 || entry.length > 120 || out.includes(entry)) continue;
    out.push(entry);
    if (out.length >= MAX_ACCOUNT_CYCLE) break;
  }
  return out;
}

/** The recovery settings of a session (all off / empty for a session with none set). */
export interface RecoverySettings {
  readonly autoResume: boolean;
  readonly accountCycling: boolean;
  readonly accountCycle: readonly string[];
}

/** The default: everything off, empty cycle. */
export const NO_RECOVERY_SETTINGS: RecoverySettings = { autoResume: false, accountCycling: false, accountCycle: [] };

/** A stored boolean column reads `true` for the values `true` and `1` (Postgres boolean as number). */
const boolOf = (value: unknown): boolean => value === true || value === 1;

/** The session's recovery settings (NO_RECOVERY_SETTINGS for a session it cannot read). */
export async function recoverySettingsOf(db: Kysely<CoreTables>, sessionId: string): Promise<RecoverySettings> {
  const row = await sessionsDb(db)
    .selectFrom('agent_sessions')
    .select(['auto_resume', 'account_cycling', 'account_cycle'])
    .where('id', '=', sessionId)
    .executeTakeFirst();
  return row === undefined
    ? NO_RECOVERY_SETTINGS
    : {
        autoResume: boolOf(row.auto_resume),
        accountCycling: boolOf(row.account_cycling),
        accountCycle: cleanAccountCycle(row.account_cycle),
      };
}

/**
 * Sets what the patch names (absent: unchanged). An empty patch returns early with no query.
 * `accountCycle` is cleaned through `cleanAccountCycle` and stored as a JSON string.
 */
export async function setRecoverySettings(
  db: Kysely<CoreTables>,
  sessionId: string,
  patch: {
    readonly autoResume?: boolean;
    readonly accountCycling?: boolean;
    readonly accountCycle?: readonly string[];
  },
): Promise<void> {
  if (patch.autoResume === undefined && patch.accountCycling === undefined && patch.accountCycle === undefined) return;
  await sessionsDb(db)
    .updateTable('agent_sessions')
    .set({
      ...(patch.autoResume === undefined ? {} : { auto_resume: patch.autoResume }),
      ...(patch.accountCycling === undefined ? {} : { account_cycling: patch.accountCycling }),
      ...(patch.accountCycle === undefined
        ? {}
        : { account_cycle: JSON.stringify(cleanAccountCycle(patch.accountCycle)) }),
    })
    .where('id', '=', sessionId)
    .execute();
}

/**
 * The order to try accounts: the cycle list starting after `current`, wrapping round, with `current`
 * last (it is still eligible once the others have been tried). If `current` is not in the list, the
 * list as-is. An empty list is always [].
 *
 * Examples:
 *   cycle [a,b,c], current b -> [c,a,b]
 *   cycle [a,b,c], current x -> [a,b,c]   (x not in list)
 *   cycle [a,b,c], current c -> [a,b,c]   (wraps to start)
 *   cycle [],     current a -> []
 */
export const accountsToCycle = (settings: RecoverySettings, current: string | null): readonly string[] => {
  const cycle = settings.accountCycle;
  if (cycle.length === 0 || current === null) return cycle;
  const index = cycle.indexOf(current);
  if (index === -1) return cycle;
  // Start after `current`, wrap round, with `current` last.
  return [...cycle.slice(index + 1), ...cycle.slice(0, index + 1)];
};
