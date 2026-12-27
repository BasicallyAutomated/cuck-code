/**
 * Row changes to a linked database (src/api/contract/databases.ts › proposeDatabaseChange): a FIXED list (insert a
 * row; update or delete the one row its full primary key names), each filed as an approval card that shows the exact
 * statement and the row as it is now. Nothing is written until a person who manages the database presses Apply on
 * it (../approvals: a person-only card, decided only with the person's press in this process); then the change runs
 * once (the approval's execute-once claim), in one transaction, and the card records what happened.
 *
 *  - names are the table's own (the engine's list), quoted; values are parameters (SQLite) or quoted literals with
 *    standard strings on (PostgreSQL, through `psql`), so no value is ever SQL;
 *  - an update or delete whose key names no row, or not exactly the primary key, is refused before a card is filed;
 *  - a card left pending when the app closes starts nothing: the next launch cancels it.
 */
import type {
  ApprovalRequester,
  DatabaseCell,
  DatabaseChangePreview,
  DatabaseChangeProposal,
  DatabaseRows,
  ProposeDatabaseChangeRequest,
} from '../../../src/api/contract/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import { validation } from '../../core/errors.ts';
import { mayManage } from './access.ts';
import { fileCard } from './cards.ts';
import { PSQL_WRITE_COMMAND, readScript, ROLE_CHECK_SQL, rowsOf } from './postgres.ts';
import { connectionFingerprint, listTables, runPsql, scrubbedRows, usable, type ReadEnv } from './reads.ts';
import { getDatabase } from './service.ts';
import type { DatabaseRecord } from './repo.ts';
import { quoteName, sqliteRead, sqliteWrite } from './sqlite.ts';

type Cells = Readonly<Record<string, DatabaseCell>>;

/**
 * Text as the card shows it: control characters (a newline in a value) and bidirectional overrides written as
 * `\u{…}`, so the statement and values the person reads are the ones that run (review finding 10).
 */
export const visible = (text: string): string =>
  text.replace(
    // eslint-disable-next-line no-control-regex -- the control characters are the point: this escapes them for display
    /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g,
    (c) => `\\u{${c.charCodeAt(0).toString(16)}}`,
  );

const visibleCells = (cells: Cells): Cells =>
  Object.fromEntries(
    Object.entries(cells).map(([name, value]) => [visible(name), typeof value === 'string' ? visible(value) : value]),
  );

/** A value written into PostgreSQL SQL (standard strings are set on by the script). */
export function pgLiteral(value: DatabaseCell): string {
  if (value === null) return 'NULL';
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw validation('A number must be finite.');
    return String(value);
  }
  if (value.includes('\0')) throw validation('A value holds no NUL character.');
  return `'${value.replaceAll("'", "''")}'`;
}

const sqliteParam = (value: DatabaseCell): string | number | null =>
  typeof value === 'boolean' ? (value ? 1 : 0) : value;

export interface BuiltChange {
  /** What runs: SQLite with `?` parameters, PostgreSQL with literals. */
  readonly sql: string;
  readonly params: readonly (string | number | null)[];
  /** The statement the card shows, its values written in. */
  readonly shown: string;
  /** The read of the row it touches (update, delete), or null. */
  readonly before: string | null;
}

/** The statement for one change; refuses a name that is not the table's or a key that is not its primary key. */
export function buildChange(
  engine: DatabaseRecord['engine'],
  table: {
    readonly schema: string | null;
    readonly name: string;
    readonly columns: readonly { readonly name: string; readonly primaryKey: boolean }[];
  },
  body: Pick<ProposeDatabaseChangeRequest, 'operation' | 'key' | 'values'>,
): BuiltChange {
  const columns = new Set(table.columns.map((column) => column.name));
  const primary = table.columns.filter((column) => column.primaryKey).map((column) => column.name);
  const from = (table.schema === null ? '' : `${quoteName(table.schema)}.`) + quoteName(table.name);
  const values: Cells = body.values ?? {};
  const key: Cells = body.key ?? {};
  for (const name of [...Object.keys(values), ...Object.keys(key)]) {
    if (!columns.has(name)) throw validation(`${table.name} has no column ${name}.`);
  }
  const params: (string | number | null)[] = [];
  const literal = (value: DatabaseCell): { readonly run: string; readonly shown: string } => {
    if (engine === 'postgres') return { run: pgLiteral(value), shown: visible(pgLiteral(value)) };
    params.push(sqliteParam(value));
    return { run: '?', shown: visible(pgLiteral(value)) };
  };
  const pairs = (cells: Cells, joiner: string) => {
    const made = Object.entries(cells).map(([name, value]) => ({ name: quoteName(name), value: literal(value) }));
    return {
      run: made.map((each) => `${each.name} = ${each.value.run}`).join(joiner),
      shown: made.map((each) => `${each.name} = ${each.value.shown}`).join(joiner),
    };
  };
  if (body.operation === 'insert') {
    if (Object.keys(values).length === 0) throw validation('An insert needs the values of its row.');
    const names = Object.keys(values).map(quoteName).join(', ');
    const made = Object.values(values).map(literal);
    return {
      sql: `INSERT INTO ${from} (${names}) VALUES (${made.map((each) => each.run).join(', ')})`,
      params,
      shown: `INSERT INTO ${from} (${names}) VALUES (${made.map((each) => each.shown).join(', ')})`,
      before: null,
    };
  }
  // PostgreSQL: ONLY this table, never the tables that inherit from it (review finding 7).
  const only = engine === 'postgres' ? 'ONLY ' : '';
  const keyNames = Object.keys(key);
  if (primary.length === 0) throw validation(`${table.name} has no primary key: change its rows by hand.`);
  if (keyNames.length !== primary.length || !primary.every((name) => keyNames.includes(name)))
    throw validation(`Name the row by its whole primary key: ${primary.join(', ')}.`);
  if (Object.values(key).some((value) => value === null)) throw validation('A primary key value is never null.');
  // The read of the row as it is now uses its own literals (never the change's parameters).
  const where = Object.entries(key)
    .map(([name, value]) => `${quoteName(name)} = ${pgLiteral(value)}`)
    .join(' AND ');
  const before = `SELECT * FROM ${only}${from} WHERE ${where}`;
  if (body.operation === 'update') {
    if (Object.keys(values).length === 0) throw validation('An update needs the values it sets.');
    const set = pairs(values, ', ');
    const at = pairs(key, ' AND ');
    return {
      sql: `UPDATE ${only}${from} SET ${set.run} WHERE ${at.run}`,
      params,
      shown: `UPDATE ${only}${from} SET ${set.shown} WHERE ${at.shown}`,
      before,
    };
  }
  const at = pairs(key, ' AND ');
  return {
    sql: `DELETE FROM ${only}${from} WHERE ${at.run}`,
    params,
    shown: `DELETE FROM ${only}${from} WHERE ${at.shown}`,
    before,
  };
}

async function readBefore(
  env: ReadEnv,
  principal: Principal,
  record: DatabaseRecord,
  sql: string,
): Promise<DatabaseRows> {
  const page = { offset: 0, limit: 2 };
  if (record.engine === 'sqlite') return sqliteRead(record.filePath ?? '', sql, page);
  const read = await runPsql(env, principal, record, readScript(sql, page), 'row before a change');
  return scrubbedRows(rowsOf(read.output, page, 0), read.scrub);
}

/** Runs an approved change once; what the card's execution records (scrubbed). */
export async function applyChange(
  env: ReadEnv,
  principal: Principal,
  record: DatabaseRecord,
  built: BuiltChange,
): Promise<string> {
  if (record.engine === 'sqlite') {
    await sqliteWrite(record.filePath ?? '', built.sql, built.params);
    return 'One row changed.';
  }
  return applyPostgres(env, principal, record, built);
}

/** The message psql's failed count check ends with (the division in `ONE_ROW_CHECK`). */
const NOT_ONE_ROW = /division by zero/i;

/**
 * PostgreSQL's write: the change in a CTE whose count must be exactly one, else a division by zero fails the
 * statement and ON_ERROR_STOP leaves COMMIT unrun, so the transaction rolls back (review finding 7; SQLite's own
 * check is in ./sqlite.ts). The divisor depends on the count (re-review R3): `ELSE 1 / 0` is a constant the planner
 * folds into an error for every change. The role check runs first, as for a read.
 */
export function postgresWriteScript(sql: string): string {
  return [
    'SET client_min_messages = error;',
    'SET standard_conforming_strings = on;',
    ROLE_CHECK_SQL,
    'BEGIN;',
    `WITH cc_change AS (\n${sql} RETURNING 1\n) SELECT 1 / (CASE WHEN count(*) = 1 THEN 1 ELSE 0 END) AS changed FROM cc_change`,
    ';',
    'COMMIT;',
    '',
  ].join('\n');
}

async function applyPostgres(
  env: ReadEnv,
  principal: Principal,
  record: DatabaseRecord,
  built: BuiltChange,
): Promise<string> {
  try {
    await runPsql(env, principal, record, postgresWriteScript(built.sql), 'approved change', PSQL_WRITE_COMMAND);
  } catch (error) {
    if (error instanceof Error && NOT_ONE_ROW.test(error.message))
      throw new Error('The change would touch more or fewer than one row: nothing was written.', { cause: error });
    throw error;
  }
  return 'One row changed.';
}

/** The database as it is at Apply, when it is still what the card was filed against (else nothing runs). */
async function stillAsFiled(
  env: ReadEnv,
  principal: Principal,
  databaseId: string,
  filedAs: string,
  options: { readonly projectId?: string },
): Promise<DatabaseRecord> {
  const now = await getDatabase(env, principal, databaseId).catch(() => null);
  if (now === null) throw new Error('The database was removed since this card was filed: nothing was written.');
  if ((await connectionFingerprint(env, now)) !== filedAs)
    throw new Error('The database’s connection or credential changed since this card was filed: nothing was written.');
  if (options.projectId !== undefined && !now.projectIds.includes(options.projectId))
    throw new Error('The database was unlinked from the project since this card was filed: nothing was written.');
  return now;
}

/** What every card adds to its reason: the statement is one row, its side effects may not be. */
export const SIDE_EFFECTS =
  'Triggers and foreign keys with ON DELETE/UPDATE CASCADE (or SET NULL) can change other rows too.';

/** Files a change as a card (after checking it names one real row); it runs when a manager presses Apply. */
export async function proposeChange(
  env: ReadEnv,
  principal: Principal,
  databaseId: string,
  body: ProposeDatabaseChangeRequest,
  requester: ApprovalRequester = { kind: 'code', id: 'databases', name: 'Databases', ownerId: principal.userId },
  /** An agent's card: the session's project, which the database must still be linked to at Apply. */
  options: { readonly projectId?: string } = {},
): Promise<DatabaseChangeProposal> {
  const record = await usable(env, principal, databaseId);
  const filedAs = await connectionFingerprint(env, record);
  const schema = record.engine === 'postgres' ? (body.schema ?? 'public') : null;
  const table = (await listTables(env, principal, databaseId)).find(
    (each) => each.name === body.table && each.schema === schema,
  );
  if (table?.kind !== 'table') throw validation('That table is not in this database.');
  const built = buildChange(record.engine, table, body);
  let before: DatabaseRows | null = null;
  if (built.before !== null) {
    before = await readBefore(env, principal, record, built.before);
    if (before.rows.length !== 1) throw validation('No row has that key: nothing to change.');
  }
  const preview: DatabaseChangePreview = {
    database: record.name,
    engine: record.engine,
    table: schema === null ? table.name : `${schema}.${table.name}`,
    operation: body.operation,
    statement: built.shown,
    before,
    values: body.operation === 'delete' ? null : visibleCells(body.values ?? {}),
  };
  const approvalId = await fileCard(env.services, principal, {
    tool: 'database_change',
    title: `${body.operation === 'insert' ? 'Add a row to' : body.operation === 'update' ? 'Change a row of' : 'Delete a row of'} ${preview.table} in ${record.name}`,
    reason: body.reason === undefined ? SIDE_EFFECTS : `${body.reason}\n\n${SIDE_EFFECTS}`,
    args: { databaseId, operation: body.operation, table: preview.table, statement: built.shown },
    preview: { kind: 'database_change', data: preview },
    risk: body.operation === 'delete' ? 'critical' : 'high',
    requester,
    approveLabel: 'Apply',
    // Who may press Apply: a manager of the database's organisation, at the moment they press.
    mayDecide: (decider) => mayManage(decider, record.orgId),
    run: async () =>
      applyChange(env, principal, await stillAsFiled(env, principal, databaseId, filedAs, options), built),
  });
  return { approvalId, preview };
}
