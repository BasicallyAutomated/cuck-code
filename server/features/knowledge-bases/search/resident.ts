/**
 * The resident coarse index (docs/architecture/knowledge-index.md › Search): per base and embedding model, every
 * embeddable chunk's sign bits in memory, so an unscoped vector query is a Hamming scan (measured 23 ms over
 * 150k × 1024 in 19 MB) whose best OVERSAMPLE are rescored by resident int8 copies, and the best EXACT_RESCORE of
 * those exactly from the stored vectors. Loaded lazily, keyed by the base's `index_version` (any committed change bumps
 * it), evicted least recently used beyond RESIDENT_BYTES.
 *
 * A load reads LOAD_PAGE vectors per query (rowid order), so the one SQLite connection is never held by one huge
 * result set. When the version moved, a small index (under SYNC_RELOAD_MAX vectors) is reloaded before answering; a
 * large one keeps answering from the index it has while ONE background reload runs, at most every RELOAD_MIN_MS (an
 * embedding pass bumps the version every run: AutoHUB's first one would otherwise reload ~300 MB per search). A chunk
 * the old index still names but the store no longer holds drops out at the exact rescore (it joins on the store).
 */
import { sql } from 'kysely';
import type { KnowledgeDb } from '../repo.ts';
import { vecOf } from './vectors.ts';

/** All bases' resident bits together stay under this (256 MB). */
export const RESIDENT_BYTES = 256 * 1024 * 1024;
/**
 * How many coarse candidates are rescored exactly. Measured (2026-11-23, 768 dims, Gaussian clusters of 16k–80k
 * vectors): overlap with the exact top 150 was 0.80–0.95 at 1,000 and 0.957–1.0 at 4,000; rescoring 4,000 stored
 * vectors costs about 15 ms (5,000 measured 19 ms), so 4,000 it is.
 */
export const OVERSAMPLE = 4_000;
/**
 * How many of those, rescored first by their int8 copies in memory (no store read), are then rescored exactly from the
 * stored Float32 vectors. Reading 4,000 stored vectors per query measured ~145 ms on Sampleshop's 60k; 600 is enough for
 * an exact top 150, since int8 scores track the exact ones to about 1%.
 */
export const EXACT_RESCORE = 600;

export interface ResidentIndex {
  readonly key: string;
  readonly version: number;
  readonly dims: number;
  /** Chunk rowids, one per vector. */
  readonly ids: Int32Array;
  /** Sign bits, `words` Uint32 per vector. */
  readonly bits: Uint32Array;
  readonly words: number;
  /** Each vector quantized to int8 (`dims` per vector) with its scale: the in-memory rescoring of the coarse pass. */
  readonly int8: Int8Array;
  readonly scales: Float32Array;
  readonly bytes: number;
}

/** Vectors read per query while loading. */
export const LOAD_PAGE = 5_000;
/** An index smaller than this is reloaded before answering when the version moved (cheap: exact answers). */
export const SYNC_RELOAD_MAX = 20_000;
/** A large index is reloaded in the background at most this often. */
export const RELOAD_MIN_MS = 30_000;

const cache = new Map<string, ResidentIndex>();
const loading = new Map<string, Promise<ResidentIndex>>();
const lastLoadStarted = new Map<string, number>();
let total = 0;

const keyOf = (baseId: string, model: string, dims: number) => `${baseId}\0${model}\0${String(dims)}`;

function remember(index: ResidentIndex): void {
  const old = cache.get(index.key);
  if (old !== undefined) {
    total -= old.bytes;
    cache.delete(index.key);
  }
  cache.set(index.key, index);
  total += index.bytes;
  for (const [key, entry] of cache) {
    if (total <= RESIDENT_BYTES || key === index.key) break;
    cache.delete(key);
    total -= entry.bytes;
  }
}

/** Drops every resident index (tests; a base deleted). */
export function forgetResident(baseId?: string): void {
  for (const [key, entry] of cache) {
    if (baseId === undefined || key.startsWith(`${baseId}\0`)) {
      cache.delete(key);
      total -= entry.bytes;
    }
  }
}

async function load(
  db: KnowledgeDb,
  key: string,
  baseId: string,
  model: string,
  dims: number,
  version: number,
): Promise<ResidentIndex> {
  const words = Math.ceil(dims / 32);
  const pages: { rowid_: number; bits: Uint8Array; vec: Uint8Array }[][] = [];
  let after = -1;
  let count = 0;
  for (;;) {
    const page = await sql<{ rowid_: number; bits: Uint8Array; vec: Uint8Array }>`
      select c.rowid_, e.bits, e.vec from knowledge_index_chunks c
      join knowledge_embeddings e on e.content_hash = c.content_hash and e.model = ${model} and e.dims = ${dims}
      where c.knowledge_base_id = ${baseId} and c.embeddable = 1 and c.rowid_ > ${after}
      order by c.rowid_ limit ${LOAD_PAGE}`.execute(db);
    if (page.rows.length === 0) break;
    pages.push(page.rows);
    count += page.rows.length;
    after = page.rows[page.rows.length - 1]?.rowid_ ?? after;
    if (page.rows.length < LOAD_PAGE) break;
  }
  const ids = new Int32Array(count);
  const bits = new Uint32Array(count * words);
  const int8 = new Int8Array(count * dims);
  const scales = new Float32Array(count);
  let n = 0;
  for (const page of pages) {
    for (const row of page) {
      ids[n] = row.rowid_;
      const vector = vecOf(row.vec);
      let max = 0;
      for (let i = 0; i < dims; i += 1) max = Math.max(max, Math.abs(vector[i] ?? 0));
      const scale = max === 0 ? 1 : max / 127;
      scales[n] = scale;
      for (let i = 0; i < dims; i += 1) int8[n * dims + i] = Math.round((vector[i] ?? 0) / scale);
      const bytes = row.bits;
      for (let i = 0; i < bytes.length; i += 1) {
        const word = n * words + (i >> 2);
        bits[word] = ((bits[word] ?? 0) | ((bytes[i] ?? 0) << ((i & 3) * 8))) >>> 0;
      }
      n += 1;
    }
  }
  const index: ResidentIndex = {
    key,
    version,
    dims,
    ids,
    bits,
    words,
    int8,
    scales,
    bytes: ids.byteLength + bits.byteLength + int8.byteLength + scales.byteLength,
  };
  remember(index);
  return index;
}

/** The load of `key` running now, if any (the proofs wait on it). */
export function residentLoading(baseId: string, model: string, dims: number): Promise<ResidentIndex> | undefined {
  return loading.get(keyOf(baseId, model, dims));
}

/** One load of `key` at a time; every caller of the same key shares it. */
function startLoad(
  db: KnowledgeDb,
  key: string,
  baseId: string,
  model: string,
  dims: number,
  version: number,
): Promise<ResidentIndex> {
  const running = loading.get(key);
  if (running !== undefined) return running;
  lastLoadStarted.set(key, Date.now());
  const promise = load(db, key, baseId, model, dims, version).finally(() => {
    loading.delete(key);
  });
  loading.set(key, promise);
  return promise;
}

export async function residentIndex(
  db: KnowledgeDb,
  baseId: string,
  model: string,
  dims: number,
  version: number,
  options: { readonly syncReloadMax?: number; readonly reloadMinMs?: number } = {},
): Promise<ResidentIndex> {
  const key = keyOf(baseId, model, dims);
  const hit = cache.get(key);
  if (hit?.version === version) {
    cache.delete(key);
    cache.set(key, hit);
    return hit;
  }
  if (hit === undefined || hit.ids.length < (options.syncReloadMax ?? SYNC_RELOAD_MAX)) {
    return startLoad(db, key, baseId, model, dims, version);
  }
  // A large index whose version moved: answer from it, and refresh it in the background (once at a time, rate-limited)
  if (!loading.has(key) && Date.now() - (lastLoadStarted.get(key) ?? 0) >= (options.reloadMinMs ?? RELOAD_MIN_MS)) {
    startLoad(db, key, baseId, model, dims, version).catch(() => undefined);
  }
  return hit;
}

/** The query's sign bits as Uint32 words. */
export function queryBits(vector: Float32Array): Uint32Array {
  const words = Math.ceil(vector.length / 32);
  const out = new Uint32Array(words);
  for (let i = 0; i < vector.length; i += 1) {
    if ((vector[i] ?? 0) > 0) out[i >> 5] = ((out[i >> 5] ?? 0) | (1 << (i & 31))) >>> 0;
  }
  return out;
}

function popcount(x: number): number {
  let v = x - ((x >>> 1) & 0x55555555);
  v = (v & 0x33333333) + ((v >>> 2) & 0x33333333);
  return (((v + (v >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}

/**
 * The positions (indexes into `ids`) whose bits are nearest the query's (Hamming), nearest first; `allowed` filters
 * by rowid.
 */
export function coarsePositions(
  index: ResidentIndex,
  query: Uint32Array,
  take: number,
  allowed?: (rowid: number) => boolean,
): number[] {
  const n = index.ids.length;
  const distance = new Uint16Array(n);
  const counts = new Uint32Array(index.words * 32 + 1);
  for (let v = 0; v < n; v += 1) {
    if (allowed !== undefined && !allowed(index.ids[v] ?? 0)) {
      distance[v] = 0xffff;
      continue;
    }
    let d = 0;
    const offset = v * index.words;
    for (let w = 0; w < index.words; w += 1) d += popcount(((index.bits[offset + w] ?? 0) ^ (query[w] ?? 0)) >>> 0);
    distance[v] = d;
    counts[d] = (counts[d] ?? 0) + 1;
  }
  let cutoff = 0;
  let kept = 0;
  while (cutoff < counts.length && kept + (counts[cutoff] ?? 0) <= take) {
    kept += counts[cutoff] ?? 0;
    cutoff += 1;
  }
  const out: { id: number; d: number }[] = [];
  let room = take - kept;
  for (let v = 0; v < n; v += 1) {
    const d = distance[v] ?? 0xffff;
    if (d < cutoff) out.push({ id: v, d });
    else if (d === cutoff && room > 0) {
      out.push({ id: v, d });
      room -= 1;
    }
  }
  return out.sort((a, b) => a.d - b.d || a.id - b.id).map((entry) => entry.id);
}

/** The `take` rowids whose bits are nearest the query's, nearest first. */
export function coarseNearest(
  index: ResidentIndex,
  query: Uint32Array,
  take: number,
  allowed?: (rowid: number) => boolean,
): number[] {
  return coarsePositions(index, query, take, allowed).map((position) => index.ids[position] ?? 0);
}

/** The `take` best of `positions` by the int8 dot product with `query` (normalized Float32), best first, as rowids. */
export function rescoreResident(
  index: ResidentIndex,
  positions: readonly number[],
  query: Float32Array,
  take: number,
): number[] {
  const dims = index.dims;
  const scored = positions.map((position) => {
    let sum = 0;
    const offset = position * dims;
    for (let i = 0; i < dims; i += 1) sum += (index.int8[offset + i] ?? 0) * (query[i] ?? 0);
    return { id: index.ids[position] ?? 0, score: sum * (index.scales[position] ?? 1) };
  });
  return scored
    .sort((a, b) => b.score - a.score || a.id - b.id)
    .slice(0, take)
    .map((entry) => entry.id);
}
