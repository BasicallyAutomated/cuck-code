/**
 * The tables a migration makes and names (./table-deps.ts), the boot check that refuses a composition missing one,
 * and the module list "without X" that also leaves out what needs X. Negative controls: a name inside a comment or a
 * string is not a use; a table the same migration makes, or an earlier one, is not missing.
 */
import { describe, expect, it } from 'vitest';
import type { Migration } from './migrate.ts';
import { missingTables, moduleNeeds, tableUse, withoutModules } from './table-deps.ts';

const migration = (module: string, name: string, sql: string): Migration => ({ module, name, sql, checksum: '' });

describe('what a migration makes and names', () => {
  it('reads create, virtual, rename-to, references and a trigger’s table; never a comment or a string', () => {
    const use = tableUse(`
      -- references ghost_table (id) in a comment is not a use
      create table if not exists "things" (id uuid primary key, owner uuid references owners (id));
      create virtual table things_fts using fts5 (body);
      create table things_next (id uuid, s text default 'references nowhere (id)');
      alter table things_next rename to things_v2;
      create trigger things_guard before delete on audit_events begin select 1; end;
    `);
    expect([...use.creates].sort()).toEqual(['things', 'things_fts', 'things_next', 'things_v2']);
    expect([...use.names].sort()).toEqual(['audit_events', 'owners']);
  });
});

describe('the boot check', () => {
  const core = migration('core', '0001_core', 'create table users (id uuid primary key);');
  const sessions = migration(
    'sessions',
    '0001',
    'create table agent_sessions (id uuid primary key, u uuid references users (id));',
  );
  const engines = migration('engines', '0004', 'create table runs (s uuid references agent_sessions (id));');

  it('names the table a composition lacks, and passes when its maker runs first', () => {
    expect(missingTables([core, engines])).toEqual([
      { migration: 'engines/0004', module: 'engines', table: 'agent_sessions' },
    ]);
    expect(missingTables([core, sessions, engines])).toEqual([]);
    // A table made LATER does not count: the reference runs before it exists.
    expect(missingTables([core, engines, sessions]).map((entry) => entry.table)).toEqual(['agent_sessions']);
    // A table the same migration makes is fine.
    expect(
      missingTables([
        core,
        migration('a', '0001', 'create table x (id int); create table y (x int references x (id));'),
      ]),
    ).toEqual([]);
  });

  it('leaves out every module that needs a left-out one, transitively, and only those', () => {
    const forks = migration('forks', '0001', 'create table lineage (r uuid references runs (s));');
    const notes = migration('notes', '0001', 'create table notes (u uuid references users (id));');
    const all = [core, sessions, engines, forks, notes];
    const needs = moduleNeeds(all);
    expect([...(needs.get('engines') ?? [])]).toEqual(['sessions']);
    expect([...(needs.get('notes') ?? [])]).toEqual([]); // core is always there
    const modules = ['sessions', 'engines', 'forks', 'notes'].map((id) => ({ id }));
    const left = withoutModules(modules, new Set(['sessions']), needs);
    expect(left.modules.map((module) => module.id)).toEqual(['notes']);
    expect(left.alsoDropped).toEqual(['engines', 'forks']);
    expect(withoutModules(modules, new Set(['notes']), needs).alsoDropped).toEqual([]);
  });
});
