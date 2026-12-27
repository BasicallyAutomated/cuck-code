/**
 * Read-only browsing of a linked database (src/api/contract/databases.ts › listDatabaseTables, listDatabaseRows,
 * runDatabaseQuery), for the organisation's managers (./access.ts):
 *
 *  - every statement passes the read guard (./guard.ts) first, and then runs where it cannot write anyway: a SQLite
 *    file opened read-only in a child process (./sqlite.ts), a PostgreSQL database in a read-only transaction through
 *    a paired machine's `psql` (./postgres.ts);
 *  - a PostgreSQL connection is its credential's (../credentials), opened for this one read from the store of the
 *    person who set it, its use logged there, and every answer and error scrubbed of its values;
 *  - a table's page names the table as a quoted name (a quote inside doubled), never as SQL.
 */
import { statSync } from 'node:fs';
import type { DatabaseRows, DatabaseTable } from '../../../src/api/contract/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import { forbidden, HttpError, validation } from '../../core/errors.ts';
import type { AppServices } from '../../core/module.ts';
import { SecretRegistry, secretMarker } from '../../core/secrets/index.ts';
import { registerValues } from '../credentials/fields.ts';
import { credentialsDb } from '../credentials/repo.ts';
import { openStored, recordUse, type CredentialRow } from '../credentials/service.ts';
import { machineCommandsOf } from '../machines/module.ts';
import { actorFor, type Actor } from '../machines/service.ts';
import { mayManage } from './access.ts';
import { guardRead } from './guard.ts';
import {
  connectionOf,
  PSQL_COMMAND,
  ROLE_REFUSED_MARK,
  ROLE_REFUSED_MESSAGE,
  readScript,
  rowsOf,
  secretsOf,
  stdinOf,
  TABLES_SQL,
  tablesOf,
} from './postgres.ts';
import type { DatabaseRecord } from './repo.ts';
import { getDatabase, type StoreEnv } from './service.ts';
import { quoteName, sqliteRead, sqliteTables } from './sqlite.ts';

export type ReadEnv = StoreEnv & { readonly services: AppServices };

/** One command on a machine with stdin (the machines module's tool road); a proof plants its own. */
export interface PsqlPort {
  run(input: {
    readonly actor: Actor;
    readonly machineId: string;
    readonly folder: string;
    readonly command: string;
    readonly stdin: string;
    readonly timeoutMs: number;
  }): Promise<{ readonly exitCode: number | null; readonly output: string; readonly error: string | null }>;
}

export const psqlSeams: { port: PsqlPort | null } = { port: null };

function psqlPort(services: AppServices): PsqlPort {
  if (psqlSeams.port !== null) return psqlSeams.port;
  const commands = machineCommandsOf(services);
  if (commands === undefined) throw new HttpError('unavailable', 'Machines are not running on this app.');
  return {
    run: async (input) => {
      const result = await commands.run(
        input.actor,
        input.machineId,
        { command: input.command, job: 'tool', level: 'direct', root: input.folder, timeoutMs: input.timeoutMs },
        { stdin: input.stdin },
      );
      return { exitCode: result.exitCode, output: result.output, error: result.ran ? null : result.error };
    },
  };
}

export const DEFAULT_PAGE = 100;
const PSQL_TIMEOUT_MS = 30_000;

/** The database, when `principal` may use its data (the organisation's managers). */
export async function usable(env: StoreEnv, principal: Principal, id: string): Promise<DatabaseRecord> {
  const record = await getDatabase(env, principal, id);
  if (!mayManage(principal, record.orgId)) throw forbidden('Only the organisation’s managers read its databases.');
  return record;
}

/**
 * What a database's connection is now (review finding 6): where it lives (the file and its inode, the machine and
 * folder), whose credential by name, and that credential's id, value fingerprint and last change. A card compares it
 * at Apply with what it was when filed.
 */
export async function connectionFingerprint(env: StoreEnv, record: DatabaseRecord): Promise<string> {
  let credential: readonly unknown[] | null = null;
  if (record.credentialOwnerId !== null && record.credentialName !== null) {
    const row = await credentialsDb(env.db)
      .selectFrom('credentials')
      .select(['id', 'fingerprint', 'updated_at'])
      .where('user_id', '=', record.credentialOwnerId)
      .where('name', '=', record.credentialName)
      .executeTakeFirst();
    credential = row === undefined ? null : [row.id, row.fingerprint, new Date(row.updated_at).toISOString()];
  }
  let file: readonly unknown[] | null = null;
  if (record.filePath !== null) {
    try {
      const stat = statSync(record.filePath);
      file = [stat.dev, stat.ino];
    } catch {
      file = ['missing'];
    }
  }
  return JSON.stringify([
    record.engine,
    record.filePath,
    file,
    record.machineId,
    record.machineFolder,
    record.credentialName,
    record.credentialOwnerId,
    credential,
  ]);
}

/** A PostgreSQL connection opened for one use: its variables, and the scrub of everything secret in it. */
interface Opened {
  readonly env: ReturnType<typeof connectionOf>;
  readonly scrub: (text: string) => string;
  /** Logs the credential's use (once it was delivered to the machine). */
  used(): Promise<void>;
}

async function openConnection(
  env: ReadEnv,
  principal: Principal,
  record: DatabaseRecord,
  what: string,
): Promise<Opened> {
  const owner = record.credentialOwnerId;
  if (owner === null || record.credentialName === null)
    throw validation('The person who set this database’s credential is gone: set its credential again.');
  const row = (await credentialsDb(env.db)
    .selectFrom('credentials')
    .selectAll()
    .where('user_id', '=', owner)
    .where('name', '=', record.credentialName)
    .executeTakeFirst()) as CredentialRow | undefined;
  const values = row === undefined ? null : openStored(env.services, row);
  if (row === undefined || values === null)
    throw validation(`The credential ${record.credentialName} cannot be opened.`);
  const registry = new SecretRegistry();
  registerValues(registry, row.type, row.name, values);
  const connection = connectionOf(row.type, values);
  const secrets = secretsOf(row.type, values, connection);
  for (const secret of secrets) registry.add(secret, secretMarker(row.name));
  // The registry keeps only values of 8 characters or more; a shorter password is scrubbed here (review finding 8).
  const short = secrets.filter((secret) => secret.length < 8);
  const used = () =>
    recordUse(
      { db: env.db, services: env.services },
      {
        credentialId: row.id,
        userId: owner,
        sessionId: null,
        projectId: null,
        tool: 'exec',
        host: null,
        outcome: 'used',
        detail: `database ${record.name}: ${what} by ${principal.displayName}`,
      },
    );
  const marker = secretMarker(row.name);
  return {
    env: connection,
    used,
    scrub: (text) => short.reduce((done, secret) => done.split(secret).join(marker), registry.scrub(text)),
  };
}

/** Runs a script with psql on the database's machine; its CSV output, or a scrubbed refusal. */
export async function runPsql(
  env: ReadEnv,
  principal: Principal,
  record: DatabaseRecord,
  script: string,
  what: string,
  command: string = PSQL_COMMAND,
): Promise<{ readonly output: string; readonly scrub: (text: string) => string }> {
  if (record.machineId === null || record.machineFolder === null)
    throw validation('This database’s machine was removed: choose another.');
  const opened = await openConnection(env, principal, record, what);
  let answer: Awaited<ReturnType<PsqlPort['run']>>;
  try {
    answer = await psqlPort(env.services).run({
      actor: actorFor(principal),
      machineId: record.machineId,
      folder: record.machineFolder,
      command,
      stdin: stdinOf(opened.env, script),
      timeoutMs: PSQL_TIMEOUT_MS,
    });
  } catch (error) {
    // Never delivered (the machine did not take it): no use is logged.
    throw new HttpError(
      'unavailable',
      opened.scrub(error instanceof Error ? error.message : String(error)).slice(0, 500),
    );
  }
  await opened.used();
  if (answer.error !== null) throw new HttpError('unavailable', opened.scrub(answer.error).slice(0, 500));
  if (answer.exitCode !== 0 && answer.output.includes(ROLE_REFUSED_MARK)) throw validation(ROLE_REFUSED_MESSAGE);
  if (answer.exitCode !== 0) {
    const said = opened.scrub(answer.output).trim().split('\n').slice(-3).join('\n');
    throw validation(said === '' ? `psql ended with ${String(answer.exitCode)}.` : said.slice(0, 1000));
  }
  return { output: opened.scrub(answer.output), scrub: opened.scrub };
}

/**
 * A page scrubbed AFTER it is decoded (review finding 8): a secret held in the data with a `"` comes out of psql's CSV
 * with the quote doubled, which the scrub of the raw text misses and the decoding restores.
 */
export function scrubbedRows(rows: DatabaseRows, scrub: (text: string) => string): DatabaseRows {
  return {
    ...rows,
    columns: rows.columns.map(scrub),
    rows: rows.rows.map((row) => row.map((cell) => (typeof cell === 'string' ? scrub(cell) : cell))),
  };
}

/** The shortest password a PostgreSQL connection may be linked with (re-review R5). */
export const MIN_PASSWORD_CHARS = 8;

/**
 * A PostgreSQL connection's check before it is linked (re-review R2, R5): its password is at least
 * MIN_PASSWORD_CHARS long, and when its machine answers, its role may only read (ROLE_CHECK_SQL; checked again before
 * every read and write, so a machine that is offline now is checked at the first read).
 */
export async function checkLink(env: ReadEnv, principal: Principal, draft: DatabaseRecord): Promise<void> {
  const opened = await openConnection(env, principal, draft, 'link check');
  const password = opened.env.PGPASSWORD;
  if (password !== undefined && password.length < MIN_PASSWORD_CHARS)
    throw validation(
      `The connection's password is shorter than ${String(MIN_PASSWORD_CHARS)} characters: give its role a longer one first.`,
    );
  try {
    await runPsql(env, principal, draft, readScript('SELECT 1', { offset: 0, limit: 1 }), 'link check');
  } catch (error) {
    if (error instanceof HttpError && error.code === 'unavailable') return;
    throw error;
  }
}

async function sqliteOr400<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (error) {
    throw validation(error instanceof Error ? error.message.slice(0, 1000) : String(error));
  }
}

export async function listTables(env: ReadEnv, principal: Principal, id: string): Promise<readonly DatabaseTable[]> {
  const record = await usable(env, principal, id);
  if (record.engine === 'sqlite') return sqliteOr400(sqliteTables(record.filePath ?? ''));
  const read = await runPsql(env, principal, record, readScript(TABLES_SQL, { offset: 0, limit: 100_000 }), 'tables');
  return tablesOf(read.output).map((table) => ({
    ...table,
    schema: table.schema === null ? null : read.scrub(table.schema),
    name: read.scrub(table.name),
    columns: table.columns.map((column) => ({
      ...column,
      name: read.scrub(column.name),
      type: read.scrub(column.type),
    })),
  }));
}

const pageOf = (offset: number | undefined, limit: number | undefined) => ({
  offset: offset ?? 0,
  limit: limit ?? DEFAULT_PAGE,
});

export async function readTable(
  env: ReadEnv,
  principal: Principal,
  id: string,
  query: { readonly table: string; readonly schema?: string; readonly offset?: number; readonly limit?: number },
): Promise<DatabaseRows> {
  const record = await usable(env, principal, id);
  const page = pageOf(query.offset, query.limit);
  // Quoted names (a quote inside doubled): the table is a name, never SQL; a missing one is the engine's error.
  const from = (record.engine === 'postgres' ? `${quoteName(query.schema ?? 'public')}.` : '') + quoteName(query.table);
  if (record.engine === 'sqlite') {
    const rows = await sqliteOr400(
      sqliteRead(
        record.filePath ?? '',
        `SELECT * FROM ${from} LIMIT ${String(page.limit + 1)} OFFSET ${String(page.offset)}`,
        {
          offset: 0,
          limit: page.limit,
        },
      ),
    );
    return { ...rows, offset: page.offset };
  }
  const started = performance.now();
  const { output, scrub } = await runPsql(
    env,
    principal,
    record,
    readScript(`SELECT * FROM ${from}`, page),
    `rows of ${query.table}`,
  );
  return scrubbedRows(rowsOf(output, page, Math.round(performance.now() - started)), scrub);
}

export async function runQuery(
  env: ReadEnv,
  principal: Principal,
  id: string,
  body: { readonly sql: string; readonly limit?: number },
  /** How long the statement may run: a person's default, an agent's shorter bound. */
  timeoutMs?: number,
): Promise<DatabaseRows> {
  const record = await usable(env, principal, id);
  const guarded = guardRead(body.sql, record.engine);
  if (!guarded.ok) throw validation(guarded.reason);
  const page = pageOf(0, body.limit);
  if (record.engine === 'sqlite')
    return sqliteOr400(sqliteRead(record.filePath ?? '', guarded.statement, page, timeoutMs));
  const started = performance.now();
  const { output, scrub } = await runPsql(
    env,
    principal,
    record,
    readScript(guarded.statement, page, timeoutMs),
    'query',
  );
  return scrubbedRows(rowsOf(output, page, Math.round(performance.now() - started)), scrub);
}
