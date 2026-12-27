/**
 * The project index's search (docs/architecture/knowledge-index.md › Search): four candidate lists — words (FTS5),
 * meaning (vectors), symbols, paths — fused by reciprocal rank, the top RERANK_CANDIDATES reranked when a stage is
 * given, a relative cut, then hits. Every answer carries its report: what was searched and scoped, each list's size,
 * whether it was reranked and why not, whether vectors were on, and each stage's time.
 *
 * Store-independent beyond ./lexical.ts and ./vector.ts. It never throws for a failed rerank (the fused order stands)
 * and never answers an empty list without saying why in the report.
 */
import type {
  KnowledgeIndexSearchResult,
  KnowledgeSearchKind,
  KnowledgeSearchReport,
} from '../../../../src/api/contract/index.ts';
import type { RerankStage } from '../rerank-stage.ts';
import { rerankCandidates } from '../rerank/tuning.ts';
import type { KnowledgeDb } from '../repo.ts';
import { resolveSystems, scopedFileIds, systemsOfFiles } from '../systems-hook.ts';
import { fuse, type ListName } from './fusion.ts';
import { chunkRows, toHits, type Ranked } from './hits.ts';
import { lexicalList, type ItemFilter } from './lexical.ts';
import { pathList, symbolList } from './names.ts';
import { identifierWords, pathWords, queryTerms } from './query-terms.ts';
import { vectorList, type QueryVector } from './vector.ts';

/** How many fused candidates go to the reranker (10–150). */
export const RERANK_CANDIDATES = 50;
/** A reranked hit scoring below max(RERANK_FLOOR, RELATIVE_CUT × the best) is cut (Qwen3's scores are not calibrated). */
export const RERANK_FLOOR = 0.05;
export const RELATIVE_CUT = 0.25;
/** The reranker reads at most this much of each candidate (its header and the slice). */
export const RERANK_DOC_CHARS = 4_000;
export const DEFAULT_LIMIT = 6;
export const DEFAULT_MIN_CONFIDENCE = 0.5;

export interface SearchBase {
  readonly id: string;
  readonly name: string;
  /** The project whose index it is (null: uploads only). Its blocks decide where its passages may go. */
  readonly projectId: string | null;
  /** The model its vectors were made with (null: none yet). */
  readonly model: string | null;
  readonly version: number;
  readonly headCommit: string | null;
  readonly indexedAt: string | null;
  readonly pendingFiles: number;
  readonly stale: boolean;
  readonly vectors: 'on' | 'partial' | 'off';
  readonly vectorsNote: string | null;
  /**
   * Being re-embedded after a change of embedder (../index/embed.ts): compared by words and symbols only until it
   * is done, never by a half-made set of vectors. Absent: no.
   */
  readonly reembedding?: boolean;
}

export interface SearchInput {
  readonly query: string;
  readonly limit?: number;
  readonly systems?: readonly string[];
  readonly match?: 'any' | 'all';
  readonly kinds?: readonly KnowledgeSearchKind[];
  readonly paths?: readonly string[];
  readonly rerank?: boolean;
  readonly minConfidence?: number;
  /** The query embedded (null: no embedder, or it failed: `vectorNote` says which). */
  readonly vector: QueryVector | null;
  readonly vectorNote?: string | null;
  readonly rerankStage: RerankStage | null;
  /** Why there is no stage (`no reranker configured`, a block's sentence). */
  readonly rerankNote?: string | null;
  /**
   * Bases whose passages may not go to the reranker (their project blocks its vendor, or the AI policy does), with
   * the refusal's sentence: their candidates keep their fused order after the reranked ones and are never sent.
   */
  readonly rerankRefusals?: ReadonlyMap<string, string>;
  /** Said in the scope's note (`the session's focus: launchsite`). */
  readonly scopeNote?: string | null;
  readonly signal?: AbortSignal;
  readonly weights?: Readonly<Partial<Record<ListName, number>>>;
  readonly candidates?: number;
}

const ms = (since: number) => Math.round((performance.now() - since) * 10) / 10;

export async function searchIndex(
  db: KnowledgeDb,
  bases: readonly SearchBase[],
  input: SearchInput,
): Promise<KnowledgeIndexSearchResult> {
  const t0 = performance.now();
  const limit = Math.min(Math.max(1, input.limit ?? DEFAULT_LIMIT), 12);
  const baseIds = bases.map((base) => base.id);
  const names = input.systems ?? [];
  const match = input.match ?? 'any';

  // The system scope, PER BASE: a base where the names resolved is scoped by its own keys (words index) and files
  // (the other lists); a base where they did not is searched whole, never dropped.
  const keysByBase = new Map<string, readonly string[]>();
  const fileScopedBases: string[] = [];
  let scopeFiles: string[] = [];
  const notes: string[] = [];
  if (input.scopeNote != null) notes.push(input.scopeNote);
  if (names.length > 0) {
    for (const base of bases) {
      const resolved = await resolveSystems(db, base.id, names);
      if (resolved.note !== null) notes.push(resolved.note);
      if (resolved.keys.length === 0) continue;
      keysByBase.set(base.id, resolved.keys);
      const files = await scopedFileIds(db, base.id, {
        systemIds: resolved.systemIds,
        match,
        minConfidence: input.minConfidence ?? DEFAULT_MIN_CONFIDENCE,
      });
      if (files !== null) {
        fileScopedBases.push(base.id);
        scopeFiles = [...scopeFiles, ...files];
      }
    }
    if (keysByBase.size === 0) notes.push('no system resolved: the whole project was searched');
  }
  const scopeKeys = [...new Set([...keysByBase.values()].flat())];
  const filter: ItemFilter = {
    kinds: input.kinds !== undefined && input.kinds.length > 0 ? input.kinds : null,
    globs: input.paths !== undefined && input.paths.length > 0 ? input.paths : null,
    fileIds: fileScopedBases.length > 0 ? scopeFiles : null,
    openBaseIds: fileScopedBases.length > 0 ? baseIds.filter((id) => !fileScopedBases.includes(id)) : [],
  };

  const tLex = performance.now();
  const terms = queryTerms(input.query);
  const lexical = await lexicalList(
    db,
    terms,
    { baseIds, systems: [], match, ...(keysByBase.size > 0 ? { systemsByBase: keysByBase } : {}) },
    filter,
  );
  const lexicalMs = ms(tLex);

  const tVec = performance.now();
  const vector =
    input.vector === null
      ? []
      : await vectorList(
          db,
          bases
            .filter((base) => base.reembedding !== true)
            .map((base) => ({ id: base.id, model: base.model, version: base.version })),
          input.vector,
          filter,
        );
  const vectorMs = ms(tVec);

  const symbol = await symbolList(db, baseIds, identifierWords(input.query), filter);
  const path = await pathList(db, baseIds, pathWords(input.query), filter);

  const fused = fuse({ lexical, vector, symbol, path }, input.weights).slice(
    0,
    Math.min(150, Math.max(10, input.candidates ?? rerankCandidates(RERANK_CANDIDATES))),
  );
  const rows = await chunkRows(
    db,
    fused.map((entry) => entry.id),
  );
  const why = (ranks: Readonly<Partial<Record<ListName, number>>>) =>
    (Object.entries(ranks) as [ListName, number][]).map(([name, rank]) => `${name}#${String(rank)}`);
  let ranked: Ranked[] = fused.flatMap((entry) => {
    const row = rows.get(entry.id);
    return row === undefined ? [] : [{ row, score: entry.score, why: why(entry.ranks) }];
  });

  const tRerank = performance.now();
  let reranked = false;
  let rerankNote: string | null = null;
  if (input.rerank === false) rerankNote = 'reranking was not asked for';
  else if (ranked.length === 0) rerankNote = 'nothing to rerank';
  else if (input.rerankStage === null) rerankNote = input.rerankNote ?? 'no reranker configured';
  else {
    // Candidates of a base whose project refuses the reranker's vendor are never sent: they keep their fused order
    // after the reranked ones, and the report says so.
    const refusals = input.rerankRefusals ?? new Map<string, string>();
    const withheld = ranked.filter((entry) => refusals.has(entry.row.base_id));
    const sendable = ranked.filter((entry) => !refusals.has(entry.row.base_id));
    const withheldNote =
      withheld.length === 0
        ? null
        : `${String(withheld.length)} candidates were not sent to the reranker: ${[
            ...new Set(withheld.map((entry) => refusals.get(entry.row.base_id) ?? '')),
          ].join('; ')}`;
    const outcome =
      sendable.length === 0
        ? { ok: false as const, note: 'no candidate could be sent to the reranker' }
        : await input.rerankStage
            .rerank({
              query: input.query,
              candidates: sendable.map((entry) => ({
                contentHash: entry.row.content_hash,
                text: entry.row.index_text.slice(0, RERANK_DOC_CHARS),
              })),
              signal: input.signal ?? new AbortController().signal,
            })
            .catch((error: unknown) => ({
              ok: false as const,
              note: `the reranker failed: ${error instanceof Error ? error.message : String(error)}`,
            }));
    if (outcome.ok && outcome.results.length > 0) {
      const scored = outcome.results
        .filter((result) => sendable[result.index] !== undefined)
        .map((result) => {
          const entry = sendable[result.index] as Ranked;
          return { ...entry, score: result.score, why: [...entry.why, `rerank ${result.score.toFixed(2)}`] };
        });
      const top = scored[0]?.score ?? 0;
      const floor = Math.max(RERANK_FLOOR, RELATIVE_CUT * top);
      ranked = [...scored.filter((entry) => entry.score >= floor), ...withheld];
      reranked = true;
    } else rerankNote = outcome.ok ? 'the reranker answered nothing' : outcome.note; // the fused order stands
    if (withheldNote !== null) rerankNote = rerankNote === null ? withheldNote : `${rerankNote}; ${withheldNote}`;
  }
  const rerankMs = ms(tRerank);

  const fileIds = [...new Set(ranked.flatMap((entry) => (entry.row.file_id === null ? [] : [entry.row.file_id])))];
  const systems = new Map<string, readonly { readonly key: string; readonly role: 'home' | 'touches' }[]>();
  for (const base of bases) {
    for (const [id, list] of await systemsOfFiles(db, base.id, fileIds)) systems.set(id, list);
  }
  const { hits, truncated } = toHits(ranked, limit, systems);

  const vectorsState: KnowledgeSearchReport['vectors'] =
    input.vector === null
      ? 'off'
      : bases.every((base) => base.vectors === 'on')
        ? 'on'
        : bases.some((base) => base.vectors !== 'off')
          ? 'partial'
          : 'off';
  const otherModel =
    input.vector === null ? undefined : bases.find((base) => base.model !== null && base.model !== input.vector?.model);
  const reembedding = bases.find((base) => base.reembedding === true);
  const vectorsNote =
    input.vector === null
      ? (input.vectorNote ?? 'the query could not be embedded')
      : input.vector.model === null
        ? 'the query vector has no model: meaning was not compared'
        : reembedding !== undefined
          ? `${reembedding.name} is being re-embedded with ${reembedding.model ?? ''}: compared by words and symbols only there until it is done`
          : otherModel !== undefined
            ? `${otherModel.name}'s vectors were made with ${otherModel.model ?? ''}, the query with ${input.vector.model}: compared by words only there`
            : (bases.find((base) => base.vectorsNote !== null)?.vectorsNote ?? null);
  const newest = bases.find((base) => base.indexedAt !== null) ?? null;
  const report: KnowledgeSearchReport = {
    searched: bases.map((base) => base.name),
    scope:
      names.length === 0 && notes.length === 0
        ? null
        : {
            systems: scopeKeys,
            match,
            items: scopeFiles.length,
            note: notes.length === 0 ? null : notes.join('; ').slice(0, 500),
          },
    candidates: { lexical: lexical.length, vector: vector.length, symbol: symbol.length, path: path.length },
    reranked,
    rerankNote,
    vectors: vectorsState,
    vectorsNote,
    index: {
      headCommit: newest?.headCommit ?? null,
      indexedAt: newest?.indexedAt ?? null,
      pendingFiles: bases.reduce((sum, base) => sum + base.pendingFiles, 0),
      stale: bases.some((base) => base.stale),
    },
    truncated,
    ms: { lexical: lexicalMs, vector: vectorMs, rerank: rerankMs, total: ms(t0) },
  };
  return { hits, report };
}
