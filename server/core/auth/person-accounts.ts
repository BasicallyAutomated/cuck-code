/**
 * The people the LAN page signs in besides the admin (accounts phase 2c, 2026-12-02; the admin is
 * ./admin-account.ts): a person names themselves by their email (compared as the database keeps it: trimmed, lower
 * case) and signs in with their own password (argon2id, ./password.ts). Only an enabled person with a password can;
 * and a sign-in counts only while its person is enabled, so disabling someone ends their page at their next request.
 *
 * The gateway asks on every request it guards, so each answer is kept for `ttlMs` (2 s), as the admin's account is: at
 * most one read per person (and per email typed) per window, and a change is seen within it. `forget` drops every kept
 * answer: a writer whose change has COMMITTED (a person disabled, a password set) calls it so the page sees the change
 * at once (server/features/lan/module.ts › `forgetLanAccounts`).
 */
import type { Kysely } from 'kysely';
import type { CoreTables } from '../db/database.ts';
import type { AdminAccount } from './admin-account.ts';

/** The people the page signs in by (the gateway's `people`). */
export interface PersonAccounts {
  /** The enabled person with a password whom `email` names (any case, trimmed), or null. */
  byEmail(email: string): Promise<AdminAccount | null>;
  /** Whether `userId` is a known person who is not disabled. */
  enabled(userId: string): Promise<boolean>;
  /** Drops every kept answer (a committed change). */
  forget(): void;
}

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs a Record
type PeopleTables = {
  users: {
    id: string;
    email: string;
    email_normalized: string;
    password_hash: string | null;
    disabled_at: Date | null;
  };
};

/** The most answers kept at once: past it the cache starts over (a flood of made-up emails never grows it). */
const MAX_KEPT = 500;

/** A map of answers kept for `ttlMs` each; a failed read is never kept. */
function keeper<T>(now: () => number, ttlMs: number) {
  const kept = new Map<string, { readonly at: number; readonly answer: Promise<T> }>();
  return {
    get(key: string, read: () => Promise<T>): Promise<T> {
      const at = now();
      const hit = kept.get(key);
      if (hit !== undefined && at - hit.at < ttlMs) return hit.answer;
      if (kept.size >= MAX_KEPT) kept.clear();
      const answer = read();
      kept.set(key, { at, answer });
      answer.catch(() => {
        if (kept.get(key)?.answer === answer) kept.delete(key);
      });
      return answer;
    },
    clear(): void {
      kept.clear();
    },
  };
}

/** The people the page signs in by, read from the database and kept for `ttlMs` (this file's header). */
export function personAccountSource(
  db: Kysely<CoreTables>,
  options: { readonly now?: () => number; readonly ttlMs?: number } = {},
): PersonAccounts {
  const now = options.now ?? Date.now;
  const ttlMs = options.ttlMs ?? 2_000;
  const tables = db.$extendTables<PeopleTables>();
  const emails = keeper<AdminAccount | null>(now, ttlMs);
  const people = keeper<boolean>(now, ttlMs);
  return {
    byEmail(email) {
      const normalized = email.trim().toLowerCase();
      if (normalized === '') return Promise.resolve(null);
      return emails.get(normalized, async () => {
        const row = await tables
          .selectFrom('users')
          .select(['id', 'email', 'password_hash'])
          .where('email_normalized', '=', normalized)
          .where('disabled_at', 'is', null)
          .where('password_hash', 'is not', null)
          .executeTakeFirst();
        return row?.password_hash == null
          ? null
          : { userId: row.id, email: row.email, passwordHash: row.password_hash };
      });
    },
    enabled(userId) {
      return people.get(userId, async () => {
        const row = await tables
          .selectFrom('users')
          .select('id')
          .where('id', '=', userId)
          .where('disabled_at', 'is', null)
          .executeTakeFirst();
        return row !== undefined;
      });
    },
    forget() {
      emails.clear();
      people.clear();
    },
  };
}
