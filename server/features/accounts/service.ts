/**
 * AI accounts: create, change, revoke, delete, who may use them, the pools that say who pays for which work, the
 * "Billed to" answer and the usage meter. Every function takes the request's tenant handle (row-level security keeps it
 * to the organisation, and a person's own accounts to that person) and the actor.
 *
 * Local mode (SQLite, one person; docs/architecture/local-mode.md) has project pools and the app default only (the
 * person's own pool: the 17:20 decision's "per person"), strictly: a project never borrows another project's account
 * (`localPoolRules`). Keys from the environment are accounts held in memory (./env-accounts.ts).
 *
 * The secret crosses this file ONCE, inward: `create` and `update` hand it to the vault and keep nothing; no function
 * here returns, logs or puts it in an error. A refusal names the field, never the value.
 */
import { chooseAccount, isMisbilled, type Pool } from '@cuckcode/model-routing';
import type { Kysely, Updateable } from 'kysely';
import type {
  AiAccount,
  AiAccountGone,
  AiAccountList,
  AiAccountPatch,
  AiAccountRule,
  AiAccountUsage,
  AiBilledTo,
  AiBilledToQuery,
  AiPool,
  AiPoolList,
  CreateAiAccountRequest,
  SetAiPoolRequest,
} from '../../../src/api/contract/index.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { ledgerDb } from '../ledger/repo.ts';
import { forbidden, notFound, validation } from '../../core/errors.ts';
import { isUuid } from '../../core/ids.ts';
import { Secret, type seal } from '../../core/secrets/index.ts';
import { randomUUID } from 'node:crypto';
import { envAccountRowsFor, envAccountsFor, envPayerOf, isEnvAccountId, LayeredVault } from './env-accounts.ts';
import {
  accountsDb,
  listOf,
  statusOf,
  toAccountRef,
  toAiAccount,
  toAiPool,
  toRoutingPool,
  windowEnd,
  windowStart,
  type AccountRow,
  type AccountsDb,
  type AccountsTables,
  type PoolRow,
} from './repo.ts';
import { checkSubscription, SUBSCRIPTION_HOLDS_NO_SECRET } from './claude.ts';
import { CHATGPT_HOLDS_NO_SECRET, checkChatgptSubscription } from './codex.ts';
import { isSelfHostedBase } from '../../core/llm/self-hosted.ts';
import { PgVault, refOfAccount } from './vault.ts';

export interface Actor {
  readonly userId: string;
  readonly orgId: string;
  /** Holds `org.manage`: may create and change the organisation's accounts and pools. */
  readonly manager: boolean;
  /** The role id, for role rules. */
  readonly roleId: string;
  /** One of this app's admins: sees every account of every person and organisation (2026-12-04). */
  readonly admin?: boolean;
}

export interface AccountsEnv {
  readonly db: Kysely<CoreTables>;
  readonly key: Buffer;
  readonly now: () => Date;
  /** Test seams (the verifier swaps in broken ones to prove its checks fail): never set by the app. */
  readonly sealer?: typeof seal;
  readonly decide?: { readonly isMisbilled?: typeof isMisbilled };
}

/** The credential store an env reads: the sealed one, with the environment's keys (local mode) held in memory. */
export const vaultOf = (env: AccountsEnv, db: AccountsDb, orgId: string): LayeredVault =>
  new LayeredVault(envAccountsFor(env.key), new PgVault(db, orgId, env.key, env.now, env.sealer), refOfAccount);

type PoolLevel = AiPool['level'];

/**
 * Local mode's pool rules, as one replaceable table (the local proof weakens one and shows its check catches it;
 * production never changes them): which pool work may borrow from. A project borrows only from the app default,
 * never from another project; the app default borrows from nobody.
 */
export interface LocalPoolRules {
  mayBorrow: (pool: { readonly level: PoolLevel }, lender: { readonly level: PoolLevel }) => boolean;
}

const realLocalPoolRules = (): LocalPoolRules => ({
  mayBorrow: (pool, lender) => pool.level === 'project' && lender.level === 'person',
});

export const localPoolRules: LocalPoolRules = realLocalPoolRules();

/** Puts the real local rules back (after a mutant run). */
export function resetLocalPoolRules(): void {
  Object.assign(localPoolRules, realLocalPoolRules());
}

/** The levels local mode has: a project's pool and the app default (the one person's). */
const LOCAL_LEVELS: ReadonlySet<PoolLevel> = new Set<PoolLevel>(['project', 'person']);

const ENV_ACCOUNT_IS_MEMORY =
  'This key comes from the environment: it is held in memory for this run only. Save it as an account to keep it.';

const VENDOR_NEEDS_KEY = new Set(['anthropic', 'openai-compatible', 'fireworks', 'cloudflare', 'aimlapi']);

export function checkBaseUrl(vendor: string, baseUrl: string | undefined): string | null {
  // A Cloudflare account keeps its ACCOUNT ID here (32 hex characters; the API route has it in the path): a decision
  // account needs it, and it is not a secret (the API token is the secret). AIMLAPI has one fixed host.
  if (vendor === 'cloudflare') {
    const id = (baseUrl ?? '').trim().toLowerCase();
    if (!/^[0-9a-f]{32}$/.test(id))
      throw validation('A Cloudflare account needs its account id (32 letters and digits).');
    return id;
  }
  if (vendor === 'aimlapi') return null;
  if (baseUrl === undefined || baseUrl === '') return null;
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    throw validation('The API base is not a URL.');
  }
  // http only for a model server of the person's own: a local vendor, or an OpenAI-compatible server on a loopback
  // or private-network address (the buildbox llama.cpp gateway, docs/backend/README.md § Models). Never for a hosted vendor.
  const local =
    vendor === 'ollama' || vendor === 'local' || (vendor === 'openai-compatible' && isSelfHostedBase(baseUrl));
  if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) {
    throw validation('The API base must be https (http only for a model server on this machine or your own network).');
  }
  if (url.username !== '' || url.password !== '') throw validation('The API base must not carry a login.');
  return baseUrl.replace(/\/+$/, '');
}

/** An organisation account is usable by a member unless a rule says otherwise: DENY wins, then any ALLOW, else open. */
export function usableBy(rules: readonly AiAccountRule[], actor: Pick<Actor, 'userId' | 'roleId'>): boolean {
  const matches = (rule: AiAccountRule): boolean =>
    rule.subject === 'everyone' ||
    (rule.subject === 'person' && rule.subjectId === actor.userId) ||
    (rule.subject === 'role' && rule.subjectId === actor.roleId);
  const applicable = rules.filter(matches);
  if (applicable.some((rule) => rule.effect === 'deny')) return false;
  if (rules.some((rule) => rule.effect === 'allow')) return applicable.some((rule) => rule.effect === 'allow');
  return true;
}

export async function loadRules(db: AccountsDb, accountIds: readonly string[]): Promise<Map<string, AiAccountRule[]>> {
  const map = new Map<string, AiAccountRule[]>();
  if (accountIds.length === 0) return map;
  const rows = await db
    .selectFrom('ai_account_rules')
    .selectAll()
    .where('account_id', 'in', [...accountIds])
    .execute();
  for (const row of rows) {
    const list = map.get(row.account_id) ?? [];
    list.push({ subject: row.subject, subjectId: row.subject_id === '' ? null : row.subject_id, effect: row.effect });
    map.set(row.account_id, list);
  }
  return map;
}

/**
 * The accounts this actor can see and use: their own (personal scope), and their current organisation's that no rule
 * closes to them (a manager: every one of it). Never another person's or another organisation's (accounts phase 3b:
 * the row-level security that once held this is the old hosted database's).
 */
export async function usableAccounts(env: AccountsEnv, actor: Actor): Promise<AccountRow[]> {
  const db = accountsDb(env.db);
  const stored = await db
    .selectFrom('ai_accounts')
    .selectAll()
    .where((eb) =>
      eb.or([
        eb.and([eb('scope', '=', 'person'), eb('owner_user_id', '=', actor.userId)]),
        eb.and([eb('scope', '=', 'organization'), eb('org_id', '=', actor.orgId)]),
      ]),
    )
    .orderBy('created_at')
    .orderBy('id')
    .execute();
  const rules = await loadRules(
    db,
    stored.map((row) => row.id),
  );
  const usable = stored.filter(
    (row) => row.scope === 'person' || actor.manager || usableBy(rules.get(row.id) ?? [], actor),
  );
  // The environment's keys (local mode): the one person's, held in memory, after the saved accounts.
  // Each with the limit it last hit in this process (./env-accounts.ts › `markEnvLimited`).
  const memory = envAccountRowsFor(env.key).filter((row) => row.owner_user_id === actor.userId);
  return [...usable, ...memory];
}

/** Every saved account, for an admin of this app (`listAccounts`), with the environment's keys they hold. */
async function everyAccount(env: AccountsEnv, actor: Actor): Promise<AccountRow[]> {
  const stored = await accountsDb(env.db)
    .selectFrom('ai_accounts')
    .selectAll()
    .orderBy('created_at')
    .orderBy('id')
    .execute();
  return [...stored, ...envAccountRowsFor(env.key).filter((row) => row.owner_user_id === actor.userId)];
}

/** The accounts list: what the actor can see and use (`usableAccounts`); an admin of this app sees every account. */
export async function listAccounts(env: AccountsEnv, actor: Actor): Promise<AiAccountList> {
  const db = accountsDb(env.db);
  const rows = actor.admin === true ? await everyAccount(env, actor) : await usableAccounts(env, actor);
  const rules = await loadRules(
    db,
    rows.map((row) => row.id),
  );
  const hints = await vaultOf(env, db, actor.orgId).hints(rows.map((row) => row.id));
  const now = env.now();
  return {
    accounts: rows.map((row) =>
      toAiAccount(
        row,
        row.scope === 'organization' && actor.manager ? (rules.get(row.id) ?? []) : [],
        hints.get(row.id) ?? '',
        now,
      ),
    ),
  };
}

/** Throws `forbidden` unless `actor` may change the account: its owner, or a manager of ITS organisation. */
export function requireMayManage(row: Pick<AccountRow, 'scope' | 'owner_user_id' | 'org_id'>, actor: Actor): void {
  if (
    row.scope === 'organization' ? !actor.manager || row.org_id !== actor.orgId : row.owner_user_id !== actor.userId
  ) {
    throw forbidden('Only the account’s owner or an organisation manager may change it.');
  }
}

/**
 * Whether `actor` may see the account `row` by id (accounts phase 3b): one `usableAccounts` would list for them (their
 * own; their current organisation's that no rule closes to them), or any for an admin of this app.
 */
async function seesAccount(db: AccountsDb, row: AccountRow, actor: Actor): Promise<boolean> {
  if (actor.admin === true) return true;
  if (row.scope === 'person') return row.owner_user_id === actor.userId;
  if (row.org_id !== actor.orgId) return false;
  if (actor.manager) return true;
  return usableBy((await loadRules(db, [row.id])).get(row.id) ?? [], actor);
}

/** The account `accountId` as `actor` may see it (`seesAccount`), or `not_found`: never another person's by its id. */
export async function accountFor(
  db: AccountsDb,
  accountId: string,
  actor: Actor,
  env?: AccountsEnv,
): Promise<AccountRow> {
  const row = await accountOf(db, accountId, env);
  if (!(await seesAccount(db, row, actor))) throw notFound('No such AI account.');
  return row;
}

export async function accountOf(db: AccountsDb, accountId: string, env?: AccountsEnv): Promise<AccountRow> {
  if (!isUuid(accountId)) throw notFound('No such AI account.');
  const memory = env === undefined ? undefined : envAccountRowsFor(env.key).find((row) => row.id === accountId);
  if (memory !== undefined) return memory;
  const row = await db.selectFrom('ai_accounts').selectAll().where('id', '=', accountId).executeTakeFirst();
  if (row === undefined) throw notFound('No such AI account.');
  return row;
}

function checkLabel(label: string): string {
  const trimmed = label.trim();
  if (trimmed === '' || trimmed.length > 80) throw validation('The label is 1 to 80 characters.');
  return trimmed;
}

function checkSecret(secret: string, vendor: string): Secret {
  const trimmed = secret.trim();
  if (trimmed === '' && VENDOR_NEEDS_KEY.has(vendor)) throw validation('This vendor needs a key.');
  if (/\s/.test(trimmed)) throw validation('A key has no spaces or line breaks.');
  return new Secret(trimmed);
}

async function writeRules(
  db: AccountsDb,
  orgId: string,
  accountId: string,
  rules: readonly AiAccountRule[],
): Promise<void> {
  await db.deleteFrom('ai_account_rules').where('account_id', '=', accountId).execute();
  const unique = new Map(rules.map((rule) => [`${rule.subject}\u0000${rule.subjectId ?? ''}`, rule]));
  if (unique.size === 0) return;
  await db
    .insertInto('ai_account_rules')
    .values(
      [...unique.values()].map((rule) => {
        if (rule.subject !== 'everyone' && (rule.subjectId === null || rule.subjectId === '')) {
          throw validation('A person or role rule names who it is for.');
        }
        return {
          org_id: orgId,
          account_id: accountId,
          subject: rule.subject,
          subject_id: rule.subjectId ?? '',
          effect: rule.effect,
        };
      }),
    )
    .execute();
}

export async function createAccount(env: AccountsEnv, actor: Actor, body: CreateAiAccountRequest): Promise<AiAccount> {
  if (body.scope === 'organization' && !actor.manager)
    throw forbidden('Only an organisation manager may add its accounts.');
  const kind = body.kind ?? 'api-key';
  if (kind === 'claude-subscription') checkSubscription(body);
  if (kind === 'chatgpt-subscription') checkChatgptSubscription(body);
  const secret = kind !== 'api-key' ? new Secret('') : checkSecret(body.secret ?? '', body.vendor);
  const db = accountsDb(env.db);
  const id = randomUUID();
  await db
    .insertInto('ai_accounts')
    .values({
      id,
      org_id: actor.orgId,
      owner_user_id: body.scope === 'person' ? actor.userId : null,
      scope: body.scope,
      kind,
      label: checkLabel(body.label),
      vendor: body.vendor,
      base_url: checkBaseUrl(body.vendor, body.baseUrl),
      serves: [...(body.serves ?? [])],
      budget_limit: body.budget === undefined ? null : String(body.budget.limit),
      budget_window: body.budget?.window ?? null,
      created_at: env.now(),
    })
    .execute();
  const vault = vaultOf(env, db, actor.orgId);
  if (secret.reveal() !== '') await vault.put(refOfAccount(id), secret);
  const row = await accountOf(db, id);
  return toAiAccount(row, [], await vault.hints([id]).then((hints) => hints.get(id) ?? ''), env.now());
}

export async function updateAccount(
  env: AccountsEnv,
  actor: Actor,
  accountId: string,
  body: AiAccountPatch,
): Promise<AiAccount> {
  if (isEnvAccountId(accountId)) throw validation(ENV_ACCOUNT_IS_MEMORY);
  const db = accountsDb(env.db);
  const row = await accountFor(db, accountId, actor);
  requireMayManage(row, actor);
  if (row.status === 'revoked' && body.revoked !== false && body.secret === undefined) {
    throw validation('A revoked account stays revoked until it is restored with a new key.');
  }
  const vault = vaultOf(env, db, actor.orgId);
  const patch: Updateable<AccountsTables['ai_accounts']> = {};
  if (body.label !== undefined) patch.label = checkLabel(body.label);
  if (body.serves !== undefined) patch.serves = [...body.serves];
  if (body.budget !== undefined) {
    patch.budget_limit = body.budget === null ? null : String(body.budget.limit);
    patch.budget_window = body.budget === null ? null : body.budget.window;
  }
  if (body.secret !== undefined) {
    if (row.kind !== 'api-key')
      throw validation(row.kind === 'chatgpt-subscription' ? CHATGPT_HOLDS_NO_SECRET : SUBSCRIPTION_HOLDS_NO_SECRET);
    await vault.put(refOfAccount(accountId), checkSecret(body.secret, row.vendor));
    if (row.status === 'revoked') patch.status = 'active';
    // A new key ends a "key refused" hold at once: the refusal was about the old one (apphost 2026-11-25: a key
    // re-entered by hand stayed benched until the old hold ran out).
    if (row.status === 'limited' && row.limited_reason === 'key-rejected') {
      patch.status = 'active';
      patch.limited_until = null;
      patch.limited_reason = null;
    }
  }
  if (body.revoked === true) {
    patch.status = 'revoked';
    patch.limited_until = null;
    await vault.delete(refOfAccount(accountId));
  } else if (body.revoked === false && row.status === 'revoked' && !(await vault.has(refOfAccount(accountId)))) {
    throw validation('Restore a revoked account by giving it a new key.');
  } else if (body.revoked === false && row.status === 'revoked') {
    patch.status = 'active';
  }
  if (Object.keys(patch).length > 0)
    await db.updateTable('ai_accounts').set(patch).where('id', '=', accountId).execute();
  if (body.rules !== undefined) {
    if (row.scope !== 'organization') throw validation('Rules apply to the organisation’s accounts.');
    await writeRules(db, actor.orgId, accountId, body.rules);
  }
  const next = await accountOf(db, accountId);
  const rules = await loadRules(db, [accountId]);
  return toAiAccount(
    next,
    next.scope === 'organization' && actor.manager ? (rules.get(accountId) ?? []) : [],
    (await vault.hints([accountId])).get(accountId) ?? '',
    env.now(),
  );
}

export async function deleteAccount(env: AccountsEnv, actor: Actor, accountId: string): Promise<AiAccountGone> {
  if (isEnvAccountId(accountId)) throw validation(ENV_ACCOUNT_IS_MEMORY);
  const db = accountsDb(env.db);
  const row = await accountFor(db, accountId, actor);
  requireMayManage(row, actor);
  // The pools forget it first: a pool never names an account that is gone (read and written back, on both dialects).
  const pools = await db.selectFrom('ai_pools').selectAll().execute();
  for (const pool of pools) {
    const ids = listOf(pool.account_ids);
    if (!ids.includes(accountId)) continue;
    await db
      .updateTable('ai_pools')
      .set({ account_ids: ids.filter((id) => id !== accountId), updated_at: env.now() })
      .where('org_id', '=', pool.org_id)
      .where('level', '=', pool.level)
      .where('owner_id', '=', pool.owner_id)
      .execute();
  }
  await db.deleteFrom('ai_accounts').where('id', '=', accountId).execute(); // the sealed secret goes with it (cascade)
  return { id: accountId };
}

// ── pools ────────────────────────────────────────────────────────────────────────────────────────────

export async function listPools(env: AccountsEnv, _actor: Actor): Promise<AiPoolList> {
  const rows = await accountsDb(env.db)
    .selectFrom('ai_pools')
    .selectAll()
    .orderBy('level')
    .orderBy('owner_id')
    .execute();
  return { pools: rows.map(toAiPool) };
}

export async function setPool(env: AccountsEnv, actor: Actor, body: SetAiPoolRequest): Promise<AiPool> {
  const db = accountsDb(env.db);
  const ownerId = body.ownerId ?? '';
  if (!LOCAL_LEVELS.has(body.level))
    throw validation('This app has a pool per project and the app default, nothing else.');
  if (body.level === 'person') {
    if (ownerId !== actor.userId) throw forbidden('Your own pool is the only person pool you may set.');
  } else if (!actor.manager) {
    throw forbidden('Only an organisation manager may set a project, organisation or default pool.');
  }
  if ((body.level === 'organization' || body.level === 'server') && ownerId !== '')
    throw validation('That pool has no owner id.');
  if (body.level === 'project' && ownerId === '') throw validation('A project pool names its project.');
  if (new Set(body.accountIds).size !== body.accountIds.length)
    throw validation('An account is listed once in a pool.');
  const visible = await usableAccounts(env, actor);
  const byId = new Map(visible.map((row) => [row.id, row]));
  for (const accountId of body.accountIds) {
    const account = byId.get(accountId);
    if (account === undefined) throw validation('A pool names an account you cannot use.');
    if (account.status === 'revoked') throw validation('A revoked account cannot be in a pool.');
  }
  const borrow = body.borrowFrom;
  if (borrow !== null) {
    if (borrow.level === body.level && (borrow.ownerId ?? '') === ownerId)
      throw validation('A pool cannot borrow from itself.');
    if (!localPoolRules.mayBorrow(body, borrow))
      throw validation(
        borrow.level === 'project'
          ? 'A project never borrows another project’s account.'
          : 'Only a project may borrow, and only from the app default.',
      );
    if (borrow.level === 'person' && (borrow.ownerId ?? '') !== actor.userId)
      throw validation('The app default is the only pool to borrow from.');
  }
  const row = {
    org_id: actor.orgId,
    level: body.level,
    owner_id: ownerId,
    account_ids: [...body.accountIds],
    borrow_level: borrow?.level ?? null,
    borrow_owner_id: borrow === null ? null : (borrow.ownerId ?? ''),
    updated_at: env.now(),
  };
  const saved = await db
    .insertInto('ai_pools')
    .values(row)
    .onConflict((conflict) => conflict.columns(['org_id', 'level', 'owner_id']).doUpdateSet(row))
    .returningAll()
    .executeTakeFirstOrThrow();
  return toAiPool(saved);
}

/** The pools that apply to work of this actor in this place, most specific first. */
export async function applicablePools(
  env: AccountsEnv,
  actor: Pick<Actor, 'userId'>,
  projectId: string | null,
): Promise<Pool[]> {
  const rows = await accountsDb(env.db).selectFrom('ai_pools').selectAll().execute();
  const find = (level: string, owner: string) => rows.find((row) => row.level === level && row.owner_id === owner);
  return localPools(find, actor.userId, projectId);
}

/**
 * Local mode: the project's pool, then the app default; a lender only when the local rules allow it (never another
 * project, whatever a stored row says), and a borrow they refuse is dropped from the pool, so nothing can follow it.
 */
function localPools(
  find: (level: string, owner: string) => PoolRow | undefined,
  userId: string,
  projectId: string | null,
): Pool[] {
  const own = [projectId === null ? undefined : find('project', projectId), find('person', userId)].filter(
    (row): row is PoolRow => row !== undefined,
  );
  const pools = own.map((row) => {
    const pool = toRoutingPool(row);
    const lender = pool.borrowFrom;
    if (lender === null) return pool;
    const level = lender.level as PoolLevel;
    return LOCAL_LEVELS.has(level) && localPoolRules.mayBorrow({ level: row.level }, { level })
      ? pool
      : { ...pool, borrowFrom: null };
  });
  const lenders = pools.flatMap((pool) => {
    if (pool.borrowFrom === null) return [];
    const lender = find(pool.borrowFrom.level, pool.borrowFrom.ownerId ?? '');
    return lender === undefined || own.includes(lender) ? [] : [toRoutingPool(lender)];
  });
  return [...pools, ...lenders];
}

/** Every pool of the org, for lookups by (level, owner) when a borrow names one. */
export async function allPools(env: AccountsEnv): Promise<Pool[]> {
  return (await accountsDb(env.db).selectFrom('ai_pools').selectAll().execute()).map(toRoutingPool);
}

// ── "Billed to" and the usage meter ──────────────────────────────────────────────────────────────────

/**
 * Who pays for work in the project now. Neutral by default (a subscription at the head of the pool is the answer, as
 * the Billed-to line and a peer's leased Claude Code run read it); `apiCallsOnly` answers for one of this app's own
 * API calls, which a subscription never serves (A0.7).
 */
export async function billedTo(
  env: AccountsEnv,
  actor: Actor,
  query: AiBilledToQuery,
  options: { readonly apiCallsOnly?: boolean } = {},
): Promise<AiBilledTo> {
  const projectId = query.projectId ?? null;
  const now = env.now();
  const rows = await usableAccounts(env, actor);
  const refs = new Map(rows.map((row) => [row.id, toAccountRef(row, now)]));
  const pools = await applicablePools(env, actor, projectId);
  const choice = chooseAccount(pools, refs, {
    modelId: null,
    now: now.toISOString(),
    ...(options.apiCallsOnly === true ? { apiCallsOnly: true } : {}),
  });
  if (choice.kind === 'chosen') {
    const level = choice.reason.poolLevel;
    return {
      projectId,
      account: { id: choice.account.id, label: choice.account.label, vendor: choice.account.vendor },
      poolLevel:
        level === 'project' || level === 'organization' || level === 'person' || level === 'server' ? level : null,
      poolPosition: choice.reason.poolPosition,
      borrowed: choice.reason.borrowed,
      state: 'billing',
      parkedUntil: null,
    };
  }
  const parked = choice.kind === 'park' && choice.reason !== 'no-account';
  return {
    projectId,
    account: null,
    poolLevel: null,
    poolPosition: null,
    borrowed: false,
    state: parked ? 'parked' : 'unassigned',
    parkedUntil: choice.kind === 'park' ? choice.until : null,
  };
}

export async function usage(env: AccountsEnv, actor: Actor, accountId: string): Promise<AiAccountUsage> {
  const db = accountsDb(env.db);
  const row = await accountFor(db, accountId, actor, env);
  const now = env.now();
  const window = row.budget_window ?? 'month';
  const from = windowStart(window, now);
  const to = windowEnd(window, from);
  const t = await spendIn(env.db, accountId, from, to);
  const status = statusOf(row, now);
  return {
    accountId,
    windowFrom: from.toISOString(),
    windowTo: to.toISOString(),
    requests: t.requests,
    spent: t.spent,
    currency: 'USD',
    unpricedRequests: t.unpriced,
    budget:
      row.budget_limit === null || row.budget_window === null
        ? null
        : { limit: Number(row.budget_limit), currency: 'USD', window: row.budget_window },
    lastLimit:
      row.last_limit_at === null || row.last_limit_reason === null
        ? null
        : {
            reason: row.last_limit_reason,
            at: row.last_limit_at.toISOString(),
            until: row.last_limit_until?.toISOString() ?? null,
          },
    resetsAt: status.kind === 'limited' ? status.until : status.kind === 'over-budget' ? status.until : null,
    remaining: null,
  };
}

/**
 * An account's answered calls in a window: how many, what they cost (null when none was priced) and how many had no
 * price. The query builder's count and sum, so both dialects answer (Postgres as strings, SQLite as numbers).
 */
export async function spendIn(
  db: Kysely<CoreTables>,
  accountId: string,
  from: Date,
  to: Date,
): Promise<{ readonly requests: number; readonly spent: number | null; readonly unpriced: number }> {
  if (isEnvAccountId(accountId)) return envSpendIn(db, accountId, from, to);
  const row = await ledgerDb(db)
    .selectFrom('ai_ledger')
    .select((eb) => [
      eb.fn.countAll<number | string>().as('requests'),
      eb.fn.sum<number | string | null>('cost_usd').as('spent'),
      eb.fn.count<number | string>('id').filterWhere('cost_usd', 'is', null).as('unpriced'),
    ])
    .where('account_id', '=', accountId)
    .where('outcome', '=', 'ok')
    .where('created_at', '>=', from)
    .where('created_at', '<', to)
    .executeTakeFirst();
  return {
    requests: Number(row?.requests ?? 0),
    spent: row?.spent === null || row?.spent === undefined ? null : Number(row.spent),
    unpriced: Number(row?.unpriced ?? 0),
  };
}

/**
 * `spendIn` for an environment account: its rows carry no `account_id` (./env-accounts.ts › `envPayerOf`), so the
 * window's unattributed answered rows are read and the ones it paid for counted here.
 */
async function envSpendIn(
  db: Kysely<CoreTables>,
  accountId: string,
  from: Date,
  to: Date,
): Promise<{ readonly requests: number; readonly spent: number | null; readonly unpriced: number }> {
  const rows = await ledgerDb(db)
    .selectFrom('ai_ledger')
    .select(['account_id', 'outcome', 'hops', 'cost_usd'])
    .where('account_id', 'is', null)
    .where('outcome', '=', 'ok')
    .where('created_at', '>=', from)
    .where('created_at', '<', to)
    .execute();
  const paid = rows.filter((row) => envPayerOf(row) === accountId);
  const priced = paid.filter((row) => row.cost_usd !== null).map((row) => Number(row.cost_usd));
  return {
    requests: paid.length,
    spent: priced.length === 0 ? null : priced.reduce((a, b) => a + b, 0),
    unpriced: paid.length - priced.length,
  };
}
