/**
 * The reference store: every port, in process memory. It is what the tests and the verify scripts run the engine
 * on, and what a host with nothing durable (a demo, a worker's scratch run) uses. It obeys the same contract as the
 * SQLite and the old hosted database stores (testing/conformance.ts runs one suite over all three).
 *
 * Visibility is applied while collecting candidates, so ranking statistics (BM25's corpus, vector ranks) only ever
 * see what the caller may see: a hidden memory changes no score.
 */
import type { MemoryAdminPort, MemoryListFilter, MemoryPage, Profile, ProfileStorePort } from '../engine-ports.ts';
import type { MemoryCandidate, MemoryQuery, MemoryStoragePort, VisibilityFilter } from '../ports.ts';
import { memoryVisible, scopeOf } from '../scope.ts';
import { anchorKey, cosine, tokenize } from '../text.ts';
import type { Memory, MemoryDraft, MemoryRevision, RevisionActor, RevisionChange } from '../types.ts';

type Editable = 'text' | 'kind' | 'categoryId' | 'status' | 'anchor' | 'pinned' | 'area';
type Change = Partial<Pick<Memory, Editable>>;

export const VECTOR_FLOOR = 0.25;

export function revisionChangeFor(before: Memory, change: Change): RevisionChange {
  if (change.status === 'forgotten') return 'forget';
  if (change.status === 'published' && before.status === 'review') return 'publish';
  const keys = Object.keys(change) as Editable[];
  if (keys.length === 1 && keys[0] === 'pinned') return change.pinned === true ? 'pin' : 'unpin';
  if (keys.length === 1 && keys[0] === 'categoryId') return 'recategorize';
  return 'edit';
}

export function bm25(
  queryTokens: readonly string[],
  docs: readonly { readonly id: string; readonly tokens: readonly string[] }[],
): Map<string, number> {
  const out = new Map<string, number>();
  const n = docs.length;
  if (n === 0 || queryTokens.length === 0) return out;
  const avg = docs.reduce((sum, d) => sum + d.tokens.length, 0) / n || 1;
  const df = new Map<string, number>();
  for (const term of new Set(queryTokens)) {
    df.set(term, docs.filter((d) => d.tokens.includes(term)).length);
  }
  for (const doc of docs) {
    let score = 0;
    for (const term of new Set(queryTokens)) {
      const tf = doc.tokens.filter((t) => t === term).length;
      if (tf === 0) continue;
      const idf = Math.log(1 + (n - (df.get(term) ?? 0) + 0.5) / ((df.get(term) ?? 0) + 0.5));
      score += (idf * tf * 2.2) / (tf + 1.2 * (0.25 + 0.75 * (doc.tokens.length / avg)));
    }
    if (score > 0) out.set(doc.id, score);
  }
  return out;
}

export class InMemoryStore implements MemoryStoragePort, MemoryAdminPort, ProfileStorePort {
  private readonly rows = new Map<string, Memory>();
  private readonly revs = new Map<string, MemoryRevision[]>();
  private readonly vectors = new Map<string, { vector: readonly number[]; model: string }>();
  private readonly profiles = new Map<string, Profile>();
  private counter = 0;
  private revCounter = 0;
  private readonly now: () => string;

  constructor(now: () => string = () => new Date().toISOString()) {
    this.now = now;
  }

  private nextId(prefix: string): string {
    this.counter += 1;
    return `${prefix}_${String(this.counter).padStart(6, '0')}`;
  }

  private nextRevisionId(): string {
    this.revCounter += 1;
    return `r_${String(this.revCounter).padStart(6, '0')}`;
  }

  private revise(
    memoryId: string,
    change: RevisionChange,
    actor: RevisionActor,
    before: MemoryRevision['before'],
    after: MemoryRevision['after'],
    related: string | null,
  ): void {
    const list = this.revs.get(memoryId) ?? [];
    list.push({
      id: this.nextRevisionId(),
      memoryId,
      change,
      actor,
      before,
      after,
      relatedMemoryId: related,
      at: this.now(),
    });
    this.revs.set(memoryId, list);
  }

  get(id: string, visibility: VisibilityFilter): Promise<Memory | null> {
    const row = this.rows.get(id);
    return Promise.resolve(row !== undefined && memoryVisible(scopeOf(visibility), row) ? row : null);
  }

  create(draft: MemoryDraft, actor: RevisionActor): Promise<Memory> {
    const at = this.now();
    const memory: Memory = {
      id: this.nextId('m'),
      anchor: draft.anchor,
      kind: draft.kind,
      categoryId: draft.categoryId,
      text: draft.text,
      area: draft.area ?? null,
      status: draft.status ?? 'published',
      provenance: draft.provenance,
      validFrom: at,
      supersededAt: null,
      supersededBy: null,
      toolName: draft.toolName,
      usage: { retrieved: 0, cited: 0, ignored: 0, contradicted: 0, lastUsedAt: null },
      pinned: draft.pinned === true,
      createdAt: at,
      updatedAt: at,
    };
    this.rows.set(memory.id, memory);
    this.revise(
      memory.id,
      'create',
      actor,
      null,
      {
        text: memory.text,
        kind: memory.kind,
        status: memory.status,
        anchor: memory.anchor,
        categoryId: memory.categoryId,
        ...(memory.area === null ? {} : { area: memory.area }),
      },
      null,
    );
    return Promise.resolve(memory);
  }

  update(id: string, change: Change, actor: RevisionActor): Promise<Memory> {
    const before = this.rows.get(id);
    if (before === undefined) return Promise.reject(new Error(`memory ${id} does not exist`));
    const prior: Record<string, unknown> = {};
    const next: Record<string, unknown> = {};
    for (const key of Object.keys(change) as Editable[]) {
      prior[key] = before[key];
      next[key] = change[key];
    }
    const updated: Memory = { ...before, ...change, updatedAt: this.now() };
    this.rows.set(id, updated);
    this.revise(id, revisionChangeFor(before, change), actor, prior, next, null);
    return Promise.resolve(updated);
  }

  supersede(
    oldId: string,
    newId: string,
    actor: RevisionActor,
    reason: 'supersede' | 'merge' = 'supersede',
  ): Promise<void> {
    const old = this.rows.get(oldId);
    const fresh = this.rows.get(newId);
    if (old === undefined || fresh === undefined) return Promise.reject(new Error('memory does not exist'));
    const at = this.now();
    this.rows.set(oldId, { ...old, status: 'superseded', supersededAt: at, supersededBy: newId, updatedAt: at });
    this.revise(oldId, reason, actor, { status: old.status }, { status: 'superseded' }, newId);
    this.revise(newId, reason, actor, null, { text: fresh.text }, oldId);
    return Promise.resolve();
  }

  revisions(id: string, visibility: VisibilityFilter): Promise<readonly MemoryRevision[]> {
    const row = this.rows.get(id);
    if (row === undefined || !memoryVisible(scopeOf(visibility), row)) return Promise.resolve([]);
    return Promise.resolve([...(this.revs.get(id) ?? [])]);
  }

  setEmbedding(id: string, vector: readonly number[] | null, model: string | null): Promise<void> {
    if (vector === null || model === null) this.vectors.delete(id);
    else this.vectors.set(id, { vector, model });
    return Promise.resolve();
  }

  recordUsage(id: string, event: 'retrieved' | 'cited' | 'ignored' | 'contradicted'): Promise<void> {
    const row = this.rows.get(id);
    if (row === undefined) return Promise.resolve();
    this.rows.set(id, { ...row, usage: { ...row.usage, [event]: row.usage[event] + 1, lastUsedAt: this.now() } });
    return Promise.resolve();
  }

  private visibleRows(visibility: VisibilityFilter): Memory[] {
    const scope = scopeOf(visibility);
    return [...this.rows.values()].filter((m) => memoryVisible(scope, m));
  }

  search(query: MemoryQuery, visibility: VisibilityFilter): Promise<readonly MemoryCandidate[]> {
    const statuses = query.statuses ?? ['published'];
    const anchors = query.anchors?.map(anchorKey);
    const pool = this.visibleRows(visibility).filter((m) => {
      if (!statuses.includes(m.status)) return false;
      if (anchors !== undefined && !anchors.includes(anchorKey(m.anchor))) return false;
      if (query.kinds !== undefined && !query.kinds.includes(m.kind)) return false;
      if (m.kind === 'tool') return m.toolName !== null && query.toolNames?.includes(m.toolName) === true;
      return true;
    });
    const text = bm25(
      tokenize(query.text),
      pool.map((m) => ({ id: m.id, tokens: tokenize(m.text) })),
    );
    const scored: MemoryCandidate[] = [];
    for (const memory of pool) {
      const stored = this.vectors.get(memory.id);
      const similarity =
        query.vector !== null && stored !== undefined ? Math.max(0, cosine(query.vector, stored.vector)) : null;
      const textRank = text.get(memory.id) ?? null;
      if (textRank === null && (similarity === null || similarity < VECTOR_FLOOR)) continue;
      scored.push({ memory, textRank, vectorSimilarity: similarity });
    }
    const order = fuse(scored);
    return Promise.resolve(order.slice(0, query.limit));
  }

  list(filter: MemoryListFilter, visibility: VisibilityFilter): Promise<MemoryPage> {
    const rows = this.filtered(filter, visibility).sort((a, b) =>
      a.createdAt === b.createdAt ? a.id.localeCompare(b.id) : b.createdAt.localeCompare(a.createdAt),
    );
    const start = filter.after === undefined ? 0 : rows.findIndex((m) => m.id === filter.after) + 1;
    const page = rows.slice(start, start + filter.limit);
    const last = page[page.length - 1];
    return Promise.resolve({
      memories: page,
      next: start + filter.limit < rows.length && last !== undefined ? last.id : null,
    });
  }

  count(filter: Omit<MemoryListFilter, 'limit' | 'after'>, visibility: VisibilityFilter): Promise<number> {
    return Promise.resolve(this.filtered(filter, visibility).length);
  }

  private filtered(filter: Omit<MemoryListFilter, 'limit' | 'after'>, visibility: VisibilityFilter): Memory[] {
    const needle = filter.text?.toLowerCase();
    return this.visibleRows(visibility).filter(
      (m) =>
        (filter.anchor === undefined || anchorKey(filter.anchor) === anchorKey(m.anchor)) &&
        (filter.anchor !== undefined || filter.anchorKind === undefined || m.anchor.kind === filter.anchorKind) &&
        (filter.kind === undefined || m.kind === filter.kind) &&
        (filter.status === undefined || m.status === filter.status) &&
        (filter.categoryId === undefined || m.categoryId === filter.categoryId) &&
        (filter.pinned === undefined || (m.pinned === true) === filter.pinned) &&
        (needle === undefined || m.text.toLowerCase().includes(needle)),
    );
  }

  getProfile(anchor: { readonly kind: string; readonly id: string }): Promise<Profile | null> {
    return Promise.resolve(this.profiles.get(anchorKey(anchor)) ?? null);
  }
  putProfile(profile: Profile): Promise<void> {
    this.profiles.set(anchorKey(profile.anchor), profile);
    return Promise.resolve();
  }
}

/** Reciprocal-rank fusion of the full-text and vector orderings (a candidate in both rises). */
export function fuse(candidates: readonly MemoryCandidate[]): MemoryCandidate[] {
  const byText = [...candidates]
    .filter((c) => c.textRank !== null)
    .sort((a, b) => (b.textRank ?? 0) - (a.textRank ?? 0));
  const byVector = [...candidates]
    .filter((c) => c.vectorSimilarity !== null)
    .sort((a, b) => (b.vectorSimilarity ?? 0) - (a.vectorSimilarity ?? 0));
  const score = new Map<string, number>();
  byText.forEach((c, i) => score.set(c.memory.id, (score.get(c.memory.id) ?? 0) + 1 / (60 + i)));
  byVector.forEach((c, i) => score.set(c.memory.id, (score.get(c.memory.id) ?? 0) + 1 / (60 + i)));
  return [...candidates].sort(
    (a, b) => (score.get(b.memory.id) ?? 0) - (score.get(a.memory.id) ?? 0) || a.memory.id.localeCompare(b.memory.id),
  );
}
