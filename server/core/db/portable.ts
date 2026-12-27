/**
 * Small pieces of SQL the modules share (A1.2, L.7). They were the two dialects' forms until L.13 dropped the old hosted database;
 * what is left is SQLite's. There are no row locks (`for update`): the engine is one process and Kysely runs every
 * transaction on its one connection, so a transaction is already alone.
 *
 *   containsInsensitive   `like … escape '\'` (case-insensitive for ASCII letters only)
 *   systemFor             the request's own transaction (a query on the bare handle would wait for it forever)
 */
import { sql, type Expression, type Kysely, type RawBuilder, type SqlBool } from 'kysely';
import type { CoreTables } from './database.ts';

/** `%text%` with LIKE's own characters escaped by a backslash (the escape character the form below names). */
export const containsPattern = (text: string): string => `%${text.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;

/** `ref` matches `pattern` (a LIKE pattern, backslash-escaped), ignoring case. */
export function containsInsensitive(
  _db: Kysely<CoreTables>,
  ref: Expression<unknown>,
  pattern: string,
): RawBuilder<SqlBool> {
  return sql<SqlBool>`${ref} like ${pattern} escape '\\'`;
}

/**
 * The handle for work a request does on the system's behalf: the request's own transaction. Kysely runs everything
 * on the one connection, which that transaction holds until the request ends.
 */
export const systemFor = <T>(_system: Kysely<T>, request: Kysely<T>): Kysely<T> => request;
