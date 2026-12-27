/**
 * The database's refusals a module answers instead of failing (L.13: SQLite is the only dialect). `node:sqlite` puts
 * the extended result code on `errcode` and names the columns in the message
 * (`UNIQUE constraint failed: best_of_n_runs.org_id, best_of_n_runs.project_id`); the old hosted database's `23505` is gone with
 * the archived hosted build, so a check for it alone never matches (the 500 L.13 found in mcp-servers).
 */

/** SQLite's extended result codes for a unique (2067) or primary-key (1555) violation. */
const UNIQUE_CODES: ReadonlySet<number> = new Set([1555, 2067]);

/**
 * Whether `error` is a unique or primary-key violation; with `columns` (`table.column` in the index's order), only
 * one on exactly that column list (SQLite names columns, not the index).
 */
export function isUniqueViolation(error: unknown, columns?: readonly string[]): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const { errcode, message } = error as { errcode?: unknown; message?: unknown };
  if (!UNIQUE_CODES.has(Number(errcode))) return false;
  if (columns === undefined) return true;
  const named = /constraint failed: (.*)$/.exec(typeof message === 'string' ? message : '')?.[1];
  return named?.trim() === columns.join(', ');
}
