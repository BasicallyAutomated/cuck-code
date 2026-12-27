/**
 * The read guard (pure): a query runs only when it is ONE read statement. It is the second wall: every read also runs
 * on a read-only open (SQLite) or in a read-only transaction (PostgreSQL), so a statement the guard missed still
 * cannot write. The guard refuses, outside string literals and comments:
 *
 *  - more than one statement (`;` anywhere but at the very end), an unterminated literal or comment;
 *  - a first word other than SELECT, WITH, EXPLAIN, VALUES, TABLE and SHOW (PostgreSQL), or PRAGMA (SQLite, one of
 *    the pragmas that only read, with no value);
 *  - for PostgreSQL, any `;` but a trailing one (even quoted), and any Unicode-escape name or string (`U&"…"`);
 *  - any word that writes or changes the session (INSERT, UPDATE, DELETE, MERGE, CREATE, DROP, COPY, ATTACH, SET, INTO,
 *    …), so a write smuggled into a CTE (`WITH x AS (DELETE …)`) or `SELECT … INTO` is refused;
 *  - any function that sleeps, signals other sessions, reads or writes server files, or opens other connections
 *    (`pg_sleep`, `pg_terminate_backend`, `lo_export`, `dblink`, `load_extension`, `writefile`, …);
 *  - for PostgreSQL, any backslash: the statement goes to `psql`, whose `\!`, `\o |…` and `\copy … program` would run
 *    commands on the machine.
 */
import type { DatabaseEngine } from './repo.ts';

export const MAX_QUERY_CHARS = 20_000;

const STARTS: Readonly<Record<DatabaseEngine, ReadonlySet<string>>> = {
  sqlite: new Set(['select', 'with', 'explain', 'values', 'pragma']),
  postgres: new Set(['select', 'with', 'explain', 'values', 'table', 'show']),
};

const WRITE_WORDS: ReadonlySet<string> = new Set([
  'insert',
  'update',
  'delete',
  'merge',
  'upsert',
  'replace',
  'create',
  'drop',
  'alter',
  'truncate',
  'grant',
  'revoke',
  'copy',
  'attach',
  'detach',
  'vacuum',
  'reindex',
  'analyze',
  'analyse',
  'call',
  'do',
  'lock',
  'listen',
  'notify',
  'unlisten',
  'prepare',
  'execute',
  'deallocate',
  'set',
  'reset',
  'begin',
  'commit',
  'rollback',
  'savepoint',
  'release',
  'start',
  'abort',
  'into',
  'load',
  'import',
  'refresh',
  'cluster',
  'discard',
  'checkpoint',
  'comment',
  'security',
  'owner',
  'nextval',
  'setval',
]);

/**
 * Functions refused by name (a deny-list, not an allow-list: a read legitimately calls the database's own and its
 * extensions' functions, which no list here could name; the real wall against a function that is no table write is
 * the role the database is linked with, which should hold SELECT grants only). Families are refused by prefix: every
 * `dblink*`, `lo_*`, `pg_ls_*`, `pg_file_*`, `pg_read_*`, `pg_stat_reset*`, advisory locks (shared ones too),
 * replication slots and origins, backup and WAL control.
 */
const DENIED_PREFIXES: readonly string[] = [
  'pg_sleep',
  'pg_terminate',
  'pg_cancel',
  'pg_reload',
  'pg_rotate',
  'pg_read_',
  'pg_ls_',
  'pg_stat_file',
  'pg_stat_reset',
  'pg_file_',
  'pg_logdir',
  'pg_advisory',
  'pg_try_advisory',
  'pg_switch_wal',
  'pg_promote',
  'pg_wal_replay',
  'pg_create_',
  'pg_drop_replication',
  'pg_replication_',
  'pg_logical_',
  'pg_copy_',
  'pg_backup',
  'pg_start_backup',
  'pg_stop_backup',
  'pg_log_backend',
  'pg_import_system',
  'pg_notify',
  'lo_',
  'dblink',
  'set_config',
  'query_to_xml',
  'cursor_to_xml',
  'load_extension',
  'fts3_tokenizer',
  // Functions that run a SQL string (re-review R2), in this backend or another, and whole-database dumps.
  'ts_stat',
  'ts_rewrite',
  'database_to_xml',
  'schema_to_xml',
  'table_to_xml',
  'pg_stat_statements_reset',
  'pg_background',
  'crosstab',
  'connectby',
  'pgr_',
  'http_',
];
const DENIED_FUNCTIONS: ReadonlySet<string> = new Set(['writefile', 'readfile', 'edit', 'randomblob', 'zeroblob']);
const denied = (name: string): boolean =>
  DENIED_FUNCTIONS.has(name) || DENIED_PREFIXES.some((prefix) => name.startsWith(prefix));

/** SQLite's pragmas that only read; the first group may name a table or index. Any other PRAGMA is refused. */
const PRAGMAS_WITH_ARGUMENT: ReadonlySet<string> = new Set([
  'table_info',
  'table_xinfo',
  'index_list',
  'index_info',
  'index_xinfo',
  'foreign_key_list',
  'foreign_key_check',
  'integrity_check',
  'quick_check',
  'table_list',
]);
const PRAGMAS_BARE: ReadonlySet<string> = new Set([
  ...PRAGMAS_WITH_ARGUMENT,
  'database_list',
  'collation_list',
  'function_list',
  'pragma_list',
  'compile_options',
  'user_version',
  'schema_version',
  'page_count',
  'page_size',
  'freelist_count',
  'encoding',
]);

export interface GuardRefusal {
  readonly ok: false;
  readonly reason: string;
}
export type GuardResult = { readonly ok: true; readonly statement: string } | GuardRefusal;

const refuse = (reason: string): GuardRefusal => ({ ok: false, reason });

/**
 * As PostgreSQL's scanner (scan.l, psqlscan.l): a dollar tag and an identifier may hold digits (not first). Every
 * byte >= 0x80 is an identifier character to PostgreSQL, and only ASCII space, \t, \n, \r, \f and \v are
 * whitespace; rather than follow it there, the guard accepts NO non-ASCII character outside a quoted string or name
 * for PostgreSQL (re-review R1: `AS <NBSP>$$` was one identifier to PostgreSQL and a dollar quote to the guard).
 * SQLite's identifiers take non-ASCII (SQLite runs the guarded text itself, so the two cannot disagree on a split).
 */
const DOLLAR_TAG = /^\$(?:[A-Za-z_][A-Za-z0-9_]*)?\$/;
const PG_SPACE = /[ \t\n\r\f\v]/;
// eslint-disable-next-line no-control-regex -- NUL is in the range on purpose: only ASCII (0x00-0x7f) is allowed
const NON_ASCII = /[^\u0000-\u007f]/;
const IDENT_START: Readonly<Record<DatabaseEngine, RegExp>> = {
  postgres: /[A-Za-z_]/,
  sqlite: /[A-Za-z_\u0080-\uffff]/,
};
const IDENTIFIER: Readonly<Record<DatabaseEngine, RegExp>> = {
  postgres: /^[A-Za-z_][A-Za-z0-9_$]*/,
  sqlite: /^[A-Za-z_\u0080-\uffff][A-Za-z0-9_$\u0080-\uffff]*/,
};
/** The token a non-ASCII character outside quotes becomes (PostgreSQL refuses it). */
const NON_ASCII_MARK = 'non-ascii';

interface Token {
  /** A quoted name (`"update"`, `[delete]`) is a `name`, never a keyword. */
  readonly kind: 'word' | 'punct' | 'literal' | 'name';
  readonly text: string;
  /** Where it ends in the query. */
  readonly end: number;
}

/** The statement's words and punctuation outside literals and comments; null when a literal or comment is unclosed. */
function tokens(sql: string, engine: DatabaseEngine): readonly Token[] | null {
  const out: Token[] = [];
  let at = 0;
  const closeAt = (end: string, from: number): number => {
    const found = sql.indexOf(end, from);
    return found < 0 ? -1 : found + end.length;
  };
  while (at < sql.length) {
    const c = sql[at] ?? '';
    const next = sql[at + 1] ?? '';
    if (engine === 'postgres' ? PG_SPACE.test(c) : /\s/.test(c)) {
      at += 1;
    } else if (c === '-' && next === '-') {
      // PostgreSQL ends a line comment at \n or \r; SQLite at \n.
      const found = (engine === 'postgres' ? /[\n\r]/ : /\n/).exec(sql.slice(at));
      const end = found === null ? sql.length : at + found.index + 1;
      if (engine === 'postgres' && NON_ASCII.test(sql.slice(at, end)))
        out.push({ kind: 'punct', text: NON_ASCII_MARK, end });
      at = end;
    } else if (c === '/' && next === '*') {
      // PostgreSQL nests block comments; SQLite does not. Counting depth covers both (SQLite's `/* /* */` closes).
      let depth = 0;
      let i = at;
      for (; i < sql.length; i += 1) {
        if (sql.startsWith('/*', i) && (engine === 'postgres' || depth === 0)) {
          depth += 1;
          i += 1;
        } else if (sql.startsWith('*/', i)) {
          depth -= 1;
          i += 1;
          if (depth === 0) break;
        }
      }
      if (depth !== 0) return null;
      if (engine === 'postgres' && NON_ASCII.test(sql.slice(at, i + 1)))
        out.push({ kind: 'punct', text: NON_ASCII_MARK, end: i + 1 });
      at = i + 1;
    } else if (c === "'" || c === '"' || c === '`' || c === '[') {
      if (c === '[' && engine === 'postgres') {
        out.push({ kind: 'punct', text: c, end: at + 1 });
        at += 1;
        continue;
      }
      const end = c === '[' ? ']' : c;
      let i = at + 1;
      for (;;) {
        const found = sql.indexOf(end, i);
        if (found < 0) return null;
        if (end !== ']' && sql[found + 1] === end) {
          i = found + 2;
          continue;
        }
        i = found + 1;
        break;
      }
      // A quoted name keeps its text (lower case): `"pg_sleep"(1)` is still that function.
      out.push(
        c === "'"
          ? { kind: 'literal', text: '', end: i }
          : { kind: 'name', text: sql.slice(at + 1, i - 1).toLowerCase(), end: i },
      );
      at = i;
    } else if (c === '$' && engine === 'postgres' && DOLLAR_TAG.test(sql.slice(at))) {
      const tag = DOLLAR_TAG.exec(sql.slice(at))?.[0] ?? '$$';
      const end = closeAt(tag, at + tag.length);
      if (end < 0) return null;
      out.push({ kind: 'literal', text: '', end });
      at = end;
    } else if (IDENT_START[engine].test(c)) {
      const word = IDENTIFIER[engine].exec(sql.slice(at))?.[0] ?? c;
      out.push({ kind: 'word', text: word.toLowerCase(), end: at + word.length });
      at += word.length;
    } else {
      out.push({ kind: 'punct', text: engine === 'postgres' && NON_ASCII.test(c) ? NON_ASCII_MARK : c, end: at + 1 });
      at += 1;
    }
  }
  return out;
}

/** `sql` when it is one read statement for `engine` (its trailing `;` removed), or why it is refused. */
export function guardRead(sql: string, engine: DatabaseEngine): GuardResult {
  if (sql.length > MAX_QUERY_CHARS) return refuse(`A query holds at most ${String(MAX_QUERY_CHARS)} characters.`);
  if (sql.includes('\0')) return refuse('A query holds no NUL character.');
  if (engine === 'postgres' && sql.includes('\\'))
    return refuse('A PostgreSQL query here holds no backslash (psql would read it as a command).');
  // psql splits statements at a `;` its own scanner sees, and a scanner that disagreed with this one on where a literal
  // starts let a COMMIT and a write through (review finding 1): no `;` at all but a trailing one, quoted or not.
  if (engine === 'postgres' && sql.replace(/;\s*$/, '').includes(';'))
    return refuse('One statement at a time: a `;` may only end the query (here also inside quotes).');
  if (engine === 'postgres' && /u&\s*['"]/i.test(sql))
    return refuse('Unicode-escape names and strings (U&"…") are not run here.');
  const found = tokens(sql, engine);
  if (found === null) return refuse('A string, quoted name or comment is not closed.');
  if (found.some((token) => token.kind === 'punct' && token.text === NON_ASCII_MARK))
    return refuse(
      'Outside quotes, a PostgreSQL query here holds ASCII characters only (quote a name that has others).',
    );
  let list = [...found];
  while (list.at(-1)?.text === ';' && list.at(-1)?.kind === 'punct') list = list.slice(0, -1);
  if (list.length === 0) return refuse('The query is empty.');
  if (list.some((token) => token.kind === 'punct' && token.text === ';'))
    return refuse('One statement at a time: a `;` may only end the query.');
  const first = list[0];
  if (first?.kind !== 'word' || !STARTS[engine].has(first.text))
    return refuse(
      'Only reads run here: SELECT, WITH, EXPLAIN, VALUES' +
        (engine === 'postgres' ? ', TABLE or SHOW.' : ' or a read PRAGMA.'),
    );
  if (first.text === 'pragma') {
    if (list.some((token) => token.kind === 'punct' && token.text === '='))
      return refuse('A PRAGMA that sets a value is a write.');
    // `PRAGMA name` or `PRAGMA schema.name`, then `(table)` only for the pragmas that read one.
    const at = list[2]?.text === '.' ? 3 : 1;
    const name = list[at]?.text ?? '';
    if (!PRAGMAS_BARE.has(name)) return refuse('Only a PRAGMA that reads runs here (table_info, index_list, …).');
    if (list.length > at + 1 && !PRAGMAS_WITH_ARGUMENT.has(name)) return refuse('A PRAGMA with a value is a write.');
  }
  for (const [index, token] of list.entries()) {
    if (token.kind !== 'word' && token.kind !== 'name') continue;
    if (token.kind === 'word' && WRITE_WORDS.has(token.text))
      return refuse(`"${token.text.toUpperCase()}" writes or changes the session: reads only.`);
    const after = list[index + 1];
    if (denied(token.text) && after?.kind === 'punct' && after.text === '(')
      return refuse(`${token.text}() is not run here.`);
  }
  // The trailing `;` and anything after the statement's last token (a comment) is dropped.
  return { ok: true, statement: sql.slice(0, list.at(-1)?.end ?? 0) };
}
