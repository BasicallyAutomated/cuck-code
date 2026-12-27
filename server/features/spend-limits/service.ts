/**
 * The spend limits' endpoints' work (src/api/contract/spend.ts): the list with each limit's progress, create, change,
 * remove, Resume, and the limit a session is parked on.
 *
 * Two limits are FOLDED in, never copied: an AI account's own budget (ai_accounts.budget_limit / budget_window, id
 * `account-budget:<account id>`, changed through the accounts service so its move-to-the-next-account behaviour stays
 * exactly as it was) and the AI policy's monthly ceiling (id `app-policy`, changed through the governance service;
 * it counts every priced call, so it shows `includeEquivalent: true`). A new account-scoped limit IS the account's
 * budget; a new app limit of dollars per month that stops IS the ceiling (while none is set); every other limit is a
 * row of spend_limits.
 *
 * Who: every member reads the list (every model call is held to it). An organisation manager (`org.manage`) changes
 * any limit; a project's manager (its owner, or `projects.manage` on an organisation project) changes that project's
 * limits; an admin of this app (`isServerAdmin`) changes all of them.
 */
import { randomUUID } from 'node:crypto';
import type { Kysely } from 'kysely';
import type {
  SpendLimit,
  SpendLimitDeleted,
  SpendLimitInput,
  SpendLimitList,
  SpendLimitPark,
  SpendLimitPatch,
  SpendLimitWithProgress,
} from '../../../src/api/contract/index.ts';
import { defaultActionFor, SPEND_LIMIT_DEFAULT_WARN_PCT } from '../../../src/api/contract/index.ts';
import { can, isServerAdmin, type Principal } from '../../core/auth/principal.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { conflict, forbidden, notFound, validation } from '../../core/errors.ts';
import { MANAGE_PERMISSION, actorOf } from '../accounts/context.ts';
import { isEnvAccountId } from '../accounts/env-accounts.ts';
import { spendIn, updateAccount, usableAccounts, type AccountsEnv } from '../accounts/service.ts';
import type { AccountRow } from '../accounts/repo.ts';
import { mayManage } from '../code/projects-service.ts';
import type { CodeProjectScope } from '../../../src/api/contract/index.ts';
import { loadPolicy } from '../governance/store.ts';
import { setAiPolicy } from '../governance/service.ts';
import { parkOf, progressOf, scopeLabelOf } from './check.ts';
import { claimEvent, readLimit, spendLimitDb, toSpendLimit, windowOf } from './repo.ts';
import { forgetLimits, sumOf, totalsFor, type SpendApp } from './totals.ts';

export const APP_POLICY_LIMIT_ID = 'app-policy';
export const ACCOUNT_LIMIT_PREFIX = 'account-budget:';

export interface SpendLimitsEnv extends SpendApp {
  readonly key: Buffer;
  /** Whether the governance module runs here (the AI policy's ceiling is folded in only then). */
  readonly governance: boolean;
}

const accountsEnv = (env: SpendLimitsEnv): AccountsEnv => ({ db: env.db, key: env.key, now: env.now });

function orgOf(principal: Principal): string {
  if (principal.org === null) throw validation('Pick an organisation first.');
  return principal.org.id;
}

interface ProjectPlace {
  readonly scope: CodeProjectScope;
  readonly ownerId: string | null;
  readonly orgId: string | null;
}

/**
 * Whether `principal` may change a limit of this scope: an organisation manager any; a project's manager (its
 * owner) that project's; an admin of this app all of them. Pure: the permission proof calls it directly.
 */
export function mayChangeLimit(
  principal: Principal,
  limit: { readonly scopeKind: SpendLimit['scopeKind'] },
  project: ProjectPlace | null,
): boolean {
  if (isServerAdmin(principal)) return true;
  if (can(principal, MANAGE_PERMISSION)) return true;
  if (limit.scopeKind !== 'project' || project === null) return false;
  return project.ownerId === principal.userId || mayManage(principal, project);
}

async function projectPlace(db: Kysely<CoreTables>, projectId: string): Promise<ProjectPlace | null> {
  const row = await db
    .$extendTables<{
      code_projects: { id: string; scope: CodeProjectScope; owner_id: string | null; org_id: string | null };
    }>()
    .selectFrom('code_projects')
    .select(['scope', 'owner_id', 'org_id'])
    .where('id', '=', projectId)
    .executeTakeFirst();
  return row === undefined ? null : { scope: row.scope, ownerId: row.owner_id, orgId: row.org_id };
}

async function requireMayChange(
  env: SpendLimitsEnv,
  principal: Principal,
  limit: { readonly scopeKind: SpendLimit['scopeKind']; readonly scopeId: string | null },
): Promise<void> {
  const project =
    limit.scopeKind === 'project' && limit.scopeId !== null ? await projectPlace(env.db, limit.scopeId) : null;
  if (limit.scopeKind === 'project' && project === null) throw notFound('That project');
  if (!mayChangeLimit(principal, limit, project)) throw forbidden('You cannot change this limit.');
}

// ── the folded limits ─────────────────────────────────────────────────────────────────────────────────────

const zeroTime = (at: Date | null, now: Date): string => (at ?? now).toISOString();

async function policyLimit(env: SpendLimitsEnv, orgId: string): Promise<SpendLimitWithProgress | null> {
  if (!env.governance) return null;
  const stored = await loadPolicy(env.db, orgId);
  const ceiling = stored.policy.monthlyUsdCeiling;
  if (ceiling === null) return null;
  const now = env.now();
  const limit: SpendLimit = {
    id: APP_POLICY_LIMIT_ID,
    scopeKind: 'app',
    scopeId: null,
    amountUsd: ceiling,
    amountTokens: null,
    window: 'month',
    action: 'stop',
    warnPct: SPEND_LIMIT_DEFAULT_WARN_PCT,
    // The ceiling compares every priced call of the month (../governance/store.ts › monthSpend).
    includeEquivalent: true,
    enabled: true,
    resumeUntil: null,
    source: 'app-policy',
    createdBy: null,
    createdAt: zeroTime(stored.updatedAt, now),
    updatedAt: zeroTime(stored.updatedAt, now),
  };
  const { start, end } = windowOf('month', now);
  const totals = await sumOf(env.db, { orgId, scopeKind: 'app', scopeId: null }, start, end);
  return { limit, progress: progressOf(limit, totals, now) };
}

const budgetOf = (row: AccountRow): { readonly limit: number; readonly window: 'day' | 'week' | 'month' } | null =>
  row.budget_limit === null || row.budget_window === null
    ? null
    : { limit: Number(row.budget_limit), window: row.budget_window };

async function accountLimit(env: SpendLimitsEnv, orgId: string, row: AccountRow): Promise<SpendLimitWithProgress> {
  const budget = budgetOf(row);
  if (budget === null) throw notFound('That account’s budget');
  const now = env.now();
  const limit: SpendLimit = {
    id: `${ACCOUNT_LIMIT_PREFIX}${row.id}`,
    scopeKind: 'account',
    scopeId: row.id,
    amountUsd: budget.limit,
    amountTokens: null,
    window: budget.window,
    // At its budget the account is passed over for the pool's next one (../accounts/billing.ts › syncBudgets).
    action: 'downgrade',
    warnPct: SPEND_LIMIT_DEFAULT_WARN_PCT,
    includeEquivalent: false,
    enabled: true,
    resumeUntil: null,
    source: 'account-budget',
    createdBy: null,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.created_at.toISOString(),
  };
  const { start, end } = windowOf(budget.window, now);
  const [spent, totals] = await Promise.all([
    spendIn(env.db, row.id, start, end),
    sumOf(env.db, { orgId, scopeKind: 'account', scopeId: row.id }, start, end),
  ]);
  // The dollars are the budget's own figure (what billing compares); tokens and the unpriced calls from the ledger.
  return { limit, progress: progressOf(limit, { ...totals, billedUsd: spent.spent ?? 0, equivalentUsd: 0 }, now) };
}

async function budgetedAccounts(env: SpendLimitsEnv, principal: Principal): Promise<AccountRow[]> {
  const rows = await usableAccounts(accountsEnv(env), actorOf(principal));
  return rows.filter((row) => !isEnvAccountId(row.id) && row.status !== 'revoked' && budgetOf(row) !== null);
}

async function accountRowOf(env: SpendLimitsEnv, principal: Principal, accountId: string): Promise<AccountRow> {
  const rows = await usableAccounts(accountsEnv(env), actorOf(principal));
  const row = rows.find((candidate) => candidate.id === accountId && !isEnvAccountId(candidate.id));
  if (row === undefined) throw notFound('That AI account');
  return row;
}

// ── the endpoints ─────────────────────────────────────────────────────────────────────────────────────────

export async function listLimits(env: SpendLimitsEnv, principal: Principal): Promise<SpendLimitList> {
  const orgId = orgOf(principal);
  const now = env.now();
  const own = await spendLimitDb(env.db)
    .selectFrom('spend_limits')
    .selectAll()
    .where('org_id', '=', orgId)
    .orderBy('created_at')
    .orderBy('id')
    .execute();
  const limits: SpendLimitWithProgress[] = [];
  const policy = await policyLimit(env, orgId);
  if (policy !== null) limits.push(policy);
  for (const row of own) {
    const limit = toSpendLimit(row);
    const totals = await totalsFor(env, limit.id, {
      orgId,
      scopeKind: limit.scopeKind,
      scopeId: limit.scopeId,
      window: limit.window,
    });
    limits.push({ limit, progress: progressOf(limit, totals, now) });
  }
  for (const row of await budgetedAccounts(env, principal)) limits.push(await accountLimit(env, orgId, row));
  return { limits };
}

/** Exactly one amount, checked again on the stored result (a patch can name one and keep the other). */
function checkOneAmount(amountUsd: number | null, amountTokens: number | null): void {
  if ((amountUsd === null) === (amountTokens === null))
    throw validation('A limit has exactly one amount: dollars or tokens.');
}

const ONLY_BUDGET =
  'An AI account’s limit is its budget: dollars per day, week or month; at it the pool’s next account pays.';
const ONLY_CEILING =
  'The app’s monthly ceiling is dollars per month and stops the work: change its amount, or remove it.';

export async function createLimit(
  env: SpendLimitsEnv,
  principal: Principal,
  input: SpendLimitInput,
): Promise<SpendLimit> {
  const orgId = orgOf(principal);
  await requireMayChange(env, principal, input);
  const action = input.action ?? defaultActionFor(input.scopeKind, input.scopeId);

  if (input.scopeKind === 'account') {
    if (
      input.amountUsd === undefined ||
      action !== 'downgrade' ||
      input.includeEquivalent === true ||
      input.enabled === false ||
      (input.warnPct !== undefined && input.warnPct !== SPEND_LIMIT_DEFAULT_WARN_PCT)
    )
      throw validation(ONLY_BUDGET);
    const row = await accountRowOf(env, principal, input.scopeId ?? '');
    if (budgetOf(row) !== null) throw conflict('That account already has a budget: change it instead.');
    await updateAccount(accountsEnv(env), actorOf(principal), row.id, {
      budget: { limit: input.amountUsd, currency: 'USD', window: input.window },
    });
    return (await accountLimit(env, orgId, await accountRowOf(env, principal, row.id))).limit;
  }

  if (
    env.governance &&
    input.scopeKind === 'app' &&
    input.window === 'month' &&
    input.amountUsd !== undefined &&
    action === 'stop' &&
    input.enabled !== false
  ) {
    const stored = await loadPolicy(env.db, orgId);
    if (stored.policy.monthlyUsdCeiling === null) {
      await setAiPolicy(env.db, principal, { ...stored.policy, monthlyUsdCeiling: input.amountUsd }, env.now());
      const folded = await policyLimit(env, orgId);
      if (folded !== null) return folded.limit;
    }
  }

  checkOneAmount(input.amountUsd ?? null, input.amountTokens ?? null);
  const now = env.now();
  const id = randomUUID();
  await spendLimitDb(env.db)
    .insertInto('spend_limits')
    .values({
      id,
      org_id: orgId,
      scope_kind: input.scopeKind,
      scope_id: input.scopeId,
      amount_usd: input.amountUsd === undefined ? null : String(input.amountUsd),
      amount_tokens: input.amountTokens ?? null,
      limit_window: input.window,
      action,
      warn_pct: input.warnPct ?? SPEND_LIMIT_DEFAULT_WARN_PCT,
      include_equivalent: input.includeEquivalent ?? false,
      enabled: input.enabled ?? true,
      resume_until: null,
      created_by: principal.userId,
      created_at: now,
      updated_at: now,
    })
    .execute();
  forgetLimits(env, orgId, id);
  return toSpendLimit(await ownRow(env, orgId, id));
}

async function ownRow(env: SpendLimitsEnv, orgId: string, id: string) {
  const row = await readLimit(env.db, orgId, id);
  if (row === null) throw notFound('That limit');
  return row;
}

export async function updateLimit(
  env: SpendLimitsEnv,
  principal: Principal,
  limitId: string,
  patch: SpendLimitPatch,
): Promise<SpendLimit> {
  const orgId = orgOf(principal);
  if (limitId === APP_POLICY_LIMIT_ID) {
    await requireMayChange(env, principal, { scopeKind: 'app', scopeId: null });
    const stored = await loadPolicy(env.db, orgId);
    if (!env.governance || stored.policy.monthlyUsdCeiling === null) throw notFound('That limit');
    const others = Object.entries(patch).filter(([field]) => field !== 'amountUsd');
    if (typeof patch.amountUsd !== 'number' || others.some(([field, value]) => !ceilingKeeps(field, value)))
      throw validation(ONLY_CEILING);
    await setAiPolicy(env.db, principal, { ...stored.policy, monthlyUsdCeiling: patch.amountUsd }, env.now());
    const folded = await policyLimit(env, orgId);
    if (folded === null) throw notFound('That limit');
    return folded.limit;
  }
  if (limitId.startsWith(ACCOUNT_LIMIT_PREFIX)) {
    const accountId = limitId.slice(ACCOUNT_LIMIT_PREFIX.length);
    await requireMayChange(env, principal, { scopeKind: 'account', scopeId: accountId });
    const row = await accountRowOf(env, principal, accountId);
    const budget = budgetOf(row);
    if (budget === null) throw notFound('That limit');
    const others = Object.entries(patch).filter(([field]) => field !== 'amountUsd' && field !== 'window');
    if (patch.amountUsd === null || others.some(([field, value]) => !budgetKeeps(field, value)))
      throw validation(ONLY_BUDGET);
    await updateAccount(accountsEnv(env), actorOf(principal), accountId, {
      budget: { limit: patch.amountUsd ?? budget.limit, currency: 'USD', window: patch.window ?? budget.window },
    });
    return (await accountLimit(env, orgId, await accountRowOf(env, principal, accountId))).limit;
  }

  const row = await ownRow(env, orgId, limitId);
  await requireMayChange(env, principal, { scopeKind: row.scope_kind, scopeId: row.scope_id });
  const current = toSpendLimit(row);
  // Switching unit: naming one amount and nulling the other (the schema allows that pair only).
  const named = (value: number | null | undefined): value is number => value !== undefined && value !== null;
  const amountUsd =
    patch.amountUsd !== undefined ? patch.amountUsd : named(patch.amountTokens) ? null : current.amountUsd;
  const amountTokens =
    patch.amountTokens !== undefined ? patch.amountTokens : named(patch.amountUsd) ? null : current.amountTokens;
  checkOneAmount(amountUsd, amountTokens);
  await spendLimitDb(env.db)
    .updateTable('spend_limits')
    .set({
      amount_usd: amountUsd === null ? null : String(amountUsd),
      amount_tokens: amountTokens,
      ...(patch.window === undefined ? {} : { limit_window: patch.window }),
      ...(patch.action === undefined ? {} : { action: patch.action }),
      ...(patch.warnPct === undefined ? {} : { warn_pct: patch.warnPct }),
      ...(patch.includeEquivalent === undefined ? {} : { include_equivalent: patch.includeEquivalent }),
      ...(patch.enabled === undefined ? {} : { enabled: patch.enabled }),
      updated_at: env.now(),
    })
    .where('org_id', '=', orgId)
    .where('id', '=', limitId)
    .execute();
  forgetLimits(env, orgId, limitId);
  return toSpendLimit(await ownRow(env, orgId, limitId));
}

/** A patch field the ceiling keeps as it is (naming its own value is no change). */
function ceilingKeeps(field: string, value: unknown): boolean {
  if (field === 'window') return value === 'month';
  if (field === 'action') return value === 'stop';
  if (field === 'enabled') return value === true;
  if (field === 'includeEquivalent') return value === true;
  if (field === 'warnPct') return value === SPEND_LIMIT_DEFAULT_WARN_PCT;
  if (field === 'amountTokens') return value === null;
  return false;
}

function budgetKeeps(field: string, value: unknown): boolean {
  if (field === 'action') return value === 'downgrade';
  if (field === 'enabled') return value === true;
  if (field === 'includeEquivalent') return value === false;
  if (field === 'warnPct') return value === SPEND_LIMIT_DEFAULT_WARN_PCT;
  if (field === 'amountTokens') return value === null;
  return false;
}

export async function deleteLimit(
  env: SpendLimitsEnv,
  principal: Principal,
  limitId: string,
): Promise<SpendLimitDeleted> {
  const orgId = orgOf(principal);
  if (limitId === APP_POLICY_LIMIT_ID) {
    await requireMayChange(env, principal, { scopeKind: 'app', scopeId: null });
    const stored = await loadPolicy(env.db, orgId);
    if (!env.governance || stored.policy.monthlyUsdCeiling === null) throw notFound('That limit');
    await setAiPolicy(env.db, principal, { ...stored.policy, monthlyUsdCeiling: null }, env.now());
    return { ok: true };
  }
  if (limitId.startsWith(ACCOUNT_LIMIT_PREFIX)) {
    const accountId = limitId.slice(ACCOUNT_LIMIT_PREFIX.length);
    await requireMayChange(env, principal, { scopeKind: 'account', scopeId: accountId });
    const row = await accountRowOf(env, principal, accountId);
    if (budgetOf(row) === null) throw notFound('That limit');
    await updateAccount(accountsEnv(env), actorOf(principal), accountId, { budget: null });
    return { ok: true };
  }
  const row = await ownRow(env, orgId, limitId);
  await requireMayChange(env, principal, { scopeKind: row.scope_kind, scopeId: row.scope_id });
  await spendLimitDb(env.db).deleteFrom('spend_limits').where('org_id', '=', orgId).where('id', '=', limitId).execute();
  forgetLimits(env, orgId, limitId);
  return { ok: true };
}

/** Lets work through a limit until its window resets (a later window counts afresh). */
export async function resumeLimit(env: SpendLimitsEnv, principal: Principal, limitId: string): Promise<SpendLimit> {
  const orgId = orgOf(principal);
  if (limitId === APP_POLICY_LIMIT_ID || limitId.startsWith(ACCOUNT_LIMIT_PREFIX))
    throw validation('This limit is stored as an account’s budget or the app’s ceiling: raise its amount instead.');
  const row = await ownRow(env, orgId, limitId);
  await requireMayChange(env, principal, { scopeKind: row.scope_kind, scopeId: row.scope_id });
  const now = env.now();
  const { start, end } = windowOf(row.limit_window, now);
  await spendLimitDb(env.db)
    .updateTable('spend_limits')
    .set({ resume_until: end, updated_at: now })
    .where('org_id', '=', orgId)
    .where('id', '=', limitId)
    .execute();
  const limit = toSpendLimit(await ownRow(env, orgId, limitId));
  await claimEvent(env.db, {
    id: randomUUID(),
    orgId,
    limitId,
    kind: 'resumed',
    windowStart: start,
    spent: 0,
    amount: limit.amountUsd ?? limit.amountTokens ?? 0,
    createdBy: principal.userId,
    at: now,
  });
  forgetLimits(env, orgId, limitId);
  return limit;
}

/** The limit a session's work is parked on now, or null (resumed, raised, removed, or its window reset). */
export async function parkedOn(
  env: SpendLimitsEnv,
  principal: Principal,
  sessionId: string,
): Promise<SpendLimitPark | null> {
  const orgId = orgOf(principal);
  const event = await spendLimitDb(env.db)
    .selectFrom('spend_limit_events')
    .select(['limit_id', 'window_start'])
    .where('org_id', '=', orgId)
    .where('session_id', '=', sessionId)
    .where('kind', '=', 'parked')
    .orderBy('created_at', 'desc')
    .limit(1)
    .executeTakeFirst();
  if (event === undefined) return null;
  const row = await readLimit(env.db, orgId, event.limit_id);
  if (row === null || !row.enabled || row.action !== 'stop') return null;
  const limit = toSpendLimit(row);
  const totals = await totalsFor(env, limit.id, {
    orgId,
    scopeKind: limit.scopeKind,
    scopeId: limit.scopeId,
    window: limit.window,
  });
  const progress = progressOf(limit, totals, env.now());
  if (progress.state !== 'reached' || progress.windowStart !== event.window_start.toISOString()) return null;
  return parkOf(limit, progress, await scopeLabelOf(env.db, limit));
}
