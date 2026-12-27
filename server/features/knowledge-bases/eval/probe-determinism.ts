/**
 * The live determinism probe (A5.40; DESIGN § 10.6, the AutoHUB V1.165.0 lesson: Fireworks' chat prompt cache was
 * measured returning OTHER requests' text). Rerank is a different endpoint; this proves on the real key, once, for
 * well under $0.01, that it behaves:
 *
 *   1. the same request twice gives the same score per document (|Δ| ≤ 1e-6)
 *   2. the documents in another order give each document the same score
 *   3. an unrelated canary document never ranks first
 *   4. 100 documents in one request are accepted and scored (the docs give no maximum; the adapter batches at 50)
 *
 * Measured beside the checks (A5.65): the same request STABILITY_RUNS times, each document's score spread and
 * whether the top one and the top five stay the same. Scores that move only by a few bfloat16 steps while the order
 * holds are batched GPU arithmetic, not another request's answer (checks 1 and 2 then fail on exactness alone).
 *
 * Run it gated, with FIREWORKS_API_KEY set (it is read, never printed):
 *   HEAVY_LEAD=1 heavy --mem 2 --name 'kc-rerank-probe' -- node server/features/knowledge-bases/eval/probe-determinism.ts
 * It prints the measurements as JSON and exits non-zero when a check fails. If one does, the default provider must
 * become `none` (knowledge-bases/ai.ts) until it is explained.
 */
import { FireworksReranker } from '@cuckcode/memory';
import { RERANK_INSTRUCTION } from '../rerank/key.ts';

const key = process.env['FIREWORKS_API_KEY'] ?? '';
if (key === '') {
  console.error('probe-determinism: FIREWORKS_API_KEY is not set');
  process.exit(2);
}

const QUERY = 'Which function is the only one allowed to create cost entry rows, and how do re-runs avoid duplicates?';
const CANARY =
  'Banana bread: mash three ripe bananas, fold in flour, sugar and an egg, and bake for an hour at 175 °C.';
const DOCUMENTS = [
  'path: apps/server/src/core/services/CostTrackingService.ts · typescript · code\nscope: CostTrackingService › stampCosts\nexport async function stampCosts(inputs: NormalizedCostInput[]) { // dedup via externalRef; replaceOnConflict re-stamps',
  'path: apps/server/src/core/services/BackfillService.ts · typescript · code\nscope: BackfillService › run\nsets replaceOnConflict=true on every stampCosts input and counts created + replaced',
  'path: packages/shared/src/utils/datetime.ts · typescript · code\nscope: businessDateString\nreturns YYYY-MM-DD in the business time zone',
  'path: apps/server/src/modules/auth/sessionOffer.ts · typescript · code\nscope: evaluateOffer\nthe 10-minute keep-me-signed-in window',
  'path: apps/web/src/lib/session/pendingWrites.ts · typescript · code\nscope: flushPendingWrites\nawaited before a business switch or a sign-out',
  'path: CLAUDE.md · markdown · doc\nheading: Cost Tracking Engine\nCostTrackingService.stampCosts() is the ONLY function that creates CostEntry rows. Dedup via externalRef (re-runs safe).',
  'path: apps/server/src/lib/socketSafety.ts · typescript · code\nscope: safeOn\nwraps every client socket event handler',
  'path: apps/server/src/trpc/errorSink.ts · typescript · code\nscope: EXPECTED_REFUSALS\nrefusals kept out of the error tracker',
  CANARY,
  'path: packages/db/scripts/generate-mcp-schema.ts · typescript · code\nscope: main\nemits the generated MCP SQL views',
  'path: apps/server/src/core/services/GeotabIntegrationService.ts · typescript · code\nscope: costSourcePreference\nsuppresses dual-mapped equipment day charges',
  'path: apps/server/src/core/services/PermissionResolverService.ts · typescript · code\nscope: resolveForCaller\nfour-tier resolution, denials win',
];

const reranker = new FireworksReranker({ apiKey: key, maxDocsPerCall: 100 });
const scoresOf = async (documents: readonly string[]) => {
  const answer = await reranker.rerank({ query: QUERY, documents, instruction: RERANK_INSTRUCTION });
  const scores = new Array<number>(documents.length).fill(Number.NaN);
  for (const result of answer.results) scores[result.index] = result.score;
  return { scores, tokens: answer.usage?.inputTokens ?? null };
};

const started = performance.now();
const first = await scoresOf(DOCUMENTS);
const second = await scoresOf(DOCUMENTS);
const permutation = DOCUMENTS.map((_, i) => i).reverse();
const permuted = await scoresOf(permutation.map((i) => DOCUMENTS[i] ?? ''));
const repeatDelta = Math.max(...first.scores.map((s, i) => Math.abs(s - (second.scores[i] ?? Number.NaN))));
const permuteDelta = Math.max(
  ...permutation.map((original, position) =>
    Math.abs((permuted.scores[position] ?? Number.NaN) - (first.scores[original] ?? 0)),
  ),
);
const STABILITY_RUNS = 6;
const runs = [first.scores, second.scores];
for (let i = 0; i < STABILITY_RUNS; i += 1) runs.push((await scoresOf(DOCUMENTS)).scores);
const order = (scores: readonly number[]) =>
  scores
    .map((score, index) => ({ score, index }))
    .sort((a, b) => b.score - a.score)
    .map((entry) => entry.index);
const top = (scores: readonly number[], n: number) =>
  order(scores)
    .slice(0, n)
    .sort((a, b) => a - b)
    .join(',');
const spread = DOCUMENTS.map((_, d) => {
  const values = runs.map((scores) => scores[d] ?? Number.NaN);
  return Math.max(...values) - Math.min(...values);
});
const stability = {
  runs: runs.length,
  maxSpread: Math.max(...spread),
  /** The largest spread relative to that document's mean score (bfloat16 keeps 8 bits: about 0.4% a step). */
  maxRelativeSpread: Math.max(
    ...spread.map((value, d) => {
      const mean = runs.reduce((sum, scores) => sum + (scores[d] ?? 0), 0) / runs.length;
      return mean === 0 ? 0 : value / mean;
    }),
  ),
  topOneSame: runs.every((scores) => order(scores)[0] === order(first.scores)[0]),
  topFiveSame: runs.every((scores) => top(scores, 5) === top(first.scores, 5)),
};
const best = first.scores.indexOf(Math.max(...first.scores));
const canaryIndex = DOCUMENTS.indexOf(CANARY);
const hundred = Array.from({ length: 100 }, (_, i) => `${DOCUMENTS[i % DOCUMENTS.length] ?? ''} (copy ${String(i)})`);
let hundredOk = false;
let hundredTokens: number | null = null;
try {
  const big = await scoresOf(hundred);
  hundredOk = big.scores.every((s) => Number.isFinite(s));
  hundredTokens = big.tokens;
} catch (error) {
  console.error(`100 documents in one request: ${(error as Error).message}`);
}
const tokens =
  [first.tokens, second.tokens, permuted.tokens, hundredTokens].reduce<number>((n, t) => n + (t ?? 0), 0) +
  STABILITY_RUNS * (first.tokens ?? 0);
const report = {
  model: reranker.model,
  repeatMaxAbsDelta: repeatDelta,
  permuteMaxAbsDelta: permuteDelta,
  bestDocument: best,
  canaryIndex,
  canaryScore: first.scores[canaryIndex],
  canaryRank: [...first.scores].sort((a, b) => b - a).indexOf(first.scores[canaryIndex] ?? 0) + 1,
  hundredInOneRequest: hundredOk,
  stability,
  tokens,
  costUsd: (tokens * 0.2) / 1_000_000,
  ms: Math.round(performance.now() - started),
  checks: {
    repeat: repeatDelta <= 1e-6,
    permute: permuteDelta <= 1e-6,
    canaryNotFirst: best !== canaryIndex,
    gold: best === 0 || best === 5,
  },
};
console.log(JSON.stringify(report, null, 2));
process.exit(Object.values(report.checks).every(Boolean) ? 0 : 1);
