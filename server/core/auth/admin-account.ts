/**
 * The app's admin's sign-in details (accounts plan, phase 1): who the LAN page signs people in as once first-run
 * onboarding is done (server/features/auth/onboarding.ts), and the argon2id hash their password is checked against
 * (./password.ts). Null until onboarding has made the admin: the LAN page then keeps its own shared password.
 *
 * The gateway asks on every request it guards, so the answer is kept for `ttlMs` (2 s): at most one read of the
 * database per window, and a change (onboarding, a new password) is seen within it. Nothing has to tell this cache
 * about a change, so no writer can leave it stale by telling it too early (before its transaction committed).
 * Phase 1 has one person: the first admin is the account. Phase 2 (organisations, more people) looks people up by
 * the email they sign in with.
 */
import type { Kysely } from 'kysely';
import type { CoreTables } from '../db/database.ts';
import { hashPassword } from './password.ts';

export interface AdminAccount {
  readonly userId: string;
  readonly email: string;
  readonly passwordHash: string;
}

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs a Record
type AccountTables = {
  users: { id: string; email: string; password_hash: string | null; onboarding_completed_at: Date | null };
  server_admins: { user_id: string; created_at: Date };
};

/** The admin's account now, read from the database (null before onboarding). */
export async function readAdminAccount(db: Kysely<CoreTables>): Promise<AdminAccount | null> {
  const row = await db
    .$extendTables<AccountTables>()
    .selectFrom('server_admins')
    .innerJoin('users', 'users.id', 'server_admins.user_id')
    .select(['users.id as id', 'users.email as email', 'users.password_hash as hash'])
    .where('users.onboarding_completed_at', 'is not', null)
    .where('users.password_hash', 'is not', null)
    .orderBy('server_admins.created_at', 'asc')
    .limit(1)
    .executeTakeFirst();
  if (row?.hash == null) return null;
  return { userId: row.id, email: row.email, passwordHash: row.hash };
}

/**
 * The account now, kept for its window. `forget` drops the kept answer: a writer whose change has COMMITTED (a
 * password changed outside a request's transaction, an onboarding whose answer came back) calls it so the next
 * request reads the change at once instead of within the window.
 */
export interface AdminAccountSource {
  (): Promise<AdminAccount | null>;
  forget(): void;
}

/** A reader of the admin's account that keeps each answer for `ttlMs` (this file's header). */
export function adminAccountSource(
  db: Kysely<CoreTables>,
  options: { readonly now?: () => number; readonly ttlMs?: number } = {},
): AdminAccountSource {
  const now = options.now ?? Date.now;
  const ttlMs = options.ttlMs ?? 2_000;
  let kept: { readonly at: number; readonly answer: Promise<AdminAccount | null> } | null = null;
  const read = () => {
    const at = now();
    if (kept === null || at - kept.at >= ttlMs) {
      const answer = readAdminAccount(db);
      kept = { at, answer };
      // A failed read is never kept: the next request asks again.
      answer.catch(() => {
        if (kept?.answer === answer) kept = null;
      });
    }
    return kept.answer;
  };
  return Object.assign(read, {
    forget: () => {
      kept = null;
    },
  });
}

/** Sets the admin's password (an argon2id hash of it; the account must exist). Answers whether a row changed. */
export async function setAdminPassword(
  db: Kysely<CoreTables>,
  userId: string,
  password: string,
  now: Date,
): Promise<boolean> {
  const passwordHash = await hashPassword(password);
  const result = await db
    .$extendTables<AccountTables & { users: { updated_at: Date } }>()
    .updateTable('users')
    .set({ password_hash: passwordHash, updated_at: now })
    .where('id', '=', userId)
    .where('onboarding_completed_at', 'is not', null)
    .executeTakeFirst();
  return Number(result.numUpdatedRows) === 1;
}

/** Whether `typed` names this account (an email compared as the database keeps it: trimmed, lower case). */
export function namesAccount(account: AdminAccount, typed: string): boolean {
  return typed.trim().toLowerCase() === account.email.trim().toLowerCase();
}
