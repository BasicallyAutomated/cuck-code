/**
 * The knowledge eval (A5.40; DESIGN § 12): a gold set's questions through every configuration, scored, written as
 * report.json and report.md. Read-only on the repository (a tree at the pinned commit, ./git-tree.ts); writes only
 * under `--out` (default $CLAUDE_SCRATCH/knowledge-eval, else the OS temp folder). Run it gated:
 *
 *   HEAVY_LEAD=1 heavy --mem 12 --name 'knowledge-eval' -- node server/features/knowledge-bases/eval/run-eval.ts \
 *     --repo /home/alex/Sampleshop --set sampleshop [--configs B0,B1,B1+R,B1+R(ceiling),CONTROL-noise] \
 *     [--reranker fireworks|voyage|cohere|none] [--out <dir>] \
 *     [--checkout <a clean clone at the commit>] [--embedder-url <OpenAI-compatible base> --embedder-model <m>] \
 *     [--rerank-url <a Fireworks-shaped /rerank base> --rerank-model <m>]
 *
 * `--checkout` builds the project index of that clone through the real index runs, tagging and embedding
 * (./pipeline.ts) and runs the L … CONTROL-shuffle rows on it. `--embedder-url` names the embedder (any
 * OpenAI-compatible API: a local server, or the vendor's; MEMORY_EMBEDDINGS_KEY its key, `local` when it takes
 * none); without one the vector rows say so. `--rerank-url` points the Fireworks adapter at another server of the same
 * shape (a local stand-in when the account cannot be used); it then serves B1+R and the +R rows.
 *
 * The reranker's key is read from the environment (FIREWORKS_API_KEY, VOYAGE_API_KEY, COHERE_API_KEY), never printed.
 * Paid calls count against the eval's $10 cap across runs (`<out>/spend.json`).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import {
  ApiEmbedder,
  CohereCompatibleReranker,
  FireworksReranker,
  TestReranker,
  VoyageReranker,
  type RerankerPort,
} from '@cuckcode/memory';
import { baselineCorpus, TODAY_LIMITS, type BaselineCorpus } from './baseline.ts';
import { loadGold, questionsOf } from './gold.ts';
import { resolveCommit, treeAt } from './git-tree.ts';
import {
  baselineSearcher,
  memoSearcher,
  oracleReranker,
  pipelineSearcher,
  RERANK_R,
  rerankedSearcher,
  wrongScopes,
  runConfig,
  SpendMeter,
  type Searcher,
} from './harness.ts';
import { buildEvalIndex, type AppAI, type EvalIndex } from './pipeline.ts';
import { openVectorCache, type VectorCache } from './vector-cache.ts';
import { PIPELINE_PENDING, type PipelineRequest } from './pipeline-types.ts';
import { checksOf, renderMarkdown, type ConfigResult, type EvalReport } from './report.ts';
import { percentile } from './metrics.ts';
import { goldProblems } from './verify-gold.ts';

const ALL = [
  'B0',
  'B1',
  'B1+R',
  'B1+R(ceiling)',
  'CONTROL-noise',
  'L',
  'V',
  'F',
  'F+S',
  'F+R',
  'F+S+R',
  'F+S+R(lines)',
  'CONTROL-shuffle',
] as const;
type ConfigId = (typeof ALL)[number];

const LABELS: Readonly<Record<ConfigId, string>> = {
  B0: 'today: rankPassages, docs first, 256 KB, the 2,000-file cap',
  B1: "today's algorithm, no file cap",
  'B1+R': `B1's top ${String(RERANK_R)} reranked by the real reranker`,
  'B1+R(ceiling)': `B1's top ${String(RERANK_R)} ordered by an oracle that knows the gold (headroom)`,
  'CONTROL-noise': `B1's top ${String(RERANK_R)} reranked by seeded random scores (must lose)`,
  L: 'FTS5 lexical only',
  V: 'vector only',
  F: 'lexical + vector + symbol + path, RRF',
  'F+S': "F with the question's system scope",
  'F+R': 'F reranked',
  'F+S+R': 'the target',
  'F+S+R(lines)': "the target with lane A's lines chunker instead of tree-sitter",
  'CONTROL-shuffle': 'F+S+R with each scope replaced by a wrong system (must drop)',
};

const PIPELINE_MODES: Partial<Record<ConfigId, PipelineRequest['mode']>> = {
  L: 'lexical',
  V: 'vector',
  F: 'fused',
  'F+S': 'fused',
  'F+R': 'fused+rerank',
  'F+S+R': 'fused+rerank',
  'F+S+R(lines)': 'fused+rerank+lines',
  'CONTROL-shuffle': 'fused+rerank',
};

function rerankerFrom(
  name: string,
  local: { readonly url: string; readonly model: string } | null,
): { readonly port: RerankerPort | null; readonly label: string } {
  const env = process.env;
  if (local !== null)
    return {
      port: new FireworksReranker({
        apiKey: 'local',
        baseUrl: local.url,
        model: local.model,
        vendor: 'local',
        timeoutMs: 600_000,
      }),
      label: `${local.model} behind a Fireworks-shaped stand-in at ${local.url} (not the production 8B)`,
    };
  if (name === 'fireworks' && (env['FIREWORKS_API_KEY'] ?? '') !== '')
    return {
      port: new FireworksReranker({ apiKey: env['FIREWORKS_API_KEY'] ?? '' }),
      label: 'Fireworks qwen3-reranker-8b',
    };
  if (name === 'voyage' && (env['VOYAGE_API_KEY'] ?? '') !== '')
    return { port: new VoyageReranker({ apiKey: env['VOYAGE_API_KEY'] ?? '' }), label: 'Voyage rerank-2.5' };
  if (name === 'cohere' && (env['COHERE_API_KEY'] ?? '') !== '')
    return {
      port: new CohereCompatibleReranker({ apiKey: env['COHERE_API_KEY'] ?? '' }),
      label: 'Cohere rerank-v5.0-pro',
    };
  return { port: null, label: name === 'none' ? 'none (asked)' : `none (no key for ${name})` };
}

const { values } = parseArgs({
  options: {
    repo: { type: 'string' },
    set: { type: 'string' },
    configs: { type: 'string', default: 'B0,B1,B1+R,B1+R(ceiling),CONTROL-noise' },
    reranker: { type: 'string', default: 'fireworks' },
    out: { type: 'string' },
    checkout: { type: 'string' },
    'embedder-url': { type: 'string' },
    'embedder-model': { type: 'string' },
    'embedder-dims': { type: 'string', default: '768' },
    'rerank-url': { type: 'string' },
    'rerank-model': { type: 'string' },
    ai: { type: 'string', default: 'eval' },
  },
});
const repo = values.repo ?? '';
const set = loadGold(values.set ?? '');
const problems = goldProblems(repo, set);
if (problems.length > 0) {
  console.error(`run-eval: the gold set is stale at ${set.commit}:\n  ${problems.join('\n  ')}`);
  process.exit(1);
}
const commit = resolveCommit(repo, set.commit);
const wanted = values.configs.split(',').filter((id): id is ConfigId => (ALL as readonly string[]).includes(id));
const outRoot = values.out ?? path.join(process.env['CLAUDE_SCRATCH'] ?? tmpdir(), 'knowledge-eval');
const out = path.join(outRoot, `${set.repo}-${set.commit}`);
mkdirSync(out, { recursive: true });
const meter = new SpendMeter(path.join(outRoot, 'spend.json'));
const reranker = rerankerFrom(
  values.reranker,
  values['rerank-url'] === undefined
    ? null
    : { url: values['rerank-url'], model: values['rerank-model'] ?? 'qwen3-reranker' },
);
const questions = questionsOf(set);

const built = performance.now();
const tree = treeAt(repo, commit);
const b0 = await baselineCorpus(repo, tree, TODAY_LIMITS);
const b1Corpus = await baselineCorpus(repo, tree, {
  maxFiles: Number.MAX_SAFE_INTEGER,
  maxFileBytes: TODAY_LIMITS.maxFileBytes,
});
const buildMs = performance.now() - built;
const corpora: Readonly<Record<'B0' | 'B1', BaselineCorpus>> = { B0: b0, B1: b1Corpus };
console.log(
  `run-eval ${set.repo}@${set.commit}: ${String(tree.length)} files; B0 ${String(b0.passages.length)} passages, B1 ${String(b1Corpus.passages.length)}; ${String(questions.length)} questions`,
);

const embedder =
  values['embedder-url'] === undefined
    ? null
    : new ApiEmbedder({
        baseUrl: values['embedder-url'],
        apiKey: process.env['MEMORY_EMBEDDINGS_KEY'] ?? 'local',
        model: values['embedder-model'] ?? 'text-embedding-3-small',
        dimensions: Number(values['embedder-dims']),
      });
// `--ai app`: the index rows use the embedder and reranker the APP picks from FIREWORKS_API_KEY (the production pair:
// Fireworks qwen3-embedding-8b at 768 dimensions and qwen3-reranker-8b), governed and ledgered; vectors are cached by
// content in <out>/vector-cache.sqlite so each repository is embedded once.
let cache: VectorCache | null = null;
let app: AppAI | undefined;
if (values.ai === 'app') {
  const key = process.env['FIREWORKS_API_KEY'] ?? '';
  if (key === '') {
    console.error('run-eval: --ai app needs FIREWORKS_API_KEY');
    process.exit(1);
  }
  cache = openVectorCache(path.join(outRoot, 'vector-cache.sqlite'));
  app = { env: { FIREWORKS_API_KEY: key }, cache };
}
let index: EvalIndex | null = null;
if (values.checkout !== undefined && wanted.some((id) => PIPELINE_MODES[id] !== undefined)) {
  index = await buildEvalIndex({
    dir: values.checkout,
    commit,
    name: set.repo,
    embedder,
    reranker: reranker.port,
    rerankerNote: `no reranker: ${reranker.label}`,
    ...(app === undefined ? {} : { app }),
    log: (line) => {
      console.log(`  index: ${line}`);
    },
  });
  console.log(`  index: ${JSON.stringify(index.build)}`);
}
const pipeline = index?.search ?? null;
const results: ConfigResult[] = [];
const b1 = memoSearcher(baselineSearcher(corpora.B1, RERANK_R));
const b1Wide = b1.wide;
for (const id of wanted) {
  let searcher: Searcher | null = null;
  let note: string | null = null;
  if (id === 'B0') searcher = baselineSearcher(corpora.B0);
  else if (id === 'B1') searcher = b1;
  else if (id === 'B1+R') {
    if (reranker.port === null) note = `no reranker: ${reranker.label}`;
    else searcher = rerankedSearcher(b1Wide, reranker.port, meter);
  } else if (id === 'B1+R(ceiling)') searcher = rerankedSearcher(b1Wide, oracleReranker(set.items), null);
  else if (id === 'CONTROL-noise')
    searcher = rerankedSearcher(b1Wide, new TestReranker({ mode: 'noise', seed: 20261123, id: 'test:noise' }), null);
  else {
    const mode = PIPELINE_MODES[id];
    if (pipeline === null || mode === undefined) note = PIPELINE_PENDING;
    else if (id === 'CONTROL-shuffle') {
      // The negative control: every scoped item asked under a system it does not name (a seeded pick).
      const wrong = wrongScopes(set.items);
      searcher = pipelineSearcher(pipeline, mode, (item) => wrong.scopes.get(item.id) ?? null);
    } else
      searcher = pipelineSearcher(pipeline, mode, (item) =>
        (id === 'F+S' || id === 'F+S+R' || id === 'F+S+R(lines)') && item.scope.systems.length > 0 ? item.scope : null,
      );
  }
  if (searcher === null) {
    results.push({
      id,
      label: LABELS[id],
      status: note === PIPELINE_PENDING ? 'pending' : 'unavailable',
      note,
      rows: [],
    });
    console.log(`  ${id}: ${note ?? ''}`);
    continue;
  }
  const started = performance.now();
  const run = await runConfig(searcher, questions);
  const status = run.unavailable === null ? 'ran' : run.rows.length === 0 ? 'unavailable' : 'partial';
  results.push({ id, label: LABELS[id], status, note: run.unavailable, rows: run.rows });
  console.log(
    `  ${id}: ${status}${run.unavailable === null ? '' : ` (${run.unavailable})`} in ${String(Math.round(performance.now() - started))} ms`,
  );
}

const spend = app === undefined || index === null ? undefined : await index.spend();
if (cache !== null && spend !== undefined) {
  const paid = spend.find((row) => row.feature === 'knowledge.embed');
  if (paid !== undefined && paid.inputTokens > 0)
    cache.recordPaid(set.repo, index?.build.embedder ?? '', paid.costUsd, paid.inputTokens);
}
const fresh = (index?.rerankCalls ?? []).filter((call) => call.cached === 0).map((call) => call.ms);
const report: EvalReport = {
  generatedAt: new Date().toISOString(),
  corpus: {
    name: set.repo,
    commit: set.commit,
    trackedFiles: tree.length,
    b0Files: b0.files,
    b0FilesLeftOutByCap: b0.filesSkippedByCap,
    b0Passages: b0.passages.length,
    b1Files: b1Corpus.files,
    b1Passages: b1Corpus.passages.length,
    buildMs: Math.round(buildMs),
    rssMb: Math.round(process.memoryUsage().rss / 1_048_576),
  },
  vectors:
    app !== undefined && index !== null
      ? `B0/B1 by words only; the pipeline rows embed with the app's pick, ${index.build.embedder}`
      : embedder === null
        ? 'off (B0/B1 rank by words only here; no embedder for the pipeline rows)'
        : `B0/B1 by words only; the pipeline rows embed with ${embedder.model} (${String(embedder.dimensions)} dims)`,
  ...(index === null
    ? {}
    : {
        index: {
          ...index.build,
          queryEmbedP50Ms: Math.round(percentile(index.embedMs, 50)),
          queryEmbedP95Ms: Math.round(percentile(index.embedMs, 95)),
          ...(index.rerankCalls.length === 0
            ? {}
            : {
                rerank: {
                  calls: index.rerankCalls.length,
                  freshCalls: fresh.length,
                  freshP50Ms: Math.round(percentile(fresh, 50)),
                  freshP95Ms: Math.round(percentile(fresh, 95)),
                },
              }),
          ...(spend === undefined ? {} : { spend }),
          ...(cache === null
            ? {}
            : {
                vectorCache: {
                  hits: cache.stats.hits,
                  misses: cache.stats.misses,
                  paidUsd: cache.paid(set.repo, index.build.embedder)?.usd ?? null,
                  paidTokens: cache.paid(set.repo, index.build.embedder)?.tokens ?? null,
                },
              }),
        },
      }),
  reranker: app === undefined ? reranker.label : `the app's pick (from FIREWORKS_API_KEY); B1+R: ${reranker.label}`,
  spentUsd: meter.spent,
  configs: results,
  checks: checksOf(results),
};
writeFileSync(path.join(out, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
writeFileSync(path.join(out, 'report.md'), renderMarkdown(report));
console.log(`run-eval: wrote ${path.join(out, 'report.md')}`);
await index?.close();
cache?.close();
