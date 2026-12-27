/**
 * A linked PostgreSQL database, reached through a paired machine where `psql` runs (the machines module's command
 * path, ../machines/commands.ts). Nothing secret is on a command line: the command is a fixed `sh` script that reads
 * the connection (PGHOST, PGPORT, PGDATABASE, PGUSER, PGPASSWORD, PGSSLMODE) from its stdin, one line each, and hands
 * the rest of stdin to `psql -f -`. The machines audit sees `sh`, never the SQL or the password.
 *
 * The password is never in a process's environment (any process of the same OS user reads /proc/<pid>/environ, review
 * finding 5): it goes into a password file (PGPASSFILE) made 0600 in a fresh 0700 folder, written by the shell's own
 * `printf`, and removed when psql ends (or the script is stopped). What is left: a process of the same OS user that
 * reads that file, or the shell's memory, during the read still sees it; so anyone who may run commands as that user
 * on the machine effectively holds the credential (link with a SELECT-only role). psql is taken from a fixed list of
 * absolute paths, never through PATH, so a `psql` planted earlier on PATH is never run.
 *
 * A read runs with `default_transaction_read_only=on` (PGOPTIONS) INSIDE `BEGIN READ ONLY`, with a statement timeout,
 * and ends `ROLLBACK`: a statement the guard (./guard.ts) let through still cannot write or sleep past the timeout.
 * Every answer is scrubbed of the connection's values (`scrub`) before it goes anywhere.
 */
import type { DatabaseCell, DatabaseRows, DatabaseTable } from '../../../src/api/contract/index.ts';
import type { FieldValues } from '../credentials/fields.ts';

export const PG_STATEMENT_TIMEOUT_MS = 15_000;
/** An agent's read is stopped sooner than a person's, so an agent cannot hold locks for long. */
export const AGENT_READ_TIMEOUT_MS = 5_000;
/** How psql writes a NULL (so it is told from an empty text). */
export const PG_NULL = '__CC_NULL__';
const ENV_ORDER = ['PGHOST', 'PGPORT', 'PGDATABASE', 'PGUSER', 'PGPASSWORD', 'PGSSLMODE'] as const;
type PgEnv = Partial<Record<(typeof ENV_ORDER)[number], string>>;

/** Where psql is looked for, in order (absolute paths only). */
export const PSQL_PATHS = [
  '/usr/bin/psql',
  '/usr/local/bin/psql',
  '/opt/homebrew/bin/psql',
  '/usr/local/pgsql/bin/psql',
  '/usr/lib/postgresql/*/bin/psql',
  '/usr/pgsql-*/bin/psql',
] as const;

/** The machine's command: read the connection from stdin, then run psql on the rest of stdin. */
export const PSQL_COMMAND = [
  'unset PGPASSWORD PGPASSFILE; pw=;',
  `for v in ${ENV_ORDER.join(' ')}; do IFS= read -r line || exit 97;`,
  'if [ "$v" = PGPASSWORD ]; then pw=$line; elif [ -n "$line" ]; then export "$v=$line"; else unset "$v"; fi; done;',
  `P=; for p in ${PSQL_PATHS.join(' ')}; do if [ -x "$p" ]; then P=$p; break; fi; done;`,
  '[ -n "$P" ] || { echo "psql is not installed on this machine" >&2; exit 98; };',
  // A password file a killed run left behind (SIGKILL skips the trap) is removed by the next run, after 5 minutes.
  't=${TMPDIR:-/tmp}; find "$t" -maxdepth 1 -type d -name "cc-pg.*" -mmin +5 -exec rm -rf {} + 2>/dev/null;',
  'd=$(mktemp -d "$t/cc-pg.XXXXXXXX") || exit 96; trap \'rm -rf "$d"\' EXIT HUP INT TERM; chmod 700 "$d" || exit 96;',
  'if [ -n "$pw" ]; then (umask 077; printf \'*:*:*:*:%s\\n\' "$pw" > "$d/pgpass") || exit 96; export PGPASSFILE="$d/pgpass"; fi; pw=;',
  `export PGOPTIONS="-c default_transaction_read_only=on -c statement_timeout=${String(PG_STATEMENT_TIMEOUT_MS)}";`,
  `"$P" -X -q -w -v ON_ERROR_STOP=1 --csv -P null=${PG_NULL} -f -`,
].join(' ');

/** The same for an approved write (./changes.ts): its own `BEGIN … COMMIT` decides, so the read-only default is off. */
export const PSQL_WRITE_COMMAND = PSQL_COMMAND.replace(
  'default_transaction_read_only=on',
  'default_transaction_read_only=off',
);

export class PostgresConnectionError extends Error {
  override readonly name = 'PostgresConnectionError';
}

/** The connection's variables from a credential: a `secret` holding a postgres:// URI, or an `env_set` of PG*. */
export function connectionOf(type: string, values: FieldValues): PgEnv {
  let env: PgEnv;
  if (type === 'env_set') {
    env = Object.fromEntries(ENV_ORDER.filter((key) => values[key] !== undefined).map((key) => [key, values[key]]));
  } else {
    const raw = (values['value'] ?? '').trim();
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      throw new PostgresConnectionError('The credential is not a postgres:// connection URI.');
    }
    if (url.protocol !== 'postgres:' && url.protocol !== 'postgresql:')
      throw new PostgresConnectionError('The credential is not a postgres:// connection URI.');
    const sslmode = url.searchParams.get('sslmode');
    env = {
      ...(url.hostname === '' ? {} : { PGHOST: decodeURIComponent(url.hostname).replace(/^\[|\]$/g, '') }),
      ...(url.port === '' ? {} : { PGPORT: url.port }),
      ...(url.pathname.length > 1 ? { PGDATABASE: decodeURIComponent(url.pathname.slice(1)) } : {}),
      ...(url.username === '' ? {} : { PGUSER: decodeURIComponent(url.username) }),
      ...(url.password === '' ? {} : { PGPASSWORD: decodeURIComponent(url.password) }),
      ...(sslmode === null ? {} : { PGSSLMODE: sslmode }),
    };
  }
  for (const value of Object.values(env)) {
    if (/[\r\n\0]/.test(value)) throw new PostgresConnectionError('A connection value holds a line break.');
  }
  return env;
}

/** The secret parts of a connection, for the scrub (the password, and the whole URI it came in). */
export function secretsOf(type: string, values: FieldValues, env: PgEnv): readonly string[] {
  const found = [env.PGPASSWORD, type === 'env_set' ? undefined : values['value']];
  // Short ones too (review finding 8): the scrub of a short password is the caller's (./reads.ts).
  return found.filter((value): value is string => value !== undefined && value !== '');
}

/** A password as a .pgpass field (`\\` and `:` escaped). */
export const pgpassField = (value: string): string => value.replaceAll('\\', '\\\\').replaceAll(':', '\\:');

/** What goes to the command's stdin: the connection, one line per variable, then the script. */
export function stdinOf(env: PgEnv, script: string): string {
  const line = (key: (typeof ENV_ORDER)[number]) =>
    key === 'PGPASSWORD' ? pgpassField(env[key] ?? '') : (env[key] ?? '');
  return `${ENV_ORDER.map(line).join('\n')}\n${script}`;
}

/** What the role check's failure says in psql's error (a cast of the role's name, so it fails only for that row). */
export const ROLE_REFUSED_MARK = 'cc_role_refused';

/**
 * The least-privilege wall (re-review R2): before every read and every write, the connection's role must be no
 * superuser, have no REPLICATION or BYPASSRLS, and be a member of none of the built-in roles that signal other
 * sessions, read or write server files, run server programs, write all data or manage the server. pg_monitor and
 * pg_read_all_* are allowed: they only read. The check is data-dependent (the ELSE arm casts the role's own name),
 * so the planner cannot fold it into an error for every role; `\gset` keeps its row out of the answer.
 */
export const ROLE_CHECK_SQL = [
  "SELECT CASE WHEN r.rolsuper OR r.rolreplication OR r.rolbypassrls OR EXISTS (SELECT 1 FROM pg_roles p WHERE p.rolname IN ('pg_signal_backend', 'pg_read_server_files', 'pg_write_server_files', 'pg_execute_server_program', 'pg_write_all_data', 'pg_checkpoint', 'pg_create_subscription', 'pg_signal_autovacuum_worker', 'pg_use_reserved_connections') AND pg_has_role(r.oid, p.oid, 'MEMBER'))",
  `  THEN (r.rolname || ' ${ROLE_REFUSED_MARK}')::int ELSE 1 END AS cc_role_ok FROM pg_roles r WHERE r.rolname = current_user \\gset`,
].join('\n');

/** What a refused role is told, with the SQL that makes one that may only read. */
export const ROLE_REFUSED_MESSAGE = [
  'This database is linked with a role that can do more than read (a superuser, REPLICATION, BYPASSRLS, or a member of pg_signal_backend, pg_read_server_files, pg_write_server_files or pg_execute_server_program). Link it with a role that may only SELECT, for example:',
  "CREATE ROLE cuck_reader LOGIN PASSWORD 'a long password';",
  'GRANT CONNECT ON DATABASE your_db TO cuck_reader; GRANT USAGE ON SCHEMA public TO cuck_reader;',
  'GRANT SELECT ON ALL TABLES IN SCHEMA public TO cuck_reader;  (and INSERT/UPDATE/DELETE only on tables you want changed through cards)',
].join('\n');

const preamble = (timeoutMs: number): string =>
  [
    'SET client_min_messages = error;',
    'SET standard_conforming_strings = on;',
    `SET statement_timeout = ${String(Math.round(timeoutMs))};`,
    ROLE_CHECK_SQL,
  ].join('\n');

/** A read's script: read-only transaction, the page asked for, rolled back. `statement` passed ./guard.ts. */
export function readScript(
  statement: string,
  page: { readonly offset: number; readonly limit: number },
  timeoutMs: number = PG_STATEMENT_TIMEOUT_MS,
): string {
  const wraps = /^\s*(select|with|values|table)\b/i.test(statement) || /^\s*\(/.test(statement);
  const body = wraps
    ? `SELECT * FROM (\n${statement}\n) AS cc_page LIMIT ${String(page.limit + 1)} OFFSET ${String(page.offset)}`
    : statement;
  return `${preamble(timeoutMs)}\nBEGIN READ ONLY;\n${body}\n;\nROLLBACK;\n`;
}

/** The tables and views outside the system schemas, one row per column. */
export const TABLES_SQL = `SELECT c.table_schema, c.table_name, t.table_type, c.column_name, c.data_type, c.is_nullable,
  EXISTS (SELECT 1 FROM information_schema.table_constraints tc
    JOIN information_schema.key_column_usage k ON k.constraint_name = tc.constraint_name
      AND k.table_schema = tc.table_schema AND k.table_name = tc.table_name
    WHERE tc.constraint_type = 'PRIMARY KEY' AND tc.table_schema = c.table_schema
      AND tc.table_name = c.table_name AND k.column_name = c.column_name) AS pk
FROM information_schema.columns c
JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name
WHERE c.table_schema NOT IN ('pg_catalog', 'information_schema')
ORDER BY c.table_schema, c.table_name, c.ordinal_position`;

/** psql's CSV (RFC 4180, a header line first): its columns and rows of text or null. */
export function parseCsv(text: string): {
  readonly columns: readonly string[];
  readonly rows: readonly DatabaseCell[][];
} {
  const records: { value: string; quoted: boolean }[][] = [];
  let record: { value: string; quoted: boolean }[] = [];
  let value = '';
  let quoted = false;
  let inQuotes = false;
  const endValue = () => {
    record.push({ value, quoted });
    value = '';
    quoted = false;
  };
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i] ?? '';
    if (inQuotes) {
      if (c === '"' && text[i + 1] === '"') {
        value += '"';
        i += 1;
      } else if (c === '"') inQuotes = false;
      else value += c;
    } else if (c === '"') {
      inQuotes = true;
      quoted = true;
    } else if (c === ',') endValue();
    else if (c === '\n' || (c === '\r' && text[i + 1] === '\n')) {
      if (c === '\r') i += 1;
      endValue();
      records.push(record);
      record = [];
    } else value += c;
  }
  if (value !== '' || quoted || record.length > 0) {
    endValue();
    records.push(record);
  }
  const [header, ...rest] = records;
  return {
    columns: (header ?? []).map((each) => each.value),
    rows: rest.map((row) => row.map((each) => (!each.quoted && each.value === PG_NULL ? null : each.value))),
  };
}

/** A read's page from psql's output (it asked for one row more than the page to know whether more follow). */
export function rowsOf(
  output: string,
  page: { readonly offset: number; readonly limit: number },
  ms: number,
): DatabaseRows {
  const parsed = parseCsv(output);
  return {
    columns: parsed.columns,
    rows: parsed.rows.slice(0, page.limit),
    offset: page.offset,
    limit: page.limit,
    hasMore: parsed.rows.length > page.limit,
    ms,
  };
}

/** The tables from TABLES_SQL's rows. */
export function tablesOf(output: string): readonly DatabaseTable[] {
  const tables = new Map<
    string,
    { schema: string; name: string; kind: 'table' | 'view'; columns: DatabaseTable['columns'][number][] }
  >();
  for (const row of parseCsv(output).rows) {
    const [schema, name, type, column, dataType, nullable, pk] = row.map((cell) => String(cell ?? ''));
    const key = `${schema ?? ''}.${name ?? ''}`;
    let table = tables.get(key);
    if (table === undefined) {
      table = { schema: schema ?? '', name: name ?? '', kind: type === 'VIEW' ? 'view' : 'table', columns: [] };
      tables.set(key, table);
    }
    table.columns.push({
      name: column ?? '',
      type: dataType ?? '',
      nullable: nullable === 'YES',
      primaryKey: pk === 't' || pk === 'true',
    });
  }
  return [...tables.values()];
}
