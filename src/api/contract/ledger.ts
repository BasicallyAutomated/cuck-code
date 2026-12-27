/**
 * The AI cost ledger API (the per-account report on Admin › AI accounts and a project's "Billed to" detail).
 * Every model call writes one row: who paid (`accountId`), WHY that account was chosen (the pool, the position in it
 * and whether it was borrowed), every hop the call made (a fallback, a skipped capability), the tokens and the cost.
 * A model with no known price records `costUsd: null` and `costGap` naming it: never a zero. A row whose account is
 * not in the pool that applied to its work is flagged `misbilled`.
 *
 * Rows hold no prompt, no answer and no key: only ids, counts and short machine reasons.
 */
import type { Cursor, Id, IsoTimestamp } from './common.ts';
import { defineApi, endpoint, type RequestOptions } from './define.ts';
import type { AiPoolLevel } from './accounts.ts';
import type { ModelRole, ModelTier } from './models.ts';
import type { SpendSystemKey } from './spend-systems.ts';

export type LedgerHopTrigger =
  | 'error'
  | 'timeout'
  | 'rate-limit'
  | 'too-long'
  | 'circuit-open'
  | 'missing-capability'
  | 'account-unavailable'
  /** The model's vendor is blocked for the work, or outside the organisation's AI policy (A4b.1, A4b.4). */
  | 'blocked'
  /** The chain names a model its vendor no longer lists (a retired model): skipped, and said. */
  | 'not-listed';

export interface LedgerHop {
  readonly modelId: string;
  readonly accountId: Id | null;
  readonly tier: ModelTier;
  /** Why this hop was left; null on the hop that answered. */
  readonly trigger: LedgerHopTrigger | null;
  readonly detail: string | null;
  readonly at: IsoTimestamp;
}

export type LedgerOutcome = 'ok' | 'failed' | 'parked';
/** What an agent's call was for (its context); null on calls that are not an agent's (plain chat). */
export type LedgerContextKind = 'project' | 'session' | 'subagent' | 'task' | 'automationRun' | 'reviewerCheck';
/** An outside engine that reported the row's cost itself (the server never measured it). */
export type LedgerReporter = 'claude-code' | 'opencode' | 'codex';

export interface LedgerRow {
  readonly id: Id;
  readonly at: IsoTimestamp;
  readonly userId: Id;
  readonly projectId: Id | null;
  readonly accountId: Id | null;
  readonly accountLabel: string | null;
  readonly modelId: string | null;
  readonly role: ModelRole | null;
  readonly tier: ModelTier | null;
  readonly feature: string | null;
  readonly outcome: LedgerOutcome;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly costUsd: number | null;
  /** Set when `costUsd` is null: why (`no price for <model>`). */
  readonly costGap: string | null;
  readonly poolLevel: AiPoolLevel | null;
  readonly poolPosition: number | null;
  readonly borrowed: boolean;
  readonly hops: readonly LedgerHop[];
  /** The account is not in the pool that applied to this work (and the row is not a marked borrow). */
  readonly misbilled: boolean;
  /** The session the call rolls up to (a subagent's and a reviewer check's is their session's), and its task. */
  readonly sessionId: Id | null;
  readonly taskId: Id | null;
  readonly contextKind: LedgerContextKind | null;
  readonly reportedBy: LedgerReporter | null;
  /** False on a Claude subscription's call: `costUsd` is then the equivalent cost, not billed. */
  readonly billed: boolean;
  /** The part of the app that made the call (./spend-systems.ts › systemOf). */
  readonly system: SpendSystemKey;
  readonly cacheReadTokens: number;
  readonly cacheWriteTokens: number;
}

export interface LedgerQuery {
  readonly accountId?: Id;
  readonly projectId?: Id;
  /** One agent session's rows (a subagent's and a reviewer check's roll up to their session). */
  readonly sessionId?: Id;
  readonly misbilledOnly?: boolean;
  /** The Spending tab's filters (all combine; `from` ≤ at < `to`). */
  readonly system?: SpendSystemKey;
  readonly role?: ModelRole;
  readonly feature?: string;
  readonly model?: string;
  readonly from?: IsoTimestamp;
  readonly to?: IsoTimestamp;
  readonly limit: number;
  readonly before?: Cursor;
}

/** The calls matching a ledger query as a CSV file (`GET /v1/ai-ledger/export`): never more than this many rows. */
export const LEDGER_EXPORT_MAX_ROWS = 50_000;
export interface LedgerExportQuery {
  readonly format: 'csv';
  readonly accountId?: Id;
  readonly projectId?: Id;
  readonly sessionId?: Id;
  readonly system?: SpendSystemKey;
  readonly role?: ModelRole;
  readonly feature?: string;
  readonly model?: string;
  readonly from?: IsoTimestamp;
  readonly to?: IsoTimestamp;
}
/** The export's columns, in order (one row per call, newest first). */
export const LEDGER_CSV_HEADER = [
  'time',
  'project',
  'session',
  'task',
  'system',
  'role',
  'feature',
  'model',
  'account',
  'outcome',
  'billed',
  'input_tokens',
  'output_tokens',
  'cache_read_tokens',
  'cache_write_tokens',
  'cost_usd',
  'cost_gap',
] as const;
export const LEDGER_EXPORT_MIME = 'text/csv';

const CSV_SPECIAL = /[",\n\r]/;
/** A cell a spreadsheet would run as a formula (CSV injection): written with a leading `'`. */
const CSV_FORMULA = /^[=+\-@\t\r]/;

/** One call as a CSV row (the columns of LEDGER_CSV_HEADER), quoted where needed. Ids and labels are data. */
export function ledgerCsvRow(row: LedgerRow): string {
  const cells = [
    row.at,
    row.projectId ?? '',
    row.sessionId ?? '',
    row.taskId ?? '',
    row.system,
    row.role ?? '',
    row.feature ?? '',
    row.modelId ?? '',
    row.accountLabel ?? row.accountId ?? '',
    row.outcome,
    row.billed ? 'yes' : 'no',
    String(row.inputTokens),
    String(row.outputTokens),
    String(row.cacheReadTokens),
    String(row.cacheWriteTokens),
    row.costUsd === null ? '' : String(row.costUsd),
    row.costGap ?? '',
  ];
  return cells
    .map((cell) => (CSV_FORMULA.test(cell) ? `'${cell}` : cell))
    .map((cell) => (CSV_SPECIAL.test(cell) ? `"${cell.replaceAll('"', '""')}"` : cell))
    .join(',');
}

/** The whole file: the header and one row per call. */
export function ledgerCsv(rows: readonly LedgerRow[]): string {
  return [LEDGER_CSV_HEADER.join(','), ...rows.map(ledgerCsvRow)].join('\n');
}

export interface LedgerPage {
  readonly rows: readonly LedgerRow[];
  readonly nextCursor: Cursor | null;
}

export interface AccountReportProject {
  readonly projectId: Id | null;
  readonly requests: number;
  readonly costUsd: number | null;
}

export interface AccountReportRow {
  readonly accountId: Id;
  readonly label: string;
  readonly requests: number;
  readonly costUsd: number | null;
  readonly unpricedRequests: number;
  readonly borrowedRequests: number;
  /** Rows billed to this account that its work's pool did not allow. */
  readonly misbilledRequests: number;
  readonly byProject: readonly AccountReportProject[];
}

export interface AccountReport {
  readonly accounts: readonly AccountReportRow[];
  readonly generatedAt: IsoTimestamp;
}

export const ledgerApi = defineApi({
  endpoints: {
    listAiLedger: endpoint.get('/v1/ai-ledger').query<LedgerQuery>().returns<LedgerPage>(),
    getAiAccountReport: endpoint.get('/v1/ai-ledger/accounts').returns<AccountReport>(),
    /** The matching calls as CSV (LEDGER_CSV_HEADER); refused past LEDGER_EXPORT_MAX_ROWS. */
    exportAiLedger: endpoint.get('/v1/ai-ledger/export').query<LedgerExportQuery>().returns<Blob>(),
    // @gen:endpoints
  },
  client: ({ request }) => ({
    listAiLedger: (query: LedgerQuery, options?: RequestOptions) => request('listAiLedger', { query }, options),
    getAiAccountReport: (options?: RequestOptions) => request('getAiAccountReport', {}, options),
    exportAiLedger: (query: LedgerExportQuery, options?: RequestOptions) =>
      request('exportAiLedger', { query }, options),
    // @gen:client
  }),
});
