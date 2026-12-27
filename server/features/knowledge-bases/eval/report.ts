/**
 * The eval's report (A5.40; DESIGN § 12.1, § 12.3): `report.json` (every number, every question) and `report.md`
 * (per configuration, per question form, before and after, and the acceptance checks with what they could not yet
 * check). A configuration that could not run is a row that says why, never a missing row or a zero.
 */
import { aggregate, type Aggregate } from './metrics.ts';
import type { QuestionRun } from './harness.ts';
import type { IndexBuild, LedgerSpend } from './pipeline.ts';

export interface ConfigResult {
  readonly id: string;
  readonly label: string;
  /** `pending`: needs a lane not merged yet; `unavailable`: could not run here (the reason says why). */
  readonly status: 'ran' | 'partial' | 'pending' | 'unavailable';
  readonly note: string | null;
  readonly rows: readonly QuestionRun[];
}

export interface CorpusFacts {
  readonly name: string;
  readonly commit: string;
  readonly trackedFiles: number;
  readonly b0Files: number;
  readonly b0FilesLeftOutByCap: number;
  readonly b0Passages: number;
  readonly b1Files: number;
  readonly b1Passages: number;
  readonly buildMs: number;
  readonly rssMb: number;
}

export interface Check {
  readonly name: string;
  readonly state: 'pass' | 'fail' | 'pending';
  readonly detail: string;
}

export interface EvalReport {
  readonly generatedAt: string;
  readonly corpus: CorpusFacts;
  readonly vectors: string;
  readonly reranker: string;
  /** The project index the pipeline rows ran on (./pipeline.ts), when one was built. */
  readonly index?: IndexBuild & {
    readonly queryEmbedP50Ms: number;
    readonly queryEmbedP95Ms: number;
    /** Rerank calls the score cache answered none of (what a first-time question waits for), and every call. */
    readonly rerank?: {
      readonly freshCalls: number;
      readonly freshP50Ms: number;
      readonly freshP95Ms: number;
      readonly calls: number;
    };
    /** `app` mode: the scratch engine's ledger (this run's calls) and what filling the vector cache cost. */
    readonly spend?: readonly LedgerSpend[];
    readonly vectorCache?: {
      readonly hits: number;
      readonly misses: number;
      readonly paidUsd: number | null;
      readonly paidTokens: number | null;
    };
  };
  readonly spentUsd: number;
  readonly configs: readonly ConfigResult[];
  readonly checks: readonly Check[];
}

export const aggregateOf = (result: ConfigResult, form?: 'original' | 'paraphrase'): Aggregate =>
  aggregate(result.rows.filter((row) => form === undefined || row.form === form));

const ran = (configs: readonly ConfigResult[], id: string): ConfigResult | undefined =>
  configs.find((c) => c.id === id && (c.status === 'ran' || c.status === 'partial') && c.rows.length > 0);

/** The acceptance bar (DESIGN § 12.3) and the controls, each pass, fail or pending with why. */
export function checksOf(configs: readonly ConfigResult[]): Check[] {
  const checks: Check[] = [];
  const b0 = ran(configs, 'B0');
  const b1 = ran(configs, 'B1');
  const target = ran(configs, 'F+S+R');
  checks.push(
    target !== undefined && b0 !== undefined
      ? {
          name: 'F+S+R recall@10 ≥ B0 + 0.25',
          state: aggregateOf(target).recall10 >= aggregateOf(b0).recall10 + 0.25 ? 'pass' : 'fail',
          detail: `${aggregateOf(target).recall10.toFixed(3)} vs B0 ${aggregateOf(b0).recall10.toFixed(3)}`,
        }
      : { name: 'F+S+R recall@10 ≥ B0 + 0.25', state: 'pending', detail: 'not run (needs --checkout and an embedder)' },
  );
  const f = ran(configs, 'F');
  const fr = ran(configs, 'F+R');
  checks.push(
    f !== undefined && fr !== undefined
      ? {
          name: 'F+R MRR > F MRR',
          state: aggregateOf(fr).mrr > aggregateOf(f).mrr ? 'pass' : 'fail',
          detail: `${aggregateOf(fr).mrr.toFixed(3)} vs ${aggregateOf(f).mrr.toFixed(3)}`,
        }
      : {
          name: 'F+R MRR > F MRR',
          state: 'pending',
          detail: 'not run (needs --checkout, an embedder and a reranker that answers)',
        },
  );
  const br = ran(configs, 'B1+R');
  checks.push(
    br !== undefined && b1 !== undefined
      ? {
          name: 'B1+R MRR > B1 MRR (the reranker on today’s candidates)',
          state: aggregateOf(br).mrr > aggregateOf(b1).mrr ? 'pass' : 'fail',
          detail: `${aggregateOf(br).mrr.toFixed(3)} vs ${aggregateOf(b1).mrr.toFixed(3)}`,
        }
      : {
          name: 'B1+R MRR > B1 MRR (the reranker on today’s candidates)',
          state: 'pending',
          detail: configs.find((c) => c.id === 'B1+R')?.note ?? 'not run',
        },
  );
  const noise = ran(configs, 'CONTROL-noise');
  checks.push(
    noise !== undefined && b1 !== undefined
      ? {
          name: 'CONTROL-noise loses to B1 (MRR)',
          state: aggregateOf(noise).mrr < aggregateOf(b1).mrr ? 'pass' : 'fail',
          detail: `${aggregateOf(noise).mrr.toFixed(3)} vs ${aggregateOf(b1).mrr.toFixed(3)}`,
        }
      : { name: 'CONTROL-noise loses to B1 (MRR)', state: 'pending', detail: 'not run' },
  );
  const shuffle = ran(configs, 'CONTROL-shuffle');
  const shuffleName = 'CONTROL-shuffle (a wrong system scope) drops recall below F+S+R';
  checks.push(
    shuffle !== undefined && target !== undefined
      ? {
          name: shuffleName,
          state: aggregateOf(shuffle).recall10 < aggregateOf(target).recall10 ? 'pass' : 'fail',
          detail: `${aggregateOf(shuffle).recall10.toFixed(3)} vs F+S+R ${aggregateOf(target).recall10.toFixed(3)}`,
        }
      : { name: shuffleName, state: 'pending', detail: 'not run (needs --checkout, an embedder and a reranker)' },
  );
  return checks;
}

const n3 = (v: number | null): string => (v === null ? '–' : v.toFixed(3));
const ms = (v: number): string => (v >= 1000 ? `${(v / 1000).toFixed(2)} s` : `${v.toFixed(0)} ms`);

export function renderMarkdown(report: EvalReport): string {
  const c = report.corpus;
  const lines = [
    `# Knowledge eval: ${c.name} @ ${c.commit}`,
    '',
    `Generated ${report.generatedAt}. Vectors: ${report.vectors}. Reranker: ${report.reranker}. Eval spend so far: $${report.spentUsd.toFixed(4)} (cap $10).`,
    '',
    `Corpus: ${String(c.trackedFiles)} tracked files. B0 (today) indexes ${String(c.b0Files)} files / ${String(c.b0Passages)} passages and leaves ${String(c.b0FilesLeftOutByCap)} text files out by the 2,000 cap; B1 indexes ${String(c.b1Files)} files / ${String(c.b1Passages)} passages. Built in ${ms(c.buildMs)}, RSS ${String(c.rssMb)} MB.`,
    '',
    ...(report.index === undefined
      ? []
      : [
          `Project index (the pipeline rows, no cap): ${String(report.index.files)} files classified, ${String(report.index.chunks)} chunks (${String(report.index.embeddable)} embeddable, ${String(report.index.vectors)} vectors by ${report.index.embedder}), ${String(report.index.symbols)} symbols, ${String(report.index.systems)} systems. Indexed in ${ms(report.index.indexMs)} over ${String(report.index.indexRuns)} runs (longest write ${ms(report.index.longestWriteMs)}), tagged in ${ms(report.index.tagMs)}, embedded in ${ms(report.index.embedMs)}. Database ${String(report.index.dbMb)} MB (words index ${report.index.ftsMb === null ? 'not measured' : `${String(report.index.ftsMb)} MB`}, vectors ${String(report.index.vectorsMb)} MB), RSS ${String(report.index.rssMb)} MB. Query embedding p50 ${ms(report.index.queryEmbedP50Ms)} / p95 ${ms(report.index.queryEmbedP95Ms)} (not in the rows' latency). Skipped: ${JSON.stringify(report.index.skipped)}.`,
          '',
          ...(report.index.rerank === undefined
            ? []
            : [
                `Rerank calls: ${String(report.index.rerank.calls)}, ${String(report.index.rerank.freshCalls)} with no cached score: p50 ${ms(report.index.rerank.freshP50Ms)} / p95 ${ms(report.index.rerank.freshP95Ms)} (inside the rows' latency).`,
                '',
              ]),
          ...(report.index.spend === undefined
            ? []
            : [
                `Ledger (this run): ${report.index.spend.map((row) => `${row.feature} ${String(row.calls)} calls, ${String(row.inputTokens)} tokens, $${row.costUsd.toFixed(4)}`).join('; ') || 'no calls'}.${report.index.vectorCache === undefined ? '' : ` Vector cache: ${String(report.index.vectorCache.hits)} hits, ${String(report.index.vectorCache.misses)} paid; filling it cost ${report.index.vectorCache.paidUsd === null ? 'unknown' : `$${report.index.vectorCache.paidUsd.toFixed(4)} (${String(report.index.vectorCache.paidTokens)} tokens)`}.`}`,
                '',
              ]),
        ]),
    '| Config | Status | Form | Q | recall@10 | coverage@10 | MRR | symbol@10 | recall@20 | hard neg. | p50 | p95 | $ |',
    '| --- | --- | --- | --: | --: | --: | --: | --: | --: | --: | --: | --: | --: |',
  ];
  for (const config of report.configs) {
    if (config.rows.length === 0) {
      lines.push(`| ${config.id} | ${config.status} | – | 0 | – | – | – | – | – | – | – | – | – |`);
      continue;
    }
    for (const form of [undefined, 'original', 'paraphrase'] as const) {
      const a = aggregateOf(config, form);
      if (a.questions === 0) continue;
      lines.push(
        `| ${config.id} | ${config.status} | ${form ?? 'all'} | ${String(a.questions)} | ${n3(a.recall10)} | ${n3(a.coverage10)} | ${n3(a.mrr)} | ${n3(a.symbolHit10)} | ${n3(a.chunkRecall20)} | ${n3(a.hardNegative)} | ${ms(a.p50Ms)} | ${ms(a.p95Ms)} | ${a.costUsd.toFixed(4)} |`,
      );
    }
  }
  lines.push('', '## Why a row did not run', '');
  for (const config of report.configs)
    if (config.note !== null) lines.push(`- **${config.id}** (${config.label}): ${config.note}`);
  lines.push('', '## Checks', '');
  for (const check of report.checks) lines.push(`- ${check.state.toUpperCase()}: ${check.name}: ${check.detail}`);
  lines.push('');
  return lines.join('\n');
}
