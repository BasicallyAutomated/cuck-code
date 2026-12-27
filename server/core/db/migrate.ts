/**
 * The migration runner: versioned, up-only SQL files, per module, on the app folder's SQLite database.
 *
 *  - Each module keeps its migrations in its own folder (`server/features/<id>/migrations/NNNN_name.sql`; the core's
 *    in core/db/migrations). They run core first, then in MODULES order, each module's files by name.
 *  - Each file runs once, in its own transaction, and is recorded in `schema_migrations` (module, name, checksum).
 *  - Up-only: there is no "down". Fix a mistake with a new migration. Editing an applied file is refused (its
 *    checksum no longer matches) so every database ends up with the same schema.
 *  - A recorded migration whose file is gone (a removed module) is reported, not an error: its tables stay until a
 *    migration of yours drops them (docs/backend/README.md › Removing a module).
 *  - Concurrent starts are safe: each file runs in a `begin immediate` transaction (one writer) and checks again
 *    inside it whether another process recorded it.
 *  - A database migrated before L.13 recorded the checksums the files had while they still carried their the old hosted database
 *    parts: those are rewritten to today's, and the old hosted database-only files it recorded but never ran are forgotten
 *    (./stripped-checksums.ts).
 *  - A file whose comments alone changed since a release is not an edited one: its recorded checksum is in the list
 *    that release left (./published-checksums.ts), with the checksum of the statements it ran.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { SqliteConnection } from './sqlite.ts';
import { PUBLISHED } from './published-checksums.ts';
import { fileChecksum, statementsChecksum } from './statements.ts';
import { RETIRED, REWRITTEN } from './stripped-checksums.ts';
import { missingTables } from './table-deps.ts';

export interface MigrationSource {
  /** The module id (`core`, `auth`, …): the first half of the migration's identity. */
  readonly module: string;
  /** The folder holding `NNNN_name.sql` files. */
  readonly dir: URL;
}

export interface Migration {
  readonly module: string;
  readonly name: string;
  readonly sql: string;
  readonly checksum: string;
}

export interface MigrationReport {
  readonly applied: readonly string[];
  /** Recorded in the database, no longer on disk (a removed module). */
  readonly orphaned: readonly string[];
}

export class MigrationError extends Error {}

const FILE = /^(\d{4})_[a-z0-9_]+\.sql$/;

/** Every migration of `sources`, in run order. Throws on a misnamed file or a duplicate number. */
export function loadMigrations(sources: readonly MigrationSource[]): Migration[] {
  const migrations: Migration[] = [];
  for (const source of sources) {
    let files: string[];
    try {
      files = readdirSync(fileURLToPath(source.dir)).filter((file) => file.endsWith('.sql'));
    } catch {
      continue; // A module without migrations.
    }
    const numbers = new Set<string>();
    for (const file of files.sort()) {
      const match = FILE.exec(file);
      if (match === null) {
        throw new MigrationError(`${source.module}/${file}: name migrations NNNN_lower_snake.sql`);
      }
      const number = match[1] ?? '';
      if (numbers.has(number)) throw new MigrationError(`${source.module}: two migrations numbered ${number}`);
      numbers.add(number);
      const text = readFileSync(new URL(file, source.dir), 'utf8');
      migrations.push({
        module: source.module,
        name: file.slice(0, -'.sql'.length),
        sql: text,
        checksum: fileChecksum(text),
      });
    }
  }
  return migrations;
}

const key = (migration: { readonly module: string; readonly name: string }) => `${migration.module}/${migration.name}`;

/** The row's file ran the statements this one runs: its own checksum, or an earlier release's with other comments. */
function sameStatements(checksum: string, migration: Migration, published: Readonly<Record<string, string>>): boolean {
  if (checksum === migration.checksum) return true;
  const ran = published[checksum];
  return ran !== undefined && ran === statementsChecksum(migration.sql);
}

function compare(
  migrations: readonly Migration[],
  done: ReadonlyMap<string, string>,
  published: Readonly<Record<string, string>>,
): void {
  for (const migration of migrations) {
    const checksum = done.get(key(migration));
    if (checksum !== undefined && !sameStatements(checksum, migration, published)) {
      throw new MigrationError(
        `${key(migration)} changed after it was applied. Migrations are up-only: restore the file and add a new one.`,
      );
    }
  }
}

const BOOTSTRAP = `
  create table if not exists schema_migrations (
    module text not null,
    name text not null,
    checksum text not null,
    applied_at timestamptz not null default (now()),
    primary key (module, name)
  )`;

function recorded(connection: SqliteConnection): Map<string, string> {
  const raw = connection.raw;
  const exists = raw
    .prepare("select count(*) as present from sqlite_master where type = 'table' and name = 'schema_migrations'")
    .get() as { present: number } | undefined;
  if (exists?.present !== 1) return new Map();
  const rows = raw.prepare('select module, name, checksum from schema_migrations').all() as {
    module: string;
    name: string;
    checksum: string;
  }[];
  return new Map(rows.map((row) => [key(row), row.checksum]));
}

/** Applies every pending migration (in order, each in its own transaction). */
export function migrate(
  connection: SqliteConnection,
  sources: readonly MigrationSource[],
  log: (message: string) => void = () => undefined,
  published: Readonly<Record<string, string>> = PUBLISHED,
): MigrationReport {
  const migrations = loadMigrations(sources);
  // A module composed without one whose tables it names fails here, by name, not inside a migration (./table-deps.ts).
  const missing = missingTables(migrations);
  if (missing.length > 0) {
    throw new MigrationError(
      `the composed modules are missing tables their migrations name: ${missing
        .map((entry) => `${entry.migration} needs ${entry.table}`)
        .join('; ')} (compose the module that makes each one first, or leave its dependents out: withoutModules)`,
    );
  }
  const raw = connection.raw;
  raw.exec(BOOTSTRAP);
  forgetStrippedChecksums(connection);
  compare(migrations, recorded(connection), published);
  const applied: string[] = [];
  for (const migration of migrations) {
    raw.exec('begin immediate');
    try {
      // Another process may have applied it since the first read: decide inside the write lock.
      if (recorded(connection).has(key(migration))) {
        raw.exec('commit');
        continue;
      }
      raw.exec(migration.sql);
      raw
        .prepare('insert into schema_migrations (module, name, checksum) values (?, ?, ?)')
        .run(migration.module, migration.name, migration.checksum);
      raw.exec('commit');
    } catch (error) {
      if (raw.isTransaction) raw.exec('rollback');
      throw new MigrationError(`${key(migration)} failed: ${error instanceof Error ? error.message : String(error)}`, {
        cause: error,
      });
    }
    applied.push(key(migration));
    log(`migrated ${key(migration)}`);
  }
  const known = new Set(migrations.map(key));
  return { applied, orphaned: [...recorded(connection).keys()].filter((name) => !known.has(name)) };
}

/** The migrations not applied yet (readiness: a server whose schema is behind is not ready). */
export function pendingMigrations(connection: SqliteConnection, sources: readonly MigrationSource[]): string[] {
  const done = recorded(connection);
  return loadMigrations(sources)
    .filter((migration) => !done.has(key(migration)))
    .map(key);
}

/**
 * A database migrated before L.13: its rows still name the checksums the files had with their the old hosted database parts in. The
 * SQL it ran is the same, so the row takes today's checksum; the old hosted database-only file it recorded (and never ran) is
 * forgotten. One write transaction; a no-op on any database migrated since.
 */
function forgetStrippedChecksums(connection: SqliteConnection): void {
  const raw = connection.raw;
  const rows = raw.prepare('select module, name, checksum from schema_migrations').all() as {
    module: string;
    name: string;
    checksum: string;
  }[];
  const stale = rows.filter((row) => REWRITTEN[row.checksum] !== undefined || RETIRED.has(row.checksum));
  if (stale.length === 0) return;
  raw.exec('begin immediate');
  try {
    for (const row of stale) {
      const next = REWRITTEN[row.checksum];
      if (next === undefined) {
        raw.prepare('delete from schema_migrations where module = ? and name = ?').run(row.module, row.name);
      } else {
        raw
          .prepare('update schema_migrations set checksum = ? where module = ? and name = ? and checksum = ?')
          .run(next, row.module, row.name, row.checksum);
      }
    }
    raw.exec('commit');
  } catch (error) {
    if (raw.isTransaction) raw.exec('rollback');
    throw error;
  }
}
