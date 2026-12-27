/**
 * The storage conformance suite: one list of cases every `MemoryStoragePort` + `MemoryAdminPort` implementation must
 * pass (the in-memory reference and SQLite). Framework-free: each
 * case throws on failure, so vitest, the verify scripts and a host's own runner can all drive it.
 *
 * It encodes the contract rules that are silent when broken: visibility inside the query (a hidden memory changes no
 * result, no count and no score), supersession pointers and revisions in one step, tool memories only for tools in
 * the caller's list, and vectors that rank by meaning when they exist and vanish gracefully when they do not.
 */
import type { MemoryAdminPort } from '../engine-ports.ts';
import type { MemoryCaller, MemoryStoragePort, VisibilityFilter } from '../ports.ts';
import { asVisibilityFilter, compileScope } from '../scope.ts';
import type { Anchor, MemoryDraft, RevisionActor } from '../types.ts';

/** `dimensions`: the vector length a store insists on (the old hosted database: 768); absent, the suite uses 4. */
export type ConformanceStore = MemoryStoragePort & MemoryAdminPort & { readonly dimensions?: number };

function unit(store: ConformanceStore, hot: number, spill = 0): number[] {
  const v = new Array<number>(store.dimensions ?? 4).fill(0);
  v[hot] = 1;
  if (spill > 0) v[hot === 0 ? 1 : 0] = spill;
  return v;
}

export interface ConformanceCase {
  readonly name: string;
  run(store: ConformanceStore): Promise<void>;
}

const ai: RevisionActor = { kind: 'ai', runId: 'run-1' };

function check(condition: boolean, message: string): asserts condition {
  if (!condition) throw new Error(`conformance: ${message}`);
}

export function callerOf(
  personId: string,
  host: { organizationId?: string; projectIds?: string[]; admin?: boolean } = {},
): MemoryCaller {
  return { personId, impersonating: false, host: { organizationId: 'org-1', projectIds: [], admin: false, ...host } };
}

export function filterOf(caller: MemoryCaller): VisibilityFilter {
  return asVisibilityFilter(compileScope(caller));
}

export function draft(
  anchor: Anchor,
  text: string,
  extra: Partial<MemoryDraft> & { personId?: string } = {},
): MemoryDraft {
  const { personId, ...rest } = extra;
  return {
    anchor,
    kind: 'fact',
    categoryId: null,
    text,
    provenance: { personId: personId ?? 'alice', sourceId: 'conv-1', sourceKind: 'person', confidence: 0.9 },
    toolName: null,
    ...rest,
  };
}

const person = (id: string): Anchor => ({ kind: 'person', id });
const project = (id: string): Anchor => ({ kind: 'project', id });
const org: Anchor = { kind: 'organization', id: 'org-1' };

function query(
  text: string,
  extra: Partial<Parameters<MemoryStoragePort['search']>[0]> = {},
): Parameters<MemoryStoragePort['search']>[0] {
  return { text, vector: null, limit: 20, ...extra };
}

export const CONFORMANCE_CASES: readonly ConformanceCase[] = [
  {
    name: 'create assigns an id, defaults to published, and writes a create revision',
    async run(store) {
      const alice = callerOf('alice');
      const m = await store.create(draft(person('alice'), 'Alice prefers tabs over spaces'), ai);
      check(
        m.id.length > 0 && m.status === 'published' && m.supersededAt === null,
        'a new memory is published and live',
      );
      const revs = await store.revisions(m.id, filterOf(alice));
      check(
        revs.length === 1 && revs[0]?.change === 'create' && revs[0].before === null,
        'one create revision with no before',
      );
      check(revs[0].actor.kind === 'ai', 'the revision records who');
      const parked = await store.create(draft(person('alice'), 'Alice might like dark mode', { status: 'review' }), ai);
      check(parked.status === 'review', 'a review status is kept');
    },
  },
  {
    name: 'update records what changed as edit, recategorize, publish or forget',
    async run(store) {
      const alice = callerOf('alice');
      const m = await store.create(draft(person('alice'), 'Alice uses vim', { status: 'review' }), ai);
      await store.update(m.id, { text: 'Alice uses neovim' }, { kind: 'person', personId: 'alice' });
      await store.update(m.id, { categoryId: 'tools' }, ai);
      await store.update(m.id, { status: 'published' }, ai);
      await store.update(m.id, { status: 'forgotten' }, ai);
      const changes = (await store.revisions(m.id, filterOf(alice))).map((r) => r.change);
      check(
        changes.join(',') === 'create,edit,recategorize,publish,forget',
        `revision kinds in order (got ${changes.join(',')})`,
      );
      const edit = (await store.revisions(m.id, filterOf(alice)))[1];
      check(
        edit?.before?.text === 'Alice uses vim' && edit.after.text === 'Alice uses neovim',
        'before and after are the fields as they were and are',
      );
      check(edit.actor.kind === 'person', 'a person actor is recorded');
    },
  },
  {
    name: 'supersede links both ways, hides the old from search and records both revisions',
    async run(store) {
      const alice = callerOf('alice');
      const old = await store.create(draft(person('alice'), 'Alice lives in Austin'), ai);
      const fresh = await store.create(draft(person('alice'), 'Alice lives in Denver'), ai);
      await store.supersede(old.id, fresh.id, ai);
      const got = await store.get(old.id, filterOf(alice));
      check(
        got?.status === 'superseded' && got.supersededBy === fresh.id && got.supersededAt !== null,
        'old is superseded and points at the new one',
      );
      const found = await store.search(query('Alice lives'), filterOf(alice));
      check(found.length === 1 && found[0]?.memory.id === fresh.id, 'only the new one is retrieved');
      const oldRevs = await store.revisions(old.id, filterOf(alice));
      const newRevs = await store.revisions(fresh.id, filterOf(alice));
      check(
        oldRevs.at(-1)?.change === 'supersede' && oldRevs.at(-1)?.relatedMemoryId === fresh.id,
        'the old memory records the supersession',
      );
      check(newRevs.at(-1)?.relatedMemoryId === old.id, 'the new memory records what it replaced');
      const dup = await store.create(draft(person('alice'), 'Alice lives in Denver, Colorado'), ai);
      await store.supersede(dup.id, fresh.id, ai, 'merge');
      check(
        (await store.revisions(dup.id, filterOf(alice))).at(-1)?.change === 'merge',
        'a merge names its revision merge',
      );
    },
  },
  {
    name: 'visibility: a person sees their own, their projects and the organization; never another person or project',
    async run(store) {
      const alice = callerOf('alice', { projectIds: ['p1'] });
      const bob = callerOf('bob', { projectIds: ['p2'] });
      await store.create(draft(person('alice'), 'zebra private to alice'), ai);
      await store.create(draft(person('bob'), 'zebra private to bob', { personId: 'bob' }), ai);
      await store.create(draft(project('p1'), 'zebra in project one'), ai);
      await store.create(draft(project('p2'), 'zebra in project two', { personId: 'bob' }), ai);
      await store.create(draft(org, 'zebra for the organization'), ai);
      const aliceSees = (await store.search(query('zebra'), filterOf(alice))).map((c) => c.memory.text).sort();
      check(
        aliceSees.join('|') ===
          ['zebra for the organization', 'zebra in project one', 'zebra private to alice'].sort().join('|'),
        `alice's reach (got ${aliceSees.join('|')})`,
      );
      const bobSees = (await store.search(query('zebra'), filterOf(bob))).map((c) => c.memory.text);
      check(
        !bobSees.includes('zebra private to alice') && !bobSees.includes('zebra in project one'),
        'bob never sees alice or project one',
      );
      const anyone = await store.search(query('zebra'), filterOf(callerOf('carol')));
      check(
        anyone.length === 1 && anyone[0]?.memory.text === 'zebra for the organization',
        'a stranger sees only the organization',
      );
    },
  },
  {
    name: 'visibility: review is visible to its source person and admins only; history to the same',
    async run(store) {
      const alice = callerOf('alice');
      const bob = callerOf('bob');
      const admin = callerOf('root', { admin: true });
      await store.create(draft(org, 'quokka waiting for review', { status: 'review', personId: 'alice' }), ai);
      check(
        (await store.search(query('quokka', { statuses: ['review'] }), filterOf(alice))).length === 1,
        'the person it came from sees it',
      );
      check(
        (await store.search(query('quokka', { statuses: ['review'] }), filterOf(bob))).length === 0,
        'someone else does not',
      );
      check(
        (await store.search(query('quokka', { statuses: ['review'] }), filterOf(admin))).length === 1,
        'an admin does',
      );
      check(
        (await store.search(query('quokka'), filterOf(alice))).length === 0,
        'a review memory is never in the default (published) search',
      );
    },
  },
  {
    name: 'a hidden memory changes no result, no count and no score for the caller',
    async run(store) {
      const alice = callerOf('alice');
      await store.create(draft(person('alice'), 'ocelot habitat notes about rainforest canopy'), ai);
      await store.create(draft(person('alice'), 'ocelot diet is small mammals'), ai);
      const before = await store.search(query('ocelot habitat'), filterOf(alice));
      const countBefore = await store.count({}, filterOf(alice));
      for (let i = 0; i < 5; i += 1)
        await store.create(
          draft(person('bob'), `ocelot habitat secret ${String(i)} ocelot ocelot habitat`, { personId: 'bob' }),
          ai,
        );
      await store.create(draft(project('hidden'), 'ocelot habitat of the hidden project', { personId: 'bob' }), ai);
      const after = await store.search(query('ocelot habitat'), filterOf(alice));
      check(after.length === before.length, 'the same number of results');
      check(
        after.every((c, i) => c.memory.id === before[i]?.memory.id && c.textRank === before[i].textRank),
        'the same order and the same scores',
      );
      check((await store.count({}, filterOf(alice))) === countBefore, 'the same count');
      const listed = await store.list({ limit: 100 }, filterOf(alice));
      check(
        listed.memories.every((m) => m.anchor.id === 'alice'),
        'a listing shows only what is visible',
      );
    },
  },
  {
    name: 'tool memories are returned only for tools in the caller list',
    async run(store) {
      const alice = callerOf('alice');
      await store.create(
        draft(org, 'use deploy_prod only after the staging check passes', { kind: 'tool', toolName: 'deploy_prod' }),
        ai,
      );
      await store.create(
        draft(org, 'run_tests accepts a path filter for faster runs', { kind: 'tool', toolName: 'run_tests' }),
        ai,
      );
      const none = await store.search(query('deploy staging tests'), filterOf(alice));
      check(none.length === 0, 'with no tool list a tool memory is never returned');
      const some = await store.search(
        query('deploy staging tests path', { toolNames: ['run_tests'] }),
        filterOf(alice),
      );
      check(some.length === 1 && some[0]?.memory.toolName === 'run_tests', 'only the memory of a listed tool');
    },
  },
  {
    name: 'vectors rank by meaning, a missing vector falls back to words, and a stale one is replaced',
    async run(store) {
      const alice = callerOf('alice');
      const a = await store.create(draft(org, 'unrelated words entirely'), ai);
      const b = await store.create(draft(org, 'different phrasing altogether'), ai);
      await store.setEmbedding(a.id, unit(store, 0), 'test');
      await store.setEmbedding(b.id, unit(store, 1), 'test');
      const probe = unit(store, 1);
      probe[0] = 0.1;
      const near = await store.search(query('zzqx qqvv', { vector: probe }), filterOf(alice));
      check(near[0]?.memory.id === b.id && (near[0].vectorSimilarity ?? 0) > 0.9, 'the nearest vector ranks first');
      check(
        near.every((c) => c.textRank === null),
        'no text rank when no word matched',
      );
      await store.setEmbedding(b.id, null, null);
      const gone = await store.search(query('zzqx qqvv', { vector: probe }), filterOf(alice));
      check(!gone.some((c) => c.memory.id === b.id), 'a cleared vector no longer matches');
      const words = await store.search(query('phrasing altogether', { vector: null }), filterOf(alice));
      check(
        words[0]?.memory.id === b.id && words[0].vectorSimilarity === null,
        'full-text alone still finds it, with no similarity',
      );
    },
  },
  {
    name: 'recordUsage counts each event and stamps lastUsedAt',
    async run(store) {
      const alice = callerOf('alice');
      const m = await store.create(draft(person('alice'), 'Alice drinks oolong tea'), ai);
      await store.recordUsage(m.id, 'retrieved');
      await store.recordUsage(m.id, 'retrieved');
      await store.recordUsage(m.id, 'cited');
      await store.recordUsage(m.id, 'ignored');
      await store.recordUsage(m.id, 'contradicted');
      const got = await store.get(m.id, filterOf(alice));
      check(
        got?.usage.retrieved === 2 &&
          got.usage.cited === 1 &&
          got.usage.ignored === 1 &&
          got.usage.contradicted === 1 &&
          got.usage.lastUsedAt !== null,
        'usage counters',
      );
    },
  },
  {
    name: 'get and revisions of a memory the caller cannot see answer nothing',
    async run(store) {
      const m = await store.create(draft(person('alice'), 'Alice keeps a diary'), ai);
      const bob = callerOf('bob');
      check((await store.get(m.id, filterOf(bob))) === null, 'get is null');
      check((await store.revisions(m.id, filterOf(bob))).length === 0, 'revisions are empty');
    },
  },
  {
    name: 'list pages, filters and counts stay inside the visibility filter',
    async run(store) {
      const alice = callerOf('alice', { projectIds: ['pz'] });
      for (let i = 0; i < 5; i += 1) await store.create(draft(project('pz'), `lemur note number ${String(i)}`), ai);
      await store.create(draft(project('pz'), 'lemur procedure note', { kind: 'procedure' }), ai);
      await store.create(draft(project('other'), 'lemur hidden note', { personId: 'bob' }), ai);
      const first = await store.list({ anchor: project('pz'), limit: 4 }, filterOf(alice));
      check(first.memories.length === 4 && first.next !== null, 'the first page is full and has a next');
      const second = await store.list({ anchor: project('pz'), limit: 4, after: first.next }, filterOf(alice));
      check(second.memories.length === 2 && second.next === null, 'the second page ends');
      const ids = new Set([...first.memories, ...second.memories].map((m) => m.id));
      check(ids.size === 6, 'no row twice, none missed');
      check(
        (await store.count({ anchor: project('pz'), kind: 'procedure' }, filterOf(alice))) === 1,
        'a kind filter counts',
      );
      check((await store.count({ anchor: project('other') }, filterOf(alice))) === 0, 'a hidden anchor counts zero');
      check(
        (await store.list({ text: 'PROCEDURE', limit: 10 }, filterOf(alice))).memories.length === 1,
        'a text filter is case-insensitive',
      );
      await store.create(draft(project('pq'), 'lemur second project note'), ai);
      await store.create(draft(org, 'lemur organization note'), ai);
      const projects = await store.list(
        { anchorKind: 'project', limit: 20 },
        filterOf(callerOf('alice', { projectIds: ['pz', 'pq'] })),
      );
      check(
        projects.memories.length === 7 && projects.memories.every((m) => m.anchor.kind === 'project'),
        'an anchor-kind filter lists every visible anchor of that kind, and only those',
      );
      check((await store.count({ anchorKind: 'organization' }, filterOf(alice))) === 1, 'an anchor-kind filter counts');
      check(
        (await store.count({ anchorKind: 'project' }, filterOf(alice))) === 6,
        'an anchor-kind filter stays inside the visibility filter',
      );
    },
  },
];

/** Runs every case against a fresh store each time (`make` builds one; `dispose` cleans it up). */
export async function runConformance(
  make: () => Promise<{ readonly store: ConformanceStore; dispose?(): Promise<void> }>,
): Promise<readonly { readonly name: string; readonly error: string | null }[]> {
  const results: { name: string; error: string | null }[] = [];
  for (const c of CONFORMANCE_CASES) {
    const fresh = await make();
    try {
      await c.run(fresh.store);
      results.push({ name: c.name, error: null });
    } catch (error) {
      results.push({ name: c.name, error: error instanceof Error ? error.message : String(error) });
    } finally {
      await fresh.dispose?.();
    }
  }
  return results;
}
