/**
 * Which module's tables another module's migrations lean on (2026-11-26). A migration that names another module's
 * table (`references agent_sessions (id)`, a trigger `on code_projects`) needs that module composed and migrated
 * first. Nothing declared that, so an app composed without one failed deep inside a migration: SQLite re-checks the
 * whole schema when a table is renamed (`alter … rename`), and engines' 0004 stopped the local app with "no such
 * table: main.agent_sessions" when the sessions module was left out.
 *
 * The dependencies are read from the SQL itself, so there is no hand-kept list to drift: the tables each migration
 * makes (`create [virtual] table`, a rename's `alter … rename to`) and the ones it names (`references`, a trigger's
 * `on`). Views and trigger bodies that read another module's tables are not followed (none do today: the audit
 * trigger reads the core's `orgs`).
 *
 *  - `missingTables`: at the migration runner's start, every named table that no earlier migration (or the same one)
 *    makes; ./migrate.ts refuses to run with them, naming the module and the table.
 *  - `withoutModules`: a module list with some modules left out AND every module that needs their tables, for the
 *    proofs that compose the app without a module (a negative control: "without sessions there is no agent").
 */
import type { Migration } from './migrate.ts';

export interface TableUse {
  /** Tables the migration makes (lower case). */
  readonly creates: readonly string[];
  /** Tables it names that must already exist, or be made in the same file (lower case). */
  readonly names: readonly string[];
}

const IDENT = String.raw`["\`\[]?([A-Za-z_][A-Za-z0-9_]*)["\`\]]?`;
const CREATE = new RegExp(String.raw`\bcreate\s+(?:virtual\s+)?table\s+(?:if\s+not\s+exists\s+)?${IDENT}`, 'gi');
const RENAME = new RegExp(String.raw`\balter\s+table\s+${IDENT}\s+rename\s+to\s+${IDENT}`, 'gi');
const REFERENCES = new RegExp(String.raw`\breferences\s+${IDENT}`, 'gi');
const TRIGGER_ON = new RegExp(
  String.raw`\bcreate\s+trigger\s+(?:if\s+not\s+exists\s+)?${IDENT}[^;]*?\bon\s+${IDENT}`,
  'gi',
);

/** The SQL without its comments and string literals (a table name inside a comment is not a use). */
function code(sql: string): string {
  return sql
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/--[^\n]*/g, ' ')
    .replace(/'(?:[^']|'')*'/g, "''");
}

/** What one migration makes and names. */
export function tableUse(sql: string): TableUse {
  const text = code(sql);
  const creates = new Set<string>();
  const names = new Set<string>();
  for (const match of text.matchAll(CREATE)) creates.add((match[1] ?? '').toLowerCase());
  for (const match of text.matchAll(RENAME)) creates.add((match[2] ?? '').toLowerCase());
  for (const match of text.matchAll(REFERENCES)) names.add((match[1] ?? '').toLowerCase());
  for (const match of text.matchAll(TRIGGER_ON)) names.add((match[2] ?? '').toLowerCase());
  creates.delete('');
  names.delete('');
  return { creates: [...creates], names: [...names] };
}

export interface MissingTable {
  /** The migration that names it (`engines/0004_claude_links`). */
  readonly migration: string;
  readonly module: string;
  readonly table: string;
}

/** Every table a migration names that neither it nor an earlier migration (in run order) makes. */
export function missingTables(migrations: readonly Migration[]): MissingTable[] {
  const made = new Set<string>();
  const missing: MissingTable[] = [];
  for (const migration of migrations) {
    const use = tableUse(migration.sql);
    for (const table of use.creates) made.add(table);
    for (const table of use.names)
      if (!made.has(table))
        missing.push({ migration: `${migration.module}/${migration.name}`, module: migration.module, table });
  }
  return missing;
}

/** The modules each module's migrations need tables from (`core` left out: it is always there). */
export function moduleNeeds(migrations: readonly Migration[]): ReadonlyMap<string, ReadonlySet<string>> {
  const maker = new Map<string, string>();
  for (const migration of migrations)
    for (const table of tableUse(migration.sql).creates) if (!maker.has(table)) maker.set(table, migration.module);
  const needs = new Map<string, Set<string>>();
  for (const migration of migrations) {
    const own = needs.get(migration.module) ?? new Set<string>();
    needs.set(migration.module, own);
    for (const table of tableUse(migration.sql).names) {
      const by = maker.get(table);
      if (by !== undefined && by !== migration.module && by !== 'core') own.add(by);
    }
  }
  return needs;
}

/**
 * `all` without the modules in `drop` and without every module that needs their tables, transitively, in `all`'s
 * order. `left` names what went with them, so a proof can say what it ran without.
 */
export function withoutModules<T extends { readonly id: string }>(
  all: readonly T[],
  drop: ReadonlySet<string>,
  needs: ReadonlyMap<string, ReadonlySet<string>>,
): { readonly modules: readonly T[]; readonly alsoDropped: readonly string[] } {
  const gone = new Set(drop);
  let grew = true;
  while (grew) {
    grew = false;
    for (const module of all) {
      if (gone.has(module.id)) continue;
      const wants = needs.get(module.id);
      if (wants !== undefined && [...wants].some((id) => gone.has(id))) {
        gone.add(module.id);
        grew = true;
      }
    }
  }
  return {
    modules: all.filter((module) => !gone.has(module.id)),
    alsoDropped: all.filter((module) => gone.has(module.id) && !drop.has(module.id)).map((module) => module.id),
  };
}
