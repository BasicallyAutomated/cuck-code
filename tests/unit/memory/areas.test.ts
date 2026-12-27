/**
 * Memory areas (cc/areas): a project note may name a root-relative folder of its project. The engine normalises and
 * validates it, a correction keeps it, an edit can re-scope it, and both the in-memory and the SQLite store keep it
 * (the SQLite store also adds the column to a file made before areas existed).
 */
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import {
  correctMemory,
  createMemory,
  editMemory,
  normalizeMemoryArea,
  scopeVisibility,
  SqliteMemoryStore,
  validateDraft,
  type MemoryDraft,
} from '@cuckcode/memory';
import { caller, engine } from './helpers.ts';

const alice = caller('alice', { projectIds: ['p1', 'p2'] });
const actor = { kind: 'person', personId: 'alice' } as const;

function draft(extra: Partial<MemoryDraft> = {}): MemoryDraft {
  return {
    anchor: { kind: 'project', id: 'p1' },
    kind: 'fact',
    categoryId: null,
    text: 'The tabletop plugin keeps its tables in plugin_tabletop.',
    provenance: { personId: 'alice', sourceId: null, sourceKind: 'person', confidence: 1 },
    toolName: null,
    ...extra,
  };
}

describe('memory areas', () => {
  it('normalises an area and refuses one that is absolute, climbs out, or sits on a non-project anchor', () => {
    expect(normalizeMemoryArea('./plugins//tabletop/')).toBe('plugins/tabletop');
    expect(normalizeMemoryArea('.')).toBeNull();
    expect(normalizeMemoryArea(undefined)).toBeNull();
    expect(validateDraft(draft({ area: 'plugins/tabletop/' })).area).toBe('plugins/tabletop');
    expect(validateDraft(draft()).area).toBeNull();
    expect(() => validateDraft(draft({ area: '../elsewhere' }))).toThrow(/climb/);
    expect(() => validateDraft(draft({ area: '/abs' }))).toThrow(/relative/);
    expect(() => validateDraft(draft({ area: 'a\\b' }))).toThrow(/relative/);
    expect(() => validateDraft(draft({ anchor: { kind: 'person', id: 'alice' }, area: 'plugins/x' }))).toThrow(
      /project/,
    );
  });

  it('is written, read back, kept through a correction and re-scoped by an edit', async () => {
    const { deps, store } = engine();
    const created = await createMemory(deps.host, alice, draft({ area: 'plugins/tabletop' }), actor);
    expect(created.area).toBe('plugins/tabletop');
    const filter = await scopeVisibility.filterFor(alice);
    expect((await store.get(created.id, filter))?.area).toBe('plugins/tabletop');

    const corrected = await correctMemory(
      deps.host,
      alice,
      created.id,
      'Tabletop tables live in plugin_tabletop.',
      actor,
    );
    expect(corrected.area).toBe('plugins/tabletop');

    const moved = await editMemory(deps.host, alice, corrected.id, { area: 'plugins/snake' }, actor);
    expect(moved.area).toBe('plugins/snake');
    const revisions = await store.revisions(moved.id, filter);
    expect(revisions.at(-1)?.after).toEqual({ area: 'plugins/snake' });

    const toProject = await editMemory(deps.host, alice, moved.id, { anchor: { kind: 'project', id: 'p2' } }, actor);
    expect(toProject.area).toBeNull();

    const whole = await createMemory(deps.host, alice, draft(), actor);
    expect(whole.area).toBeNull();
  });

  it('the SQLite store keeps it, and adds the column to a file made before areas', async () => {
    const db = new DatabaseSync(':memory:');
    try {
      db.exec(`create table memory_items (
        id text primary key, anchor_kind text not null, anchor_id text not null, kind text not null, category_id text,
        text text not null, status text not null, prov_person_id text, prov_source_id text, prov_source_kind text not null,
        prov_confidence real not null, valid_from text not null, superseded_at text, superseded_by text, tool_name text,
        u_retrieved integer not null default 0, u_cited integer not null default 0, u_ignored integer not null default 0,
        u_contradicted integer not null default 0, u_last text, embedding blob, embedding_model text,
        created_at text not null, updated_at text not null)`);
      const store = new SqliteMemoryStore(db);
      const filter = await scopeVisibility.filterFor(alice);
      const scoped = await store.create(validateDraft(draft({ area: 'apps/server' })), actor);
      const whole = await store.create(validateDraft(draft()), actor);
      expect((await store.get(scoped.id, filter))?.area).toBe('apps/server');
      expect((await store.get(whole.id, filter))?.area).toBeNull();
      const updated = await store.update(scoped.id, { area: null }, actor);
      expect(updated.area).toBeNull();
      expect(updated.pinned).toBe(false);
    } finally {
      db.close();
    }
  });
});
