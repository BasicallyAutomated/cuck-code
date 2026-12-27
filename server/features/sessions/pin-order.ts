/**
 * How a pinned session sorts and reads (./pins.ts, migration 0012): the ordering every session list starts with, and
 * the row's pin time as the contract's. Its own module so the lists (./module.ts, ./projectless.ts) and ./pins.ts
 * share it without importing each other.
 */
import { sql } from 'kysely';

/**
 * Pinned first: a CASE, since pg sorts nulls FIRST on `desc`. Follow it with `pinned_at desc` (the newest pin first),
 * then the list's usual order.
 */
export const PINNED_FIRST = sql<number>`case when pinned_at is null then 1 else 0 end`;

/** The ISO time a row was pinned, or null. */
export const pinnedAtOf = (row: { readonly pinned_at: Date | null }): string | null =>
  row.pinned_at === null ? null : row.pinned_at.toISOString();
