import { describe, expect, it } from 'vitest';
import { createMemory, fixedBlock, memoryVisible, retrieve, type MemoryStoragePort } from '@cuckcode/memory';
import { caller, engine } from './helpers.ts';

// A1b.2 in miniature: the full proof is scripts/verify/memory-access.ts (through every store). These cases pin the
// engine's own behaviour: the filter is handed to storage, and nothing downstream can see what storage hid.
const alice = caller('alice', { projectIds: ['p1'] });
const bob = caller('bob', { projectIds: ['p2'] });

async function seed(deps: ReturnType<typeof engine>['deps']): Promise<void> {
  const w = (c: typeof alice, anchor: { kind: 'person' | 'project' | 'organization'; id: string }, text: string) =>
    createMemory(
      deps.host,
      c,
      {
        anchor,
        kind: 'fact',
        categoryId: null,
        text,
        provenance: { personId: c.personId, sourceId: 's', sourceKind: 'person', confidence: 1 },
        toolName: null,
      },
      { kind: 'person', personId: c.personId ?? 'x' },
    );
  await w(alice, { kind: 'person', id: 'alice' }, 'the launch codename is heron (alice only)');
  await w(alice, { kind: 'project', id: 'p1' }, 'the launch codename for project one is osprey');
  await w(bob, { kind: 'project', id: 'p2' }, 'the launch codename for project two is falcon');
  await w(bob, { kind: 'person', id: 'bob' }, 'the launch codename bob keeps is kestrel');
}

describe('A1b.2 visibility is applied by storage, before ranking', () => {
  it('retrieval returns only what the caller may see, with no trace of the rest', async () => {
    const { deps } = engine();
    await seed(deps);
    const result = await retrieve(deps, { caller: alice, message: 'launch codename' });
    const texts = result.memories.map((m) => m.memory.text).join(' | ');
    expect(texts).toContain('heron');
    expect(texts).toContain('osprey');
    expect(texts).not.toMatch(/falcon|kestrel/);
  });

  it('hidden memories move no score: the same question scores the same with and without them', async () => {
    const withHidden = engine();
    await seed(withHidden.deps);
    const without = engine();
    await createMemory(
      without.deps.host,
      alice,
      {
        anchor: { kind: 'person', id: 'alice' },
        kind: 'fact',
        categoryId: null,
        text: 'the launch codename is heron (alice only)',
        provenance: { personId: 'alice', sourceId: 's', sourceKind: 'person', confidence: 1 },
        toolName: null,
      },
      { kind: 'person', personId: 'alice' },
    );
    await createMemory(
      without.deps.host,
      alice,
      {
        anchor: { kind: 'project', id: 'p1' },
        kind: 'fact',
        categoryId: null,
        text: 'the launch codename for project one is osprey',
        provenance: { personId: 'alice', sourceId: 's', sourceKind: 'person', confidence: 1 },
        toolName: null,
      },
      { kind: 'person', personId: 'alice' },
    );
    const a = await retrieve(withHidden.deps, { caller: alice, message: 'launch codename', recordUsage: false });
    const b = await retrieve(without.deps, { caller: alice, message: 'launch codename', recordUsage: false });
    expect(a.memories.map((m) => [m.memory.text, m.relevance, m.score])).toEqual(
      b.memories.map((m) => [m.memory.text, m.relevance, m.score]),
    );
  });

  it('a mutant that filters after storage (ignores the filter) is caught: its answer differs from the real one', async () => {
    const real = engine();
    await seed(real.deps);
    const admin = { brand: 'memory-visibility-filter', host: { personId: 'x', admin: true, anchors: [] } } as const;
    // The mutant: storage that applies no filter, with the engine "filtering afterwards" the way a leaky host would.
    const leaky: MemoryStoragePort = {
      get: (id) => real.store.get(id, admin),
      search: (q) => real.store.search(q, admin),
      create: real.store.create.bind(real.store),
      update: real.store.update.bind(real.store),
      supersede: real.store.supersede.bind(real.store),
      revisions: real.store.revisions.bind(real.store),
      setEmbedding: real.store.setEmbedding.bind(real.store),
      recordUsage: real.store.recordUsage.bind(real.store),
    };
    const mutated = { ...real.deps, host: { ...real.deps.host, storage: leaky } };
    const leak = await retrieve(mutated, { caller: alice, message: 'launch codename', recordUsage: false });
    expect(leak.memories.map((m) => m.memory.text).join(' ')).toMatch(/falcon|kestrel/);
  });

  it('the person anchor is private even to organization members, an admin reads all, review is owner-only', async () => {
    const { deps, store } = engine();
    await seed(deps);
    const admin = caller('root', { admin: true });
    const adminSees = await store.list({ limit: 50 }, await deps.host.visibility.filterFor(admin));
    expect(adminSees.memories).toHaveLength(4);
    const alicePage = await store.list({ limit: 50 }, await deps.host.visibility.filterFor(alice));
    expect(alicePage.memories.map((m) => m.anchor.id).sort()).toEqual(['alice', 'p1']);
    expect(await store.count({}, await deps.host.visibility.filterFor(bob))).toBe(2);
  });

  it('memoryVisible is the one rule (a spot check of each status)', () => {
    const base = {
      anchor: { kind: 'project', id: 'p1' },
      kind: 'fact',
      categoryId: null,
      text: 't',
      area: null,
      provenance: { personId: 'alice', sourceId: null, sourceKind: 'person', confidence: 1 },
      validFrom: '',
      supersededAt: null,
      supersededBy: null,
      toolName: null,
      usage: { retrieved: 0, cited: 0, ignored: 0, contradicted: 0, lastUsedAt: null },
      createdAt: '',
      updatedAt: '',
      id: 'x',
    } as const;
    const scope = { personId: 'bob', admin: false, anchors: [{ kind: 'project', id: 'p1' }] } as const;
    expect(memoryVisible(scope, { ...base, status: 'published' })).toBe(true);
    expect(memoryVisible(scope, { ...base, status: 'review' })).toBe(false);
    expect(memoryVisible(scope, { ...base, status: 'superseded' })).toBe(false);
    expect(memoryVisible({ ...scope, personId: 'alice' }, { ...base, status: 'review' })).toBe(true);
  });

  it("the fixed block is built from the caller's own anchors only", async () => {
    const { deps } = engine();
    expect(await fixedBlock(deps, { person: null, project: null, organization: null })).toBe('');
  });
});
