/**
 * The eval harness (A5.40; DESIGN § 12): each configuration is a SEARCHER, a function from a question to ranked hits.
 * The harness asks every question of a gold set through it and scores the answers (./metrics.ts).
 *
 *   B0, B1              today's algorithm with and without the 2,000-file cap (./baseline.ts)
 *   B1+R                B1's top R (50) reranked by the real reranker (the eval calls the port directly: the
 *                       governed stage's cache, trail and ledger are the app's, proven in ../rerank)
 *   B1+R(ceiling)       B1's top R ordered by an ORACLE that knows the gold: what a perfect reranker could reach from
 *                       those candidates (headroom, not a reranker)
 *   CONTROL-noise       B1's top R reranked by seeded random scores: must LOSE to B1 (DESIGN's negative control)
 *   L, V, F, F+S, F+R, F+S+R, F+S+R(lines), CONTROL-shuffle   the project index's real search over a
 *                       scratch index of a clean clone (./pipeline.ts), when run-eval is given `--checkout`
 *
 * Paid calls go through a SpendMeter: the eval's spend across all runs is capped at EVAL_SPEND_CAP_USD ($10), kept
 * in the output folder's `spend.json`; a call that would pass it is refused and the configuration stops.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { RerankError, TestReranker, type RerankerPort } from '@cuckcode/memory';
import { priceCall } from '../rerank/spend.ts';
import { rankPassages, type BaselineCorpus } from './baseline.ts';
import type { AskedQuestion, GoldItem } from './gold.ts';
import { scoreQuestion, type QuestionScore, type RankedHit } from './metrics.ts';
import type { PipelineSearch } from './pipeline-types.ts';

export const EVAL_SPEND_CAP_USD = 10;
/** Candidates sent to the reranker (DESIGN § 5.4's R). */
export const RERANK_R = 50;
/** Hits kept per question (chunk recall is measured at 20). */
export const HITS_KEPT = 20;

export interface SearchOutcome {
  readonly hits: readonly RankedHit[];
  readonly ms: number;
  readonly costUsd: number;
  /** Why this answer is not what the configuration means (the reranker failed and B1's order stands, …). */
  readonly note?: string;
}

export type Searcher = (question: AskedQuestion) => Promise<SearchOutcome>;

/** A configuration that cannot run here says why instead of producing numbers. */
export class ConfigUnavailable extends Error {
  override readonly name = 'ConfigUnavailable';
}

/** The eval's spend, across runs (one file), against the cap. */
export class SpendMeter {
  readonly #file: string | null;
  #spent: number;
  readonly cap: number;
  constructor(file: string | null, cap = EVAL_SPEND_CAP_USD) {
    this.#file = file;
    this.cap = cap;
    this.#spent =
      file !== null && existsSync(file) ? ((JSON.parse(readFileSync(file, 'utf8')) as { usd?: number }).usd ?? 0) : 0;
  }
  get spent(): number {
    return this.#spent;
  }
  /** Refuses (throws ConfigUnavailable) when `estimateUsd` would pass the cap. */
  reserve(estimateUsd: number): void {
    if (this.#spent + estimateUsd > this.cap)
      throw new ConfigUnavailable(
        `the eval's spend cap ($${this.cap.toFixed(2)}) would be passed: $${this.#spent.toFixed(4)} spent; ask before raising it`,
      );
  }
  add(usd: number): void {
    this.#spent += usd;
    if (this.#file !== null) writeFileSync(this.#file, `${JSON.stringify({ usd: this.#spent }, null, 2)}\n`);
  }
}

/** Today's search over a corpus: rankPassages, no vectors, the first `limit` passages. */
export function baselineSearcher(corpus: BaselineCorpus, limit = HITS_KEPT): Searcher {
  return (question) => {
    const started = performance.now();
    const ranked = rankPassages(question.text, corpus.passages, null, limit);
    return Promise.resolve({
      hits: ranked.map((passage) => ({ path: passage.documentName, text: passage.text })),
      ms: performance.now() - started,
      costUsd: 0,
    });
  };
}

/**
 * The same searcher, asked once per question text (B1, its reranked rows and the controls share one B1 top 50:
 * `rankPassages` sorts then slices, so B1's top 20 IS the first 20 of its top 50). The ms are the first ask's.
 */
export function memoSearcher(searcher: Searcher, keep = HITS_KEPT): Searcher & { readonly wide: Searcher } {
  const seen = new Map<string, Promise<SearchOutcome>>();
  const wide: Searcher = (question) => {
    let answer = seen.get(question.text);
    if (answer === undefined) {
      answer = searcher(question);
      seen.set(question.text, answer);
    }
    return answer;
  };
  const narrow = async (question: AskedQuestion) => {
    const answer = await wide(question);
    return { ...answer, hits: answer.hits.slice(0, keep) };
  };
  return Object.assign(narrow, { wide });
}

/** What the reranker reads for a baseline passage: a header with its path, then the passage (as lane A's chunks). */
export const rerankText = (hit: RankedHit): string => `path: ${hit.path}\n${hit.text}`;

const ACCOUNT_REFUSALS = new Set([401, 402, 403, 412]);

/**
 * `base`'s top R, reordered by `reranker`. The reranker's failure on a question keeps the base order (and says so);
 * the vendor refusing the ACCOUNT stops the configuration (every later question would fail the same way).
 */
export function rerankedSearcher(
  base: Searcher,
  reranker: RerankerPort,
  meter: SpendMeter | null,
  r = RERANK_R,
): Searcher {
  return async (question) => {
    const first = await base(question);
    const candidates = first.hits.slice(0, r);
    const documents = candidates.map(rerankText);
    const chars =
      documents.reduce((n, d) => n + Math.min(d.length, reranker.maxDocChars), 0) +
      question.text.length * documents.length;
    const paid = !(reranker instanceof TestReranker);
    if (paid && meter !== null)
      meter.reserve(
        priceCall({ vendor: reranker.vendor, model: reranker.model, inputTokens: null, chars, outcome: 'ok' })
          .costUsd ?? 0,
      );
    const started = performance.now();
    try {
      const answer = await reranker.rerank({ query: question.text, documents });
      const ms = performance.now() - started;
      const cost = paid
        ? (priceCall({
            vendor: reranker.vendor,
            model: reranker.model,
            inputTokens: answer.usage?.inputTokens ?? null,
            chars,
            outcome: 'ok',
          }).costUsd ?? 0)
        : 0;
      if (paid) meter?.add(cost);
      const ordered = answer.results.map((result) => candidates[result.index]).filter((hit) => hit !== undefined);
      return {
        hits: [...ordered, ...first.hits.slice(r)].slice(0, HITS_KEPT),
        ms: first.ms + ms,
        costUsd: first.costUsd + cost,
      };
    } catch (error) {
      if (error instanceof RerankError && error.status !== null && ACCOUNT_REFUSALS.has(error.status))
        throw new ConfigUnavailable(`the reranker's vendor refused the account (HTTP ${String(error.status)})`);
      return { ...first, note: `reranker failed (${error instanceof RerankError ? error.kind : 'error'}): base order` };
    }
  };
}

/** The oracle that knows the gold: 1 for a gold file holding the gold symbol, 0.8 for a gold file, else 0. */
export function oracleReranker(items: readonly GoldItem[]): TestReranker {
  const byQuestion = new Map<string, GoldItem>();
  for (const item of items) {
    byQuestion.set(item.question, item);
    if (item.paraphrase !== undefined) byQuestion.set(item.paraphrase, item);
  }
  return new TestReranker({
    mode: 'oracle',
    id: 'test:oracle-ceiling',
    score: (query, document) => {
      const item = byQuestion.get(query);
      const path = /^path: (.*)$/m.exec(document)?.[1] ?? '';
      const gold = item?.gold.filter((target) => target.path === path) ?? [];
      if (gold.length === 0) return 0;
      return gold.some((target) => target.symbol !== undefined && document.includes(target.symbol)) ? 1 : 0.8;
    },
  });
}

export interface SystemScope {
  readonly systems: readonly string[];
  readonly match: 'any' | 'all';
}

/**
 * CONTROL-shuffle's scopes: each scoped item gets a system it does NOT name, picked deterministically (`seed`) from
 * the systems the other items of the set name. Scoping a search to the wrong system must lose what the right scope
 * finds; an item no other system can be given to keeps no scope (and is reported by the count `unscoped`).
 */
export function wrongScopes(
  items: readonly GoldItem[],
  seed = 20261123,
): { readonly scopes: ReadonlyMap<string, SystemScope>; readonly unscoped: number } {
  const all = [...new Set(items.flatMap((item) => item.scope.systems))].sort();
  const scopes = new Map<string, SystemScope>();
  let unscoped = 0;
  let state = seed >>> 0;
  const next = () => {
    state = (Math.imul(state ^ (state >>> 15), 2_246_822_507) + 0x6d2b79f5) >>> 0;
    return state;
  };
  for (const item of items) {
    if (item.scope.systems.length === 0) continue;
    const own = new Set(item.scope.systems);
    const others = all.filter((system) => !own.has(system));
    const pick = others[next() % Math.max(1, others.length)];
    if (pick === undefined) {
      unscoped += 1;
      continue;
    }
    scopes.set(item.id, { systems: [pick], match: 'any' });
  }
  return { scopes, unscoped };
}

/** Lane A's pipeline as a searcher (DESIGN § 12.1: the real `searchKnowledgeIndex` path). */
export function pipelineSearcher(
  search: PipelineSearch,
  mode: Parameters<PipelineSearch>[0]['mode'],
  scopeOf: (item: GoldItem) => SystemScope | null,
): Searcher {
  return async (question) => {
    const scope = scopeOf(question.item);
    const answer = await search({
      query: question.text,
      limit: HITS_KEPT,
      mode,
      ...(scope === null ? {} : { systems: scope.systems, match: scope.match }),
    });
    return answer;
  };
}

export interface QuestionRun {
  readonly id: string;
  readonly form: AskedQuestion['form'];
  readonly score: QuestionScore;
  readonly ms: number;
  readonly costUsd: number;
  readonly top: readonly string[];
  readonly note?: string;
}

/** Asks every question; a ConfigUnavailable stops the configuration and is returned as its reason. */
export async function runConfig(
  searcher: Searcher,
  questions: readonly AskedQuestion[],
): Promise<{ readonly rows: QuestionRun[]; readonly unavailable: string | null }> {
  const rows: QuestionRun[] = [];
  for (const question of questions) {
    try {
      const outcome = await searcher(question);
      rows.push({
        id: question.item.id,
        form: question.form,
        score: scoreQuestion(question.item, outcome.hits),
        ms: outcome.ms,
        costUsd: outcome.costUsd,
        top: outcome.hits.slice(0, 5).map((hit) => hit.path),
        ...(outcome.note === undefined ? {} : { note: outcome.note }),
      });
    } catch (error) {
      if (error instanceof ConfigUnavailable) return { rows, unavailable: error.message };
      throw error;
    }
  }
  return { rows, unavailable: null };
}
