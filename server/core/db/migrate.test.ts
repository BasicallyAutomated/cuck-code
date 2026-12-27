import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CORE_MIGRATIONS } from '../app.ts';
import { loadMigrations, migrate, MigrationError, pendingMigrations, type MigrationSource } from './migrate.ts';
import { fileChecksum, statementsChecksum, statementsOf } from './statements.ts';
import { openSqlite, type SqliteHandle } from './sqlite.ts';
import { RETIRED, REWRITTEN } from './stripped-checksums.ts';

/** core/0001_core's checksum before L.13 (with its the old hosted database parts) and the old hosted database-only core/0002 it recorded. */
const CORE_0001_BEFORE = '9b9bd1a5bbbfdcc04e8c407f53f709f5530d8270599c900e3ba455866211dde0';
const CORE_0002_BEFORE = 'b41ca2aeef848efd9a484f9da77b3ead04e6feeb9b2c23085ee6ecb1047232ab';

describe('migrations', () => {
  let sqlite: SqliteHandle;
  let dir: string;
  let source: MigrationSource;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'server-migrations-'));
    sqlite = openSqlite(join(dir, 'local.db'));
    source = { module: 'things', dir: pathToFileURL(`${dir}/m/`) };
  });
  afterEach(async () => {
    await sqlite.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const write = (name: string, sql: string): void => {
    const folder = join(dir, 'm');
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, name), sql);
  };
  const columns = (table: string): string[] =>
    (sqlite.connection.raw.prepare(`pragma table_info(${table})`).all() as { name: string }[]).map((row) => row.name);
  const recorded = (): Record<string, string> =>
    Object.fromEntries(
      (
        sqlite.connection.raw.prepare('select module, name, checksum from schema_migrations').all() as {
          module: string;
          name: string;
          checksum: string;
        }[]
      ).map((row) => [`${row.module}/${row.name}`, row.checksum]),
    );

  it('applies each migration once, in order, and running again changes nothing', () => {
    write('0001_things.sql', 'create table things (id int primary key);');
    write('0002_more.sql', 'alter table things add column name text;');
    const first = migrate(sqlite.connection, [CORE_MIGRATIONS, source]);
    expect(first.applied).toEqual(['core/0001_core', 'things/0001_things', 'things/0002_more']);
    const second = migrate(sqlite.connection, [CORE_MIGRATIONS, source]);
    expect(second.applied).toEqual([]);
    expect(pendingMigrations(sqlite.connection, [CORE_MIGRATIONS, source])).toEqual([]);
    expect(columns('things')).toEqual(['id', 'name']);
  });

  it('refuses to run when an applied migration was edited (up-only)', () => {
    write('0001_things.sql', 'create table things (id int primary key);');
    migrate(sqlite.connection, [CORE_MIGRATIONS, source]);
    write('0001_things.sql', 'create table things (id bigint primary key);');
    expect(() => migrate(sqlite.connection, [CORE_MIGRATIONS, source])).toThrow(/changed after it was applied/);
  });

  it('goes on from a release whose migration had other comments, and never from other statements', () => {
    const before = "-- As it was.\ncreate table things (id int primary key, note text default '-- kept');\n";
    const after = "/* Said\n another way. */ create table things (id int primary key,\n  note text default '-- kept');";
    const published = { [fileChecksum(before)]: statementsChecksum(before) };
    const run = (list?: Readonly<Record<string, string>>) =>
      migrate(sqlite.connection, [CORE_MIGRATIONS, source], () => undefined, list);
    write('0001_things.sql', before);
    run(published);
    write('0001_things.sql', after);
    // Negative control: without the list, a changed comment stops the app from starting.
    expect(() => run({})).toThrow(/changed after it was applied/);
    expect(run(published).applied).toEqual([]);
    // The row stays as it was, so the release before starts on this database again.
    expect(recorded()['things/0001_things']).toBe(fileChecksum(before));
    write('0001_things.sql', after.replace("'-- kept'", "'-- other'"));
    expect(() => run(published)).toThrow(/changed after it was applied/);
  });

  it('reads the statements of a migration without its comments, quoted text whole', () => {
    expect(statementsOf("-- a 'b\nselect  '--  c',\n \"/* d */\" /* e */ from t; -- f")).toBe(
      'select \'--  c\', "/* d */" from t;',
    );
  });

  it('rolls a failing migration back entirely and records nothing for it', () => {
    write('0001_broken.sql', 'create table half (id int); select * from no_such_table;');
    expect(() => migrate(sqlite.connection, [CORE_MIGRATIONS, source])).toThrow(MigrationError);
    expect(columns('half')).toEqual([]);
    expect(pendingMigrations(sqlite.connection, [CORE_MIGRATIONS, source])).toEqual(['things/0001_broken']);
  });

  it('reports migrations of modules that are no longer installed', () => {
    write('0001_things.sql', 'create table things (id int);');
    migrate(sqlite.connection, [CORE_MIGRATIONS, source]);
    const report = migrate(sqlite.connection, [CORE_MIGRATIONS]);
    expect(report.orphaned).toEqual(['things/0001_things']);
  });

  it('only accepts NNNN_lower_snake.sql names', () => {
    write('1_Bad Name.sql', 'select 1;');
    expect(() => loadMigrations([source])).toThrow();
  });

  it('takes a database migrated before L.13: old checksums rewritten, the Postgres-only files forgotten', () => {
    expect(REWRITTEN[CORE_0001_BEFORE]).toBe(loadMigrations([CORE_MIGRATIONS])[0]?.checksum);
    expect(RETIRED.has(CORE_0002_BEFORE)).toBe(true);
    migrate(sqlite.connection, [CORE_MIGRATIONS]);
    // What a pre-L.13 app folder recorded: the whole files' checksums, the old hosted database-only core/0002 included.
    const raw = sqlite.connection.raw;
    raw
      .prepare("update schema_migrations set checksum = ? where module = 'core' and name = '0001_core'")
      .run(CORE_0001_BEFORE);
    raw
      .prepare("insert into schema_migrations (module, name, checksum) values ('core', '0002_jobs_tenant_enqueue', ?)")
      .run(CORE_0002_BEFORE);
    const report = migrate(sqlite.connection, [CORE_MIGRATIONS]);
    expect(report).toEqual({ applied: [], orphaned: [] });
    expect(recorded()).toEqual({ 'core/0001_core': loadMigrations([CORE_MIGRATIONS])[0]?.checksum });
  });

  it('negative control: a checksum L.13 never knew is still an edited migration', () => {
    migrate(sqlite.connection, [CORE_MIGRATIONS]);
    sqlite.connection.raw
      .prepare("update schema_migrations set checksum = ? where module = 'core' and name = '0001_core'")
      .run('0'.repeat(64));
    expect(() => migrate(sqlite.connection, [CORE_MIGRATIONS])).toThrow(/changed after it was applied/);
  });
});
