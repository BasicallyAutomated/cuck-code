/**
 * The AI accounts module's tables (./migrations) and the views of their rows. The ledger and models modules type their
 * own tables in their own repo.ts; `AiTables` below is the union the billing router needs to join them.
 */
import type { AccountRef, Pool } from '@cuckcode/model-routing';
import type { Generated, Kysely, Selectable } from 'kysely';
import type { AiAccount, AiAccountRule, AiPool, AiPoolLevel } from '../../../src/api/contract/index.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { keyRecheckMs } from './key-check.ts';

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs T to be a Record
export type AccountsTables = {
  ai_accounts: {
    id: string;
    org_id: string;
    owner_user_id: string | null;
    scope: 'organization' | 'person';
    label: string;
    kind: Generated<'api-key' | 'claude-subscription' | 'chatgpt-subscription'>;
    vendor: AiAccount['vendor'];
    base_url: string | null;
    serves: Generated<string[]>;
    status: Generated<'active' | 'limited' | 'over-budget' | 'revoked'>;
    limited_until: Date | null;
    limited_reason: 'rate-limit' | 'billing' | 'budget' | 'usage-limit' | 'key-rejected' | null;
    last_limit_at: Date | null;
    last_limit_reason: 'rate-limit' | 'billing' | 'budget' | 'usage-limit' | 'key-rejected' | null;
    last_limit_until: Date | null;
    budget_limit: string | null;
    budget_window: 'day' | 'week' | 'month' | null;
    created_at: Date;
  };
  ai_account_secrets: {
    account_id: string;
    org_id: string;
    sealed: string;
    hint: Generated<string>;
    updated_at: Date;
  };
  ai_account_rules: {
    org_id: string;
    account_id: string;
    subject: 'person' | 'role' | 'everyone';
    subject_id: Generated<string>;
    effect: 'allow' | 'deny';
  };
  ai_pools: {
    org_id: string;
    level: AiPoolLevel;
    owner_id: Generated<string>;
    account_ids: Generated<string[]>;
    borrow_level: AiPoolLevel | null;
    borrow_owner_id: string | null;
    updated_at: Date;
  };
};

export type AccountsDb = Kysely<CoreTables & AccountsTables>;
export const accountsDb = (db: Kysely<CoreTables>): AccountsDb => db.$extendTables<AccountsTables>();

export type AccountRow = Selectable<AccountsTables['ai_accounts']>;
export type PoolRow = Selectable<AccountsTables['ai_pools']>;

const iso = (date: Date | null): string | null => (date === null ? null : date.toISOString());

/**
 * A list column (`serves`, `account_ids`) as the same array on both dialects: Postgres answers a `text[]`/`uuid[]` as
 * an array; SQLite keeps the declared type and stores the JSON text its driver bound (a column left at its default
 * reads `{}`, the Postgres literal). Anything that is not a list of strings reads as empty, never half a list.
 */
export function listOf(value: unknown): string[] {
  let list: unknown = value;
  if (typeof value === 'string') {
    if (value === '{}' || value === '') return [];
    try {
      list = JSON.parse(value);
    } catch {
      return [];
    }
  }
  return Array.isArray(list) && list.every((item) => typeof item === 'string') ? [...list] : [];
}

/** The status an account has at `now`: a limit past its time is over (nothing has to run to bring it back). */
export function statusOf(row: AccountRow, now: Date): AiAccount['status'] {
  if (row.status === 'revoked') return { kind: 'revoked' };
  if (row.status === 'limited' && row.limited_until !== null && row.limited_until > now) {
    const reason = row.limited_reason ?? 'rate-limit';
    return {
      kind: 'limited',
      until: row.limited_until.toISOString(),
      reason,
      ...(row.last_limit_at === null ? {} : { since: row.last_limit_at.toISOString() }),
      ...(reason === 'key-rejected' && row.kind === 'api-key'
        ? { recheckMinutes: Math.round(keyRecheckMs(row.base_url) / 60_000) }
        : {}),
    };
  }
  if (row.status === 'over-budget' && (row.limited_until === null || row.limited_until > now)) {
    return { kind: 'over-budget', until: iso(row.limited_until) };
  }
  return { kind: 'active' };
}

/** The contract's view of an account. There is no secret column here to leak: the hint is passed in. */
export function toAiAccount(row: AccountRow, rules: readonly AiAccountRule[], hint: string, now: Date): AiAccount {
  return {
    id: row.id,
    label: row.label,
    kind: row.kind,
    vendor: row.vendor,
    scope: row.scope,
    ownerUserId: row.owner_user_id,
    secretHint: hint,
    baseUrl: row.base_url,
    serves: listOf(row.serves),
    status: statusOf(row, now),
    budget:
      row.budget_limit === null || row.budget_window === null
        ? null
        : { limit: Number(row.budget_limit), currency: 'USD', window: row.budget_window },
    rules,
    createdAt: row.created_at.toISOString(),
  };
}

export const toAccountRef = (row: AccountRow, now: Date): AccountRef => ({
  id: row.id,
  kind: row.kind,
  label: row.label,
  vendor: row.vendor,
  serves: listOf(row.serves),
  status: statusOf(row, now),
});

export const toAiPool = (row: PoolRow): AiPool => ({
  level: row.level,
  ownerId: row.owner_id === '' ? null : row.owner_id,
  accountIds: listOf(row.account_ids),
  borrowFrom:
    row.borrow_level === null
      ? null
      : { level: row.borrow_level, ownerId: row.borrow_owner_id === '' ? null : row.borrow_owner_id },
});

export const toRoutingPool = (row: PoolRow): Pool => ({
  level: row.level,
  ownerId: row.owner_id === '' ? null : row.owner_id,
  accountIds: listOf(row.account_ids),
  borrowFrom:
    row.borrow_level === null
      ? null
      : { level: row.borrow_level, ownerId: row.borrow_owner_id === '' ? null : row.borrow_owner_id },
});

/** The start of the budget window an instant falls in (UTC days, ISO weeks starting Monday, calendar months). */
export function windowStart(window: 'day' | 'week' | 'month', at: Date): Date {
  const d = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()));
  if (window === 'week') d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  if (window === 'month') d.setUTCDate(1);
  return d;
}

export function windowEnd(window: 'day' | 'week' | 'month', start: Date): Date {
  const d = new Date(start);
  if (window === 'day') d.setUTCDate(d.getUTCDate() + 1);
  else if (window === 'week') d.setUTCDate(d.getUTCDate() + 7);
  else d.setUTCMonth(d.getUTCMonth() + 1);
  return d;
}
