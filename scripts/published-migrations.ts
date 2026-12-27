/**
 * Migrations whose comments change between releases. A database records each migration by its whole file's checksum
 * (server/core/db/migrate.ts), and what the public snapshot takes out of comments (./owner-words.ts, a new name in the
 * owner's terms) changes that file. So a release lists what the releases before it recorded, each with the checksum of
 * the statements it ran (server/core/db/published-checksums.ts): the app then takes a changed comment, and still
 * refuses a changed statement. `public-source.ts` refuses a release that forgot one.
 *
 * Usage: node scripts/published-migrations.ts --tree <snapshot folder> <repository>@<commit> [<repository>@<commit> …]
 *   adds to the list every migration of those commits whose file reads otherwise in <snapshot folder>
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { PUBLISHED } from '../server/core/db/published-checksums.ts';
import { fileChecksum, statementsChecksum } from '../server/core/db/statements.ts';
import { REPO_ROOT } from './lib/paths.ts';

const LIST = 'server/core/db/published-checksums.ts';
const MIGRATION = /\/\d{4}_[a-z0-9_]+\.sql$/;

export interface ChangedMigration {
  readonly file: string;
  /** What a database that ran it recorded. */
  readonly recorded: string;
  readonly statements: string;
}

/** The migrations of `commit` whose file is another one in `tree` (gone from it: a removed module, nothing to list). */
export function changedMigrations(repo: string, commit: string, tree: string): ChangedMigration[] {
  const git = (...args: string[]): string =>
    execFileSync('git', ['-c', 'safe.directory=*', '-C', repo, ...args], {
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    });
  return git('ls-tree', '-r', '-z', '--name-only', commit)
    .split('\0')
    .filter((file) => MIGRATION.test(file) && existsSync(path.join(tree, file)))
    .flatMap((file) => {
      const sql = git('show', `${commit}:${file}`);
      return sql === readFileSync(path.join(tree, file), 'utf8')
        ? []
        : [{ file, recorded: fileChecksum(sql), statements: statementsChecksum(sql) }];
    });
}

/** The migrations of `commit` a database could not go on from with `tree`: another file, and not in `listed`. */
export function unlistedMigrations(repo: string, commit: string, tree: string, listed: string): string[] {
  return changedMigrations(repo, commit, tree)
    .filter(
      ({ file, recorded, statements }) =>
        !listed.includes(recorded) || statements !== statementsChecksum(readFileSync(path.join(tree, file), 'utf8')),
    )
    .map(({ file }) => file);
}

/** The list `tree` ships, as text ('' when it has none). */
export function listOf(tree: string): string {
  const file = path.join(tree, LIST);
  return existsSync(file) ? readFileSync(file, 'utf8') : '';
}

function main(): void {
  const { values, positionals } = parseArgs({ options: { tree: { type: 'string' } }, allowPositionals: true });
  const { tree } = values;
  if (tree === undefined || positionals.length === 0)
    throw new Error('usage: node scripts/published-migrations.ts --tree <snapshot folder> <repository>@<commit> …');
  const list = new Map(Object.entries(PUBLISHED));
  const before = list.size;
  for (const source of positionals) {
    const at = source.lastIndexOf('@');
    for (const { recorded, statements } of changedMigrations(source.slice(0, at), source.slice(at + 1), tree))
      list.set(recorded, statements);
  }
  const target = path.join(REPO_ROOT, LIST);
  const head = readFileSync(target, 'utf8').split('export const PUBLISHED')[0] ?? '';
  const rows = [...list]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([from, to]) => {
      const name = /^[a-f]/.test(from) ? from : `'${from}'`; // As prettier writes it.
      return `  ${name}:\n    '${to}',\n`;
    });
  writeFileSync(target, `${head}export const PUBLISHED: Readonly<Record<string, string>> = {\n${rows.join('')}};\n`);
  console.log(`published migrations: ${String(list.size - before)} added, ${String(list.size)} listed in ${LIST}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main();
