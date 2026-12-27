/**
 * Local mode's store (A1b.8): `node:sqlite`, full-text as BM25 over the visible rows only, and vectors as Float32 BLOBs compared in process (a local library is thousands of
 * notes, not millions, so a brute-force cosine over the already-filtered rows is exact and fast). Visibility is a
 * WHERE clause compiled from the same `ScopeFilter` the other stores read, applied before any ranking.
 *
 * The package stays free of `@types/node`: the database is injected through the small `SqliteDatabase` shape, and a
 * host passes `new DatabaseSync(path)`.
 */
import type { MemoryAdminPort, MemoryListFilter, MemoryPage, Profile, ProfileStorePort } from '../engine-ports.ts';
import type { MemoryCandidate, MemoryQuery, MemoryStoragePort, VisibilityFilter } from '../ports.ts';
import { scopeOf, type ScopeFilter } from '../scope.ts';
import { anchorKey, cosine, tokenize } from '../text.ts';
import type { Anchor, Memory, MemoryDraft, MemoryRevision, RevisionActor, RevisionChange } from '../types.ts';
import { bm25, fuse, revisionChangeFor, VECTOR_FLOOR } from './memory-store.ts';

export interface SqliteStatement {
  run(...params: unknown[]): { readonly changes: number | bigint };
  get(...params: unknown[]): Record<string, unknown> | undefined;
  all(...params: unknown[]): Record<string, unknown>[];
}
export interface SqliteDatabase {
  exec(sql: string): void;
  prepare(sql: string): SqliteStatement;
}

export const SQLITE_SCHEMA = `
create table if not exists memory_items (
  id text primary key,
  anchor_kind text not null, anchor_id text not null,
  kind text not null, category_id text, text text not null, status text not null,
  prov_person_id text, prov_source_id text, prov_source_kind text not null, prov_confidence real not null,
  valid_from text not null, superseded_at text, superseded_by text, tool_name text,
  u_retrieved integer not null default 0, u_cited integer not null default 0, u_ignored integer not null default 0,
  u_contradicted integer not null default 0, u_last text,
  embedding blob, embedding_model text, pinned integer not null default 0, area text,
  created_at text not null, updated_at text not null
);
create index if not exists memory_items_anchor on memory_items (anchor_kind, anchor_id, status);
create table if not exists memory_revisions (
  id text primary key, memory_id text not null, change text not null, actor text not null,
  before text, after text not null, related text, at text not null, seq integer not null
);
create index if not exists memory_revisions_memory on memory_revisions (memory_id, seq);
create table if not exists memory_profiles (
  anchor text primary key, text text not null, input_digest text not null, version integer not null
);
`;

function toBlob(vector: readonly number[]): Uint8Array {
  return new Uint8Array(new Float32Array(vector).buffer);
}
function fromBlob(blob: Uint8Array): number[] {
  const copy = new Uint8Array(blob);
  return [...new Float32Array(copy.buffer, copy.byteOffset, copy.byteLength / 4)];
}

function rowToMemory(r: Record<string, unknown>): Memory {
  return {
    id: r['id'] as string,
    anchor: { kind: r['anchor_kind'] as Anchor['kind'], id: r['anchor_id'] as string },
    kind: r['kind'] as Memory['kind'],
    categoryId: (r['category_id'] as string | null) ?? null,
    text: r['text'] as string,
    status: r['status'] as Memory['status'],
    provenance: {
      personId: (r['prov_person_id'] as string | null) ?? null,
      sourceId: (r['prov_source_id'] as string | null) ?? null,
      sourceKind: r['prov_source_kind'] as Memory['provenance']['sourceKind'],
      confidence: r['prov_confidence'] as number,
    },
    validFrom: r['valid_from'] as string,
    supersededAt: (r['superseded_at'] as string | null) ?? null,
    supersededBy: (r['superseded_by'] as string | null) ?? null,
    toolName: (r['tool_name'] as string | null) ?? null,
    usage: {
      retrieved: r['u_retrieved'] as number,
      cited: r['u_cited'] as number,
      ignored: r['u_ignored'] as number,
      contradicted: r['u_contradicted'] as number,
      lastUsedAt: (r['u_last'] as string | null) ?? null,
    },
    pinned: Number(r['pinned'] ?? 0) !== 0,
    area: (r['area'] as string | null | undefined) ?? null,
    createdAt: r['created_at'] as string,
    updatedAt: r['updated_at'] as string,
  };
}

/** The visibility rule (scope.ts `memoryVisible`) as SQL over `memory_items`. */
export function visibilitySql(scope: ScopeFilter): { readonly where: string; readonly params: unknown[] } {
  if (scope.admin) return { where: '1 = 1', params: [] };
  const params: unknown[] = [];
  const own = scope.personId === null ? '0' : 'prov_person_id = ?';
  if (scope.personId !== null) params.push(scope.personId);
  const reach: string[] = [];
  const reachParams: unknown[] = [];
  if (scope.personId !== null) {
    reach.push("(anchor_kind = 'person' and anchor_id = ?)");
    reachParams.push(scope.personId);
  }
  for (const a of scope.anchors) {
    if (a.kind === 'person') continue;
    reach.push('(anchor_kind = ? and anchor_id = ?)');
    reachParams.push(a.kind, a.id);
  }
  const published = reach.length === 0 ? '0' : `(${reach.join(' or ')})`;
  return {
    where: `((status = 'published' and ${published}) or (status != 'published' and ${own}))`,
    params: [...reachParams, ...params],
  };
}

export class SqliteMemoryStore implements MemoryStoragePort, MemoryAdminPort, ProfileStorePort {
  private readonly db: SqliteDatabase;
  private readonly now: () => string;
  private seq = 0;
  private idCounter = 0;

  constructor(db: SqliteDatabase, now: () => string = () => new Date().toISOString()) {
    this.db = db;
    this.now = now;
    db.exec(SQLITE_SCHEMA);
    // A file made before areas (or pins) existed: `create table if not exists` left its table as it was.
    const columns = new Set(
      db
        .prepare('pragma table_info(memory_items)')
        .all()
        .map((c) => c['name'] as string),
    );
    if (!columns.has('pinned')) db.exec('alter table memory_items add column pinned integer not null default 0');
    if (!columns.has('area')) db.exec('alter table memory_items add column area text');
    const top = db.prepare('select max(seq) as s from memory_revisions').get();
    this.seq = Number(top?.['s'] ?? 0);
    const count = db.prepare('select count(*) as c from memory_items').get();
    this.idCounter = Number(count?.['c'] ?? 0);
  }

  private nextId(prefix: string): string {
    this.idCounter += 1;
    return `${prefix}_${String(this.idCounter).padStart(6, '0')}`;
  }

  private revise(
    memoryId: string,
    change: RevisionChange,
    actor: RevisionActor,
    before: MemoryRevision['before'],
    after: MemoryRevision['after'],
    related: string | null,
  ): void {
    this.seq += 1;
    this.db
      .prepare(
        'insert into memory_revisions (id, memory_id, change, actor, before, after, related, at, seq) values (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(
        `r_${String(this.seq).padStart(6, '0')}`,
        memoryId,
        change,
        JSON.stringify(actor),
        before === null ? null : JSON.stringify(before),
        JSON.stringify(after),
        related,
        this.now(),
        this.seq,
      );
  }

  private row(id: string): Memory | null {
    const r = this.db.prepare('select * from memory_items where id = ?').get(id);
    return r === undefined ? null : rowToMemory(r);
  }

  private visibleRow(id: string, visibility: VisibilityFilter): Memory | null {
    const v = visibilitySql(scopeOf(visibility));
    const r = this.db.prepare(`select * from memory_items where id = ? and ${v.where}`).get(id, ...v.params);
    return r === undefined ? null : rowToMemory(r);
  }

  get(id: string, visibility: VisibilityFilter): Promise<Memory | null> {
    return Promise.resolve(this.visibleRow(id, visibility));
  }

  create(draft: MemoryDraft, actor: RevisionActor): Promise<Memory> {
    const id = this.nextId('m');
    const at = this.now();
    const status = draft.status ?? 'published';
    this.db
      .prepare(
        `insert into memory_items (id, anchor_kind, anchor_id, kind, category_id, text, status, prov_person_id, prov_source_id,
          prov_source_kind, prov_confidence, valid_from, tool_name, pinned, area, created_at, updated_at) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        draft.anchor.kind,
        draft.anchor.id,
        draft.kind,
        draft.categoryId,
        draft.text,
        status,
        draft.provenance.personId,
        draft.provenance.sourceId,
        draft.provenance.sourceKind,
        draft.provenance.confidence,
        at,
        draft.toolName,
        draft.pinned === true ? 1 : 0,
        draft.area ?? null,
        at,
        at,
      );
    this.revise(
      id,
      'create',
      actor,
      null,
      {
        text: draft.text,
        kind: draft.kind,
        status,
        anchor: draft.anchor,
        categoryId: draft.categoryId,
        ...(draft.area === null || draft.area === undefined ? {} : { area: draft.area }),
      },
      null,
    );
    return Promise.resolve(this.row(id) as Memory);
  }

  update(
    id: string,
    change: Partial<Pick<Memory, 'text' | 'kind' | 'categoryId' | 'status' | 'anchor' | 'pinned' | 'area'>>,
    actor: RevisionActor,
  ): Promise<Memory> {
    const before = this.row(id);
    if (before === null) return Promise.reject(new Error(`memory ${id} does not exist`));
    const prior: Record<string, unknown> = {};
    const next: Record<string, unknown> = {};
    for (const key of Object.keys(change) as (keyof typeof change)[]) {
      prior[key] = before[key];
      next[key] = change[key];
    }
    const merged = { ...before, ...change };
    this.db
      .prepare(
        'update memory_items set text = ?, kind = ?, category_id = ?, status = ?, anchor_kind = ?, anchor_id = ?, pinned = ?, area = ?, updated_at = ? where id = ?',
      )
      .run(
        merged.text,
        merged.kind,
        merged.categoryId,
        merged.status,
        merged.anchor.kind,
        merged.anchor.id,
        merged.pinned === true ? 1 : 0,
        merged.area,
        this.now(),
        id,
      );
    this.revise(id, revisionChangeFor(before, change), actor, prior, next, null);
    return Promise.resolve(this.row(id) as Memory);
  }

  supersede(
    oldId: string,
    newId: string,
    actor: RevisionActor,
    reason: 'supersede' | 'merge' = 'supersede',
  ): Promise<void> {
    const old = this.row(oldId);
    const fresh = this.row(newId);
    if (old === null || fresh === null) return Promise.reject(new Error('memory does not exist'));
    const at = this.now();
    this.db
      .prepare(
        "update memory_items set status = 'superseded', superseded_at = ?, superseded_by = ?, updated_at = ? where id = ?",
      )
      .run(at, newId, at, oldId);
    this.revise(oldId, reason, actor, { status: old.status }, { status: 'superseded' }, newId);
    this.revise(newId, reason, actor, null, { text: fresh.text }, oldId);
    return Promise.resolve();
  }

  revisions(id: string, visibility: VisibilityFilter): Promise<readonly MemoryRevision[]> {
    if (this.visibleRow(id, visibility) === null) return Promise.resolve([]);
    const rows = this.db.prepare('select * from memory_revisions where memory_id = ? order by seq').all(id);
    return Promise.resolve(
      rows.map((r) => ({
        id: r['id'] as string,
        memoryId: r['memory_id'] as string,
        change: r['change'] as RevisionChange,
        actor: JSON.parse(r['actor'] as string) as RevisionActor,
        before: r['before'] === null ? null : (JSON.parse(r['before'] as string) as MemoryRevision['before']),
        after: JSON.parse(r['after'] as string) as MemoryRevision['after'],
        relatedMemoryId: (r['related'] as string | null) ?? null,
        at: r['at'] as string,
      })),
    );
  }

  setEmbedding(id: string, vector: readonly number[] | null, model: string | null): Promise<void> {
    this.db
      .prepare('update memory_items set embedding = ?, embedding_model = ? where id = ?')
      .run(vector === null ? null : toBlob(vector), model, id);
    return Promise.resolve();
  }

  recordUsage(id: string, event: 'retrieved' | 'cited' | 'ignored' | 'contradicted'): Promise<void> {
    const column = { retrieved: 'u_retrieved', cited: 'u_cited', ignored: 'u_ignored', contradicted: 'u_contradicted' }[
      event
    ];
    this.db.prepare(`update memory_items set ${column} = ${column} + 1, u_last = ? where id = ?`).run(this.now(), id);
    return Promise.resolve();
  }

  search(query: MemoryQuery, visibility: VisibilityFilter): Promise<readonly MemoryCandidate[]> {
    const v = visibilitySql(scopeOf(visibility));
    const statuses = query.statuses ?? ['published'];
    const clauses = [v.where, `status in (${statuses.map(() => '?').join(',')})`];
    const params: unknown[] = [...v.params, ...statuses];
    if (query.anchors !== undefined && query.anchors.length > 0) {
      clauses.push(`(${query.anchors.map(() => '(anchor_kind = ? and anchor_id = ?)').join(' or ')})`);
      for (const a of query.anchors) params.push(a.kind, a.id);
    }
    if (query.kinds !== undefined) {
      clauses.push(`kind in (${query.kinds.map(() => '?').join(',')})`);
      params.push(...query.kinds);
    }
    const tools = query.toolNames ?? [];
    clauses.push(
      tools.length === 0 ? "kind != 'tool'" : `(kind != 'tool' or tool_name in (${tools.map(() => '?').join(',')}))`,
    );
    params.push(...tools);
    const rows = this.db.prepare(`select * from memory_items where ${clauses.join(' and ')}`).all(...params);
    const pool = rows.map((r) => ({ memory: rowToMemory(r), blob: r['embedding'] as Uint8Array | null }));
    const visibleTool = pool.filter(
      (p) => p.memory.kind !== 'tool' || (p.memory.toolName !== null && tools.includes(p.memory.toolName)),
    );
    const text = this.textRanks(
      query.text,
      visibleTool.map((p) => p.memory),
    );
    const out: MemoryCandidate[] = [];
    for (const { memory, blob } of visibleTool) {
      const similarity =
        query.vector !== null && blob !== null ? Math.max(0, cosine(query.vector, fromBlob(blob))) : null;
      const textRank = text.get(memory.id) ?? null;
      if (textRank === null && (similarity === null || similarity < VECTOR_FLOOR)) continue;
      out.push({ memory, textRank, vectorSimilarity: similarity });
    }
    return Promise.resolve(fuse(out).slice(0, query.limit));
  }

  /**
   * BM25 over the rows this caller may see (the pool), never over the whole table: a full-text index's corpus
   * statistics (FTS5's `bm25()` included) would let a hidden memory change a visible one's score.
   */
  private textRanks(queryText: string, pool: readonly Memory[]): Map<string, number> {
    const tokens = [...new Set(tokenize(queryText))];
    if (tokens.length === 0 || pool.length === 0) return new Map();
    return bm25(
      tokens,
      pool.map((m) => ({ id: m.id, tokens: tokenize(m.text) })),
    );
  }

  private listClauses(
    filter: Omit<MemoryListFilter, 'limit' | 'after'>,
    visibility: VisibilityFilter,
  ): { where: string; params: unknown[] } {
    const v = visibilitySql(scopeOf(visibility));
    const clauses = [v.where];
    const params = [...v.params];
    if (filter.anchor !== undefined) {
      clauses.push('anchor_kind = ? and anchor_id = ?');
      params.push(filter.anchor.kind, filter.anchor.id);
    } else if (filter.anchorKind !== undefined) {
      clauses.push('anchor_kind = ?');
      params.push(filter.anchorKind);
    }
    if (filter.kind !== undefined) {
      clauses.push('kind = ?');
      params.push(filter.kind);
    }
    if (filter.status !== undefined) {
      clauses.push('status = ?');
      params.push(filter.status);
    }
    if (filter.categoryId !== undefined) {
      if (filter.categoryId === null) clauses.push('category_id is null');
      else {
        clauses.push('category_id = ?');
        params.push(filter.categoryId);
      }
    }
    if (filter.text !== undefined) {
      clauses.push('lower(text) like ?');
      params.push(`%${filter.text.toLowerCase()}%`);
    }
    if (filter.pinned !== undefined) clauses.push(filter.pinned ? 'pinned <> 0' : 'pinned = 0');
    return { where: clauses.join(' and '), params };
  }

  list(filter: MemoryListFilter, visibility: VisibilityFilter): Promise<MemoryPage> {
    const { where, params } = this.listClauses(filter, visibility);
    const all = this.db
      .prepare(`select * from memory_items where ${where} order by created_at desc, id asc`)
      .all(...params)
      .map(rowToMemory);
    const start = filter.after === undefined ? 0 : all.findIndex((m) => m.id === filter.after) + 1;
    const page = all.slice(start, start + filter.limit);
    const last = page[page.length - 1];
    return Promise.resolve({
      memories: page,
      next: start + filter.limit < all.length && last !== undefined ? last.id : null,
    });
  }

  count(filter: Omit<MemoryListFilter, 'limit' | 'after'>, visibility: VisibilityFilter): Promise<number> {
    const { where, params } = this.listClauses(filter, visibility);
    return Promise.resolve(
      Number(this.db.prepare(`select count(*) as c from memory_items where ${where}`).get(...params)?.['c'] ?? 0),
    );
  }

  getProfile(anchor: Anchor): Promise<Profile | null> {
    const r = this.db.prepare('select * from memory_profiles where anchor = ?').get(anchorKey(anchor));
    return Promise.resolve(
      r === undefined
        ? null
        : {
            anchor,
            text: r['text'] as string,
            inputDigest: r['input_digest'] as string,
            version: r['version'] as number,
          },
    );
  }

  putProfile(profile: Profile): Promise<void> {
    this.db
      .prepare(
        'insert into memory_profiles (anchor, text, input_digest, version) values (?, ?, ?, ?) on conflict(anchor) do update set text = excluded.text, input_digest = excluded.input_digest, version = excluded.version',
      )
      .run(anchorKey(profile.anchor), profile.text, profile.inputDigest, profile.version);
    return Promise.resolve();
  }
}
