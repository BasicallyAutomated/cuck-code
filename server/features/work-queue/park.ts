/**
 * Why a run should wait instead of running (A2b.1; § AI spend › Strict by default). Asked before a claimed run starts
 * and again by the resume sweep for every parked run, so a run resumes by itself once what held it is cleared:
 *
 *  - `budget`: what its ledger context spent since it was queued reached its `maxCostUsd` (a person raises the cap
 *    and resumes it, or it stays parked);
 *  - `account_limit`: it is pinned to ONE account, and that account is at its vendor's limit (resumes when the limit
 *    is over: `limited_until` passes, or the account is put back);
 *  - `strict_pool_used_up`: every account of its own pool is used up. It never borrows another company's account to
 *    get going (resumes when one of the pool's accounts comes back).
 *
 * `waiting_on_person` and `machine_busy` are parked by the work itself (a question, a reservation) and resumed by
 * the answer; the sweep leaves them alone.
 */
import { chooseAccount, type AccountRef } from '@cuckcode/model-routing';
import type { ParkReason } from '@cuckcode/agent-runtime';
import { sql } from 'kysely';
import { withTenant } from '../../core/db/tenancy.ts';
import type { AppServices } from '../../core/module.ts';
import { sealingKey } from '../accounts/context.ts';
import { accountsDb, toAccountRef } from '../accounts/repo.ts';
import { applicablePools, usableAccounts, type AccountsEnv } from '../accounts/service.ts';
import { ledgerDb } from '../ledger/repo.ts';
import { json, type WorkRunRow } from './repo.ts';

export type ParkCheck = (row: WorkRunRow) => Promise<ParkReason | null>;

/** The spend of the run's own ledger context since it was queued (system scope: the run's own rows, by person). */
async function spentSince(services: AppServices, row: WorkRunRow): Promise<number> {
  const ledger = json(row.ledger);
  let query = ledgerDb(services.db)
    .selectFrom('ai_ledger')
    .select(sql<string | null>`sum(cost_usd)`.as('spent'))
    .where('user_id', '=', row.user_id)
    .where('created_at', '>=', row.enqueued_at);
  if (ledger.kind === 'automationRun') query = query.where(sql<string>`context->>'runId'`, '=', ledger.runId);
  else if ('sessionId' in ledger) query = query.where('session_id', '=', ledger.sessionId);
  else query = query.where('project_id', '=', ledger.projectId);
  const result = await query.executeTakeFirst();
  return Number(result?.spent ?? 0);
}

async function budgetReason(services: AppServices, row: WorkRunRow): Promise<ParkReason | null> {
  const cap = json(row.budget).maxCostUsd;
  if (cap === null) return null;
  const spentUsd = await spentSince(services, row);
  return spentUsd >= cap ? { kind: 'budget', spentUsd, capUsd: cap } : null;
}

/** The pool and account half, in the person's organisation (the accounts' row-level security applies). */
async function accountReason(services: AppServices, row: WorkRunRow): Promise<ParkReason | null> {
  const orgId = row.org_id;
  if (orgId === null) return null;
  return withTenant(services.db, { userId: row.user_id, orgId }, async (trx) => {
    const now = services.now();
    const env: AccountsEnv = { db: trx, key: sealingKey(services), now: services.now };
    const pools = await applicablePools(env, { userId: row.user_id }, row.project_id);
    // `manager: false`: only what the PERSON may use counts; an admin's own reach is not the run's.
    const usable = await usableAccounts(env, { userId: row.user_id, orgId, manager: false, roleId: '' });
    const accounts = new Map<string, AccountRef>(usable.map((account) => [account.id, toAccountRef(account, now)]));
    const named = row.named_account_id;
    if (named !== null) {
      const choice = chooseAccount(pools, accounts, {
        modelId: null,
        now: now.toISOString(),
        namedAccountId: named,
      });
      if (choice.kind !== 'refused' || choice.why !== 'named-account-unavailable') return null;
      const account = await accountsDb(trx)
        .selectFrom('ai_accounts')
        .select('limited_until')
        .where('id', '=', named)
        .executeTakeFirst();
      return { kind: 'account_limit', accountId: named, until: account?.limited_until?.getTime() ?? null };
    }
    const own = pools.find((pool) => pool.accountIds.length > 0);
    if (own === undefined) return null;
    const choice = chooseAccount(pools, accounts, { modelId: null, now: now.toISOString() });
    if (choice.kind !== 'park' || choice.reason === 'no-account') return null;
    return {
      kind: 'strict_pool_used_up',
      poolId: `${own.level}:${own.ownerId ?? ''}`,
      until: choice.until === null ? null : Date.parse(choice.until),
    };
  });
}

/** The default check: budget first (cheapest to clear by hand), then the account and the pool. */
export function defaultParkCheck(services: AppServices): ParkCheck {
  return async (row) => (await budgetReason(services, row)) ?? (await accountReason(services, row));
}

/** The reasons the sweep re-checks by itself (the others wait for their answer). */
export const SELF_CLEARING: ReadonlySet<ParkReason['kind']> = new Set([
  'budget',
  'account_limit',
  'strict_pool_used_up',
]);
