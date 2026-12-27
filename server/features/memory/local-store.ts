/**
 * The memory store (A1b.8, L.5) over the app's SQLite file (migrations/0003_local_memory.sql), so the routes, the jobs
 * and the engine run unchanged. One instance per request or job, over the request's handle or the system handle with
 * an explicit `orgId`.
 *
 * Visibility is a WHERE clause compiled from the engine's `ScopeFilter` and applied in every query, before any
 * ranking. A search reads the rows the caller may see and ranks them in process: full-text as BM25 over THOSE rows
 * only (the engine's tokenizer and stemmer), so a note the caller cannot see changes no score of one they can (a
 * full-text index's corpus statistics, FTS5's bm25() included, would); vectors as cosine over each note's Float32
 * BLOB. A local library is thousands of notes, not millions, so this brute force is exact and fast (A1b.8: the same
 * choice as packages/memory's own SQLite store). The archived hosted build's vector index is gone (L.13).
 */
import { randomUUID } from 'node:crypto';
import { sql, type Kysely, type RawBuilder } from 'kysely';
import type {
  Anchor,
  Memory,
  MemoryAdminPort,
  MemoryCandidate,
  MemoryDraft,
  MemoryListFilter,
  MemoryPage,
  MemoryQuery,
  MemoryRevision,
  MemoryStoragePort,
  Profile,
  ProfileStorePort,
  RevisionActor,
  RevisionChange,
  VisibilityFilter,
} from '@cuckcode/memory';
import { bm25, cosine, fuse, revisionChangeFor, scopeOf, tokenize, VECTOR_FLOOR } from '@cuckcode/memory';
import type { CoreTables } from '../../core/db/database.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const EMBEDDING_DIMENSIONS = 768;

type Handle = Kysely<CoreTables>;
type Row = Record<string, unknown>;

function iso(value: unknown): string {
  return value instanceof Date ? value.toISOString() : String(value);
}

export function rowToMemory(r: Row): Memory {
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
    validFrom: iso(r['valid_from']),
    supersededAt: r['superseded_at'] === null || r['superseded_at'] === undefined ? null : iso(r['superseded_at']),
    supersededBy: (r['superseded_by'] as string | null) ?? null,
    toolName: (r['tool_name'] as string | null) ?? null,
    usage: {
      retrieved: r['u_retrieved'] as number,
      cited: r['u_cited'] as number,
      ignored: r['u_ignored'] as number,
      contradicted: r['u_contradicted'] as number,
      lastUsedAt: r['u_last'] === null || r['u_last'] === undefined ? null : iso(r['u_last']),
    },
    pinned: r['pinned'] === true || r['pinned'] === 1,
    area: (r['area'] as string | null | undefined) ?? null,
    createdAt: iso(r['created_at']),
    updatedAt: iso(r['updated_at']),
  };
}

/** The visibility rule (scope.ts `memoryVisible`) as a SQL fragment over `memory_items`. */
export function visibilityFragment(scope: ReturnType<typeof scopeOf>): RawBuilder<boolean> {
  if (scope.admin) return sql<boolean>`true`;
  const person = scope.personId;
  const reach: RawBuilder<boolean>[] = [];
  if (person !== null) reach.push(sql<boolean>`(anchor_kind = 'person' and anchor_id = ${person})`);
  for (const a of scope.anchors) {
    if (a.kind === 'person') continue;
    reach.push(sql<boolean>`(anchor_kind = ${a.kind} and anchor_id = ${a.id})`);
  }
  const published = reach.length === 0 ? sql<boolean>`false` : sql<boolean>`(${sql.join(reach, sql` or `)})`;
  const own = person === null ? sql<boolean>`false` : sql<boolean>`prov_person_id = ${person}`;
  return sql<boolean>`((status = 'published' and ${published}) or (status <> 'published' and ${own}))`;
}

/** The vector as the BLOB column holds it (Float32, the platform's byte order: the file never leaves the machine). */
export function vectorBlob(vector: readonly number[]): Uint8Array {
  return new Uint8Array(new Float32Array(vector).buffer);
}

export function blobVector(blob: Uint8Array): number[] {
  const copy = new Uint8Array(blob);
  return [...new Float32Array(copy.buffer, copy.byteOffset, Math.floor(copy.byteLength / 4))];
}

export class LocalMemoryStore implements MemoryStoragePort, MemoryAdminPort, ProfileStorePort {
  /** The vector length this store insists on (the column's). */
  readonly dimensions = EMBEDDING_DIMENSIONS;
  protected readonly db: Handle;
  protected readonly orgId: string;
  protected readonly now: () => Date;
  /**
   * The embedder a query's vector comes from: a note's vector is compared with it only when that embedder made it
   * too (two embedders' vectors are never ranked together, even of one size). Undefined: any vector of its size.
   */
  protected readonly vectorModel: string | null | undefined;

  constructor(db: Handle, orgId: string, now: () => Date = () => new Date(), vectorModel?: string | null) {
    this.db = db;
    this.orgId = orgId;
    this.now = now;
    this.vectorModel = vectorModel;
  }

  protected q<T extends Row>(query: RawBuilder<T>): Promise<T[]> {
    return query.execute(this.db).then((r) => r.rows);
  }

  /** The next number in this memory's history, in the caller's transaction (one writer: no two take the same). */
  protected async revise(
    memoryId: string,
    change: RevisionChange,
    actor: RevisionActor,
    before: unknown,
    after: unknown,
    related: string | null,
  ): Promise<void> {
    await this.q(
      sql<Row>`insert into memory_revisions (id, org_id, memory_id, seq, change, actor, before, after, related, at)
        values (${randomUUID()}, ${this.orgId}, ${memoryId},
          (select coalesce(max(seq), 0) + 1 from memory_revisions where memory_id = ${memoryId}), ${change},
          ${JSON.stringify(actor)}, ${before === null ? null : JSON.stringify(before)}, ${JSON.stringify(after)},
          ${related}, ${this.now()})`,
    );
  }

  protected async rowById(id: string): Promise<Memory | null> {
    if (!UUID.test(id)) return null;
    const rows = await this.q(sql<Row>`select * from memory_items where org_id = ${this.orgId} and id = ${id}`);
    return rows[0] === undefined ? null : rowToMemory(rows[0]);
  }

  async get(id: string, visibility: VisibilityFilter): Promise<Memory | null> {
    // A model may hand a tool an id it made up: that is "no such memory", never a database error.
    if (!UUID.test(id)) return null;
    const rows = await this.q(
      sql<Row>`select * from memory_items where org_id = ${this.orgId} and id = ${id} and ${visibilityFragment(scopeOf(visibility))}`,
    );
    return rows[0] === undefined ? null : rowToMemory(rows[0]);
  }

  async create(draft: MemoryDraft, actor: RevisionActor): Promise<Memory> {
    const id = randomUUID();
    const at = this.now();
    const status = draft.status ?? 'published';
    await this.q(
      sql<Row>`insert into memory_items (id, org_id, anchor_kind, anchor_id, kind, category_id, text, status, prov_person_id, prov_source_id,
        prov_source_kind, prov_confidence, valid_from, tool_name, pinned, area, created_at, updated_at)
        values (${id}, ${this.orgId}, ${draft.anchor.kind}, ${draft.anchor.id}, ${draft.kind}, ${draft.categoryId}, ${draft.text}, ${status},
          ${draft.provenance.personId}, ${draft.provenance.sourceId}, ${draft.provenance.sourceKind}, ${draft.provenance.confidence}, ${at}, ${draft.toolName},
          ${draft.pinned === true}, ${draft.area ?? null}, ${at}, ${at})`,
    );
    await this.revise(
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
    return (await this.rowById(id)) as Memory;
  }

  async update(
    id: string,
    change: Partial<Pick<Memory, 'text' | 'kind' | 'categoryId' | 'status' | 'anchor' | 'pinned' | 'area'>>,
    actor: RevisionActor,
  ): Promise<Memory> {
    const before = await this.rowById(id);
    if (before === null) throw new Error(`memory ${id} does not exist`);
    const prior: Record<string, unknown> = {};
    const next: Record<string, unknown> = {};
    for (const key of Object.keys(change) as (keyof typeof change)[]) {
      prior[key] = before[key];
      next[key] = change[key];
    }
    const m = { ...before, ...change };
    await this.q(
      sql<Row>`update memory_items set text = ${m.text}, kind = ${m.kind}, category_id = ${m.categoryId}, status = ${m.status},
        anchor_kind = ${m.anchor.kind}, anchor_id = ${m.anchor.id}, pinned = ${m.pinned === true}, area = ${m.area}, updated_at = ${this.now()}
        where org_id = ${this.orgId} and id = ${id}`,
    );
    await this.revise(id, revisionChangeFor(before, change), actor, prior, next, null);
    return (await this.rowById(id)) as Memory;
  }

  async supersede(
    oldId: string,
    newId: string,
    actor: RevisionActor,
    reason: 'supersede' | 'merge' = 'supersede',
  ): Promise<void> {
    const old = await this.rowById(oldId);
    const fresh = await this.rowById(newId);
    if (old === null || fresh === null) throw new Error('memory does not exist');
    const at = this.now();
    await this.q(
      sql<Row>`update memory_items set status = 'superseded', superseded_at = ${at}, superseded_by = ${newId}, updated_at = ${at} where org_id = ${this.orgId} and id = ${oldId}`,
    );
    await this.revise(oldId, reason, actor, { status: old.status }, { status: 'superseded' }, newId);
    await this.revise(newId, reason, actor, null, { text: fresh.text }, oldId);
  }

  async revisions(id: string, visibility: VisibilityFilter): Promise<readonly MemoryRevision[]> {
    if ((await this.get(id, visibility)) === null) return [];
    const rows = await this.q(
      sql<Row>`select * from memory_revisions where org_id = ${this.orgId} and memory_id = ${id} order by seq`,
    );
    return rows.map((r) => ({
      id: r['id'] as string,
      memoryId: r['memory_id'] as string,
      change: r['change'] as RevisionChange,
      actor: r['actor'] as RevisionActor,
      before: (r['before'] as MemoryRevision['before']) ?? null,
      after: r['after'] as MemoryRevision['after'],
      relatedMemoryId: (r['related'] as string | null) ?? null,
      at: iso(r['at']),
    }));
  }

  async setEmbedding(id: string, vector: readonly number[] | null, model: string | null): Promise<void> {
    await this.q(
      sql<Row>`update memory_items set embedding = ${vector === null ? null : vectorBlob(vector)}, embedding_model = ${model}
        where org_id = ${this.orgId} and id = ${id}`,
    );
  }

  async recordUsage(id: string, event: 'retrieved' | 'cited' | 'ignored' | 'contradicted'): Promise<void> {
    const column = sql.raw(
      { retrieved: 'u_retrieved', cited: 'u_cited', ignored: 'u_ignored', contradicted: 'u_contradicted' }[event],
    );
    await this.q(
      sql<Row>`update memory_items set ${column} = ${column} + 1, u_last = ${this.now()} where org_id = ${this.orgId} and id = ${id}`,
    );
  }

  protected filters(query: MemoryQuery, visibility: VisibilityFilter): RawBuilder<boolean> {
    const parts: RawBuilder<boolean>[] = [
      sql<boolean>`org_id = ${this.orgId}`,
      visibilityFragment(scopeOf(visibility)),
      sql<boolean>`status in (${sql.join(query.statuses ?? ['published'])})`,
    ];
    if (query.anchors !== undefined && query.anchors.length > 0) {
      parts.push(
        sql<boolean>`(${sql.join(
          query.anchors.map((a) => sql<boolean>`(anchor_kind = ${a.kind} and anchor_id = ${a.id})`),
          sql` or `,
        )})`,
      );
    }
    if (query.kinds !== undefined) parts.push(sql<boolean>`kind in (${sql.join(query.kinds)})`);
    const tools = query.toolNames ?? [];
    parts.push(
      tools.length === 0
        ? sql<boolean>`kind <> 'tool'`
        : sql<boolean>`(kind <> 'tool' or tool_name in (${sql.join(tools)}))`,
    );
    return sql<boolean>`${sql.join(parts, sql` and `)}`;
  }

  async search(query: MemoryQuery, visibility: VisibilityFilter): Promise<readonly MemoryCandidate[]> {
    // Only the rows the caller may see are read (the WHERE, before any ranking), then ranked here.
    const rows = await this.q(sql<Row>`select * from memory_items where ${this.filters(query, visibility)}`);
    const sameEmbedder = (r: Row): boolean =>
      this.vectorModel === undefined || (r['embedding_model'] ?? null) === this.vectorModel;
    const pool = rows.map((r) => ({
      memory: rowToMemory(r),
      blob: sameEmbedder(r) ? ((r['embedding'] as Uint8Array | null) ?? null) : null,
    }));
    // BM25 over this pool only: a note the caller cannot see changes no score of one they can.
    const words = [...new Set(tokenize(query.text))];
    const text =
      words.length === 0 || pool.length === 0
        ? new Map<string, number>()
        : bm25(
            words,
            pool.map((p) => ({ id: p.memory.id, tokens: tokenize(p.memory.text) })),
          );
    const wanted = query.vector;
    const out: MemoryCandidate[] = [];
    for (const { memory, blob } of pool) {
      const vector = wanted === null || blob === null ? null : blobVector(blob);
      const similarity =
        wanted === null || vector?.length !== wanted.length ? null : Math.max(0, cosine(vector, wanted));
      const textRank = text.get(memory.id) ?? null;
      if (textRank === null && (similarity === null || similarity < VECTOR_FLOOR)) continue;
      out.push({ memory, textRank, vectorSimilarity: similarity });
    }
    return fuse(out).slice(0, query.limit);
  }

  protected listWhere(
    filter: Omit<MemoryListFilter, 'limit' | 'after'>,
    visibility: VisibilityFilter,
  ): RawBuilder<boolean> {
    const parts: RawBuilder<boolean>[] = [
      sql<boolean>`org_id = ${this.orgId}`,
      visibilityFragment(scopeOf(visibility)),
    ];
    if (filter.anchor !== undefined)
      parts.push(sql<boolean>`anchor_kind = ${filter.anchor.kind} and anchor_id = ${filter.anchor.id}`);
    else if (filter.anchorKind !== undefined) parts.push(sql<boolean>`anchor_kind = ${filter.anchorKind}`);
    if (filter.kind !== undefined) parts.push(sql<boolean>`kind = ${filter.kind}`);
    if (filter.status !== undefined) parts.push(sql<boolean>`status = ${filter.status}`);
    if (filter.categoryId !== undefined)
      parts.push(
        filter.categoryId === null
          ? sql<boolean>`category_id is null`
          : sql<boolean>`category_id = ${filter.categoryId}`,
      );
    if (filter.text !== undefined) parts.push(this.textContains(filter.text));
    if (filter.pinned !== undefined) parts.push(filter.pinned ? sql<boolean>`pinned` : sql<boolean>`not pinned`);
    return sql<boolean>`${sql.join(parts, sql` and `)}`;
  }

  /** The list's "text contains" filter (case-insensitive for ASCII, as SQLite's LIKE; `%` and `_` taken literally). */
  protected textContains(text: string): RawBuilder<boolean> {
    return sql<boolean>`text like ${`%${text.replace(/[\\%_]/g, '\\$&')}%`} escape '\\'`;
  }

  async list(filter: MemoryListFilter, visibility: VisibilityFilter): Promise<MemoryPage> {
    const where = this.listWhere(filter, visibility);
    // Keyset paging in the list's order (newest first, then id): the row after the cursor's, never an offset.
    const afterCursor =
      filter.after !== undefined && UUID.test(filter.after)
        ? sql<boolean>`(created_at < (select created_at from memory_items where id = ${filter.after})
            or (created_at = (select created_at from memory_items where id = ${filter.after}) and id > ${filter.after}))`
        : sql<boolean>`true`;
    const rows = await this.q(
      sql<Row>`select * from memory_items where ${where} and ${afterCursor} order by created_at desc, id asc limit ${filter.limit + 1}`,
    );
    const page = rows.slice(0, filter.limit).map(rowToMemory);
    const last = page[page.length - 1];
    return { memories: page, next: rows.length > filter.limit && last !== undefined ? last.id : null };
  }

  async count(filter: Omit<MemoryListFilter, 'limit' | 'after'>, visibility: VisibilityFilter): Promise<number> {
    const rows = await this.q(
      sql<Row>`select cast(count(*) as integer) as c from memory_items where ${this.listWhere(filter, visibility)}`,
    );
    return Number(rows[0]?.['c'] ?? 0);
  }

  async getProfile(anchor: Anchor): Promise<Profile | null> {
    const rows = await this.q(
      sql<Row>`select * from memory_profiles where org_id = ${this.orgId} and anchor = ${`${anchor.kind}:${anchor.id}`}`,
    );
    const r = rows[0];
    return r === undefined
      ? null
      : {
          anchor,
          text: r['text'] as string,
          inputDigest: r['input_digest'] as string,
          version: r['version'] as number,
        };
  }

  async putProfile(profile: Profile): Promise<void> {
    await this.q(
      sql<Row>`insert into memory_profiles (org_id, anchor, text, input_digest, version) values (${this.orgId}, ${`${profile.anchor.kind}:${profile.anchor.id}`}, ${profile.text}, ${profile.inputDigest}, ${profile.version})
        on conflict (org_id, anchor) do update set text = excluded.text, input_digest = excluded.input_digest, version = excluded.version`,
    );
  }
}
