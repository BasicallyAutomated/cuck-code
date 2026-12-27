/**
 * The app default pool on a fresh install (L.22's remains, AR.4's quickstart): a plain `cuck` with `ANTHROPIC_API_KEY`
 * (or Fireworks', or OpenAI's) set must be able to run a turn without the person first opening Settings › AI accounts.
 * So at start, when the app default pool (the one person's own, `level: 'person'`) does not exist yet or names no
 * account, it is set to the accounts the environment provides (./env-accounts.ts), in the default order (subscriptions
 * first, then keys: `defaultOrder`).
 *
 *  - Seed only when empty, or when the pool holds nothing but the environment's own accounts: a key added to the
 *    environment later then joins it, at the end (2026-11-18: a first launch with only FIREWORKS_API_KEY seeded the
 *    pool with Fireworks alone, and every later launch with ANTHROPIC_API_KEY too kept it, so Anthropic's models had
 *    no account). A pool with any account the person stored is theirs and never touched, so their edits win on every
 *    relaunch. An environment account the person took out of an all-environment pool comes back on the next launch
 *    that has its key: to keep it out, put a stored account in the pool. Run again with the same environment it
 *    writes nothing (idempotent).
 *  - Only the environment's accounts of THIS person, into THIS person's pool: never a project's pool, never another
 *    pool's account, never a fallback. With no key in the environment nothing is written and the work still parks
 *    with "No account can pay for this work." (the honest answer).
 *  - The pool names the environment accounts' fixed ids, never a key. The keys stay where they came from (held in
 *    memory by `LayeredVault`, never sealed into `ai_account_secrets`) and nothing here logs or returns one: the log
 *    line names the vendors and a count.
 */
import { defaultOrder } from '@cuckcode/model-routing';
import type { AppServices } from '../../core/module.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID } from '../auth/local.ts';
import { sealingKey } from './context.ts';
import { envAccountsFor, isEnvAccountId } from './env-accounts.ts';
import { accountsDb, listOf, toAccountRef } from './repo.ts';
import type { AccountsEnv } from './service.ts';

/** What the seed did: `seeded` with the ids it wrote, or why it left the pool alone. */
export type SeedOutcome =
  | { readonly kind: 'seeded'; readonly accountIds: readonly string[] }
  | { readonly kind: 'kept'; readonly why: 'pool-set' | 'no-environment-key' };

/**
 * The decision, pure: the pool's current account ids (null: no pool yet), the environment's account ids in the order
 * to use them, and which ids are the environment's. Seeds an empty or missing pool with them, and adds the missing
 * ones to a pool of only environment accounts (its own order kept, the new ones after); a pool with any other account
 * is the person's and is kept.
 */
export function seedDecision(
  current: readonly string[] | null,
  fromEnvironment: readonly string[],
  isEnvironment: (accountId: string) => boolean = isEnvAccountId,
): SeedOutcome {
  if (current !== null && current.length > 0) {
    if (!current.every(isEnvironment)) return { kind: 'kept', why: 'pool-set' };
    const added = fromEnvironment.filter((id) => !current.includes(id));
    if (added.length === 0) return { kind: 'kept', why: 'pool-set' };
    return { kind: 'seeded', accountIds: [...current, ...added] };
  }
  if (fromEnvironment.length === 0) return { kind: 'kept', why: 'no-environment-key' };
  return { kind: 'seeded', accountIds: [...fromEnvironment] };
}

/** Sets the person's app default pool from the environment's accounts when it is empty (see the file comment). */
export async function seedDefaultPool(
  env: AccountsEnv,
  person: { readonly userId: string; readonly orgId: string },
): Promise<SeedOutcome> {
  const db = accountsDb(env.db);
  const now = env.now();
  const rows = envAccountsFor(env.key)
    .map((account) => account.row)
    .filter((row) => row.owner_user_id === person.userId && row.org_id === person.orgId);
  const refs = new Map(rows.map((row) => [row.id, toAccountRef(row, now)]));
  const ordered = defaultOrder(
    rows.map((row) => row.id),
    refs,
  );
  const existing = await db
    .selectFrom('ai_pools')
    .selectAll()
    .where('org_id', '=', person.orgId)
    .where('level', '=', 'person')
    .where('owner_id', '=', person.userId)
    .executeTakeFirst();
  const outcome = seedDecision(existing === undefined ? null : listOf(existing.account_ids), ordered);
  if (outcome.kind !== 'seeded') return outcome;
  if (existing === undefined) {
    await db
      .insertInto('ai_pools')
      .values({
        org_id: person.orgId,
        level: 'person',
        owner_id: person.userId,
        account_ids: [...outcome.accountIds],
        borrow_level: null,
        borrow_owner_id: null,
        updated_at: now,
      })
      // A pool written between the read and here is the person's: it stays.
      .onConflict((conflict) => conflict.columns(['org_id', 'level', 'owner_id']).doNothing())
      .execute();
  } else {
    // The pool keeps its own borrow setting; only its account list is filled (or the new environment keys added).
    await db
      .updateTable('ai_pools')
      .set({ account_ids: [...outcome.accountIds], updated_at: now })
      .where('org_id', '=', person.orgId)
      .where('level', '=', 'person')
      .where('owner_id', '=', person.userId)
      .execute();
  }
  return outcome;
}

/**
 * The start-up step (the module's `afterMigrate`): the one local person's app default. Never throws, so a failed seed
 * never keeps the app from starting (the work then parks, as it did before).
 */
export async function seedDefaultPoolOnStart(services: AppServices): Promise<void> {
  try {
    const env: AccountsEnv = { db: services.db, key: sealingKey(services), now: services.now };
    const outcome = await seedDefaultPool(env, { userId: LOCAL_USER_ID, orgId: LOCAL_ORG_ID });
    if (outcome.kind === 'seeded') {
      const vendors = envAccountsFor(env.key)
        .filter((account) => outcome.accountIds.includes(account.row.id))
        .map((account) => account.row.vendor);
      services.log.info(
        { accounts: outcome.accountIds.length, vendors },
        'accounts: the app default pool now pays with the keys from the environment',
      );
    }
  } catch (error) {
    services.log.error({ err: error }, 'accounts: could not set the app default pool from the environment');
  }
}
