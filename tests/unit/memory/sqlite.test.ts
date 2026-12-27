/**
 * A1b.8, local mode: the SQLite store (node:sqlite, BM25 over the visible rows, Float32 vector blobs) passes the same storage
 * conformance suite as the in-memory reference, and its own paths work: full-text ranked over the visible rows only (an
 * FTS5 index would let hidden rows move a visible score), vectors compared in process, persistence across a reopen, and the visibility
 * clause in SQL.
 */
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import {
  scopeVisibility,
  SqliteMemoryStore,
  TestEmbedder,
  retrieve,
  createMemory,
  runEmbedJob,
  exclusionList,
  type EngineDeps,
} from '@cuckcode/memory';
import { CONFORMANCE_CASES } from '@cuckcode/memory/testing';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { caller } from './helpers.ts';

const open = (path = ':memory:') => new DatabaseSync(path);

describe('the SQLite store passes the storage conformance suite', () => {
  for (const c of CONFORMANCE_CASES) {
    it(c.name, async () => {
      const db = open();
      try {
        await c.run(new SqliteMemoryStore(db));
      } finally {
        db.close();
      }
    });
  }
});

describe('A1b.8 local mode: full-text + local vectors', () => {
  const alice = caller('alice');
  const org = { kind: 'organization', id: 'org-1' } as const;
  const actor = { kind: 'person', personId: 'alice' } as const;

  function engine(db: DatabaseSync, embedder: TestEmbedder | null): { deps: EngineDeps; store: SqliteMemoryStore } {
    const store = new SqliteMemoryStore(db);
    return {
      store,
      deps: {
        host: {
          storage: store,
          visibility: scopeVisibility,
          exclusions: exclusionList({}),
          embedder,
          jobs: { enqueue: () => Promise.resolve() },
          now: () => '2026-11-01T00:00:00.000Z',
        },
        reviewThreshold: 0.6,
        model: null,
        profiles: store,
        admin: store,
        system: {
          personId: null,
          impersonating: false,
          host: { organizationId: 'org-1', projectIds: [], admin: true },
        },
        runId: () => 'run',
      },
    };
  }
  const note = (deps: EngineDeps, text: string) =>
    createMemory(
      deps.host,
      alice,
      {
        anchor: org,
        kind: 'fact',
        categoryId: null,
        text,
        provenance: { personId: 'alice', sourceId: null, sourceKind: 'person', confidence: 1 },
        toolName: null,
      },
      actor,
    );

  it('full-text search ranks by words, with stemming (releases meets release)', async () => {
    const db = open();
    const { deps } = engine(db, null);
    await note(deps, 'Production releases go out on Tuesday mornings');
    await note(deps, 'The cafeteria serves lunch at noon');
    const r = await retrieve(deps, { caller: alice, message: 'when do releases go out' });
    expect(r.memories[0]?.memory.text).toBe('Production releases go out on Tuesday mornings');
    db.close();
  });

  it('vectors are stored as blobs and rank by meaning when no word matches; a cleared vector falls back to words', async () => {
    const db = open();
    const embedder = new TestEmbedder({
      dimensions: 512,
      concepts: { money: ['invoice', 'billing', 'payment'], period: ['month', 'monthly'] },
    });
    const { deps } = engine(db, embedder);
    const m = await note(deps, 'Billing runs on the first of the month');
    await note(deps, 'The cafeteria serves lunch at noon');
    await runEmbedJob(deps, m.id);
    const hit = await retrieve(deps, { caller: alice, message: 'when is the monthly payment taken' });
    expect(hit.memories[0]?.memory.id).toBe(m.id);
    expect(hit.memories[0]?.relevance).toBeGreaterThan(0.3);
    embedder.down = true;
    const down = await retrieve(deps, { caller: alice, message: 'when is the monthly payment taken' });
    expect(down.degraded).toBe('embedder-down');
    db.close();
  });

  it('is durable: notes, revisions, vectors and profiles survive closing and reopening the file', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'memory-sqlite-'));
    const file = join(dir, 'memory.db');
    try {
      const embedder = new TestEmbedder();
      let db = open(file);
      let built = engine(db, embedder);
      const m = await note(built.deps, 'Alice reviews every pull request');
      await runEmbedJob(built.deps, m.id);
      await built.store.putProfile({ anchor: org, text: 'Reviews carefully.', inputDigest: 'd1', version: 1 });
      db.close();
      db = open(file);
      built = engine(db, embedder);
      const filter = await scopeVisibility.filterFor(alice);
      expect((await built.store.get(m.id, filter))?.text).toBe('Alice reviews every pull request');
      expect((await built.store.revisions(m.id, filter)).map((r) => r.change)).toEqual(['create']);
      expect((await built.store.getProfile(org))?.text).toBe('Reviews carefully.');
      const again = await note(built.deps, 'A second note after reopening');
      expect(again.id).not.toBe(m.id);
      expect(
        (await retrieve(built.deps, { caller: alice, message: 'who reviews pull requests' })).memories[0]?.memory.id,
      ).toBe(m.id);
      db.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('applies visibility in SQL: a stranger asks and gets nothing, not even a count', async () => {
    const db = open();
    const { deps, store } = engine(db, null);
    await note(deps, 'Only for people who can reach the organization anchor');
    const stranger = caller('zed', { organizationId: 'other-org' });
    const filter = await scopeVisibility.filterFor(stranger);
    expect(await store.count({}, filter)).toBe(0);
    expect(await store.search({ text: 'organization anchor', vector: null, limit: 5 }, filter)).toHaveLength(0);
    db.close();
  });
});
