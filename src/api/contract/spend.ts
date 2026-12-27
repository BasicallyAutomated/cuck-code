/**
 * AI spend and its limits (the Spending tab; 2026-11-25). Read-only reports over the AI cost ledger
 * (./ledger.ts; server/features/ledger/report.ts) and the limits (server/features/spend-limits).
 *
 * Money is never invented:
 *  - `costUsd` is BILLED cost: calls billed to an account. A Claude subscription's calls are not billed (a flat price)
 *    and count in `equivalentUsd`, beside it, never inside it.
 *  - A call with no known price counts in `unpricedCalls` / `unpricedTokens`, never as $0. A figure is null when the
 *    group has no priced call of its kind (an unpriced-only group answers `costUsd: null`).
 *  - Systems come from ./spend-systems.ts (`systemOf`), the same rule on the server and on screen.
 *
 * Periods are half-open (`from` ≤ at < `to`), instants in ISO form; buckets are the viewer's local hours or days in
 * `tz` (an IANA zone), so a daylight-saving day has 23 or 25 hours. Folded limits: an AI account's own budget
 * (`source: 'account-budget'`) and the app's monthly ceiling (`source: 'app-policy'`) show as limits too, but are
 * stored where they always were (accounts, the AI policy).
 */
import type { Id, IsoTimestamp } from './common.ts';
import { defineApi, endpoint, type RequestOptions } from './define.ts';
import type { SpendSystemKey } from './spend-systems.ts';

// ── The report ──────────────────────────────────────────────────────────────────────────────────────

export interface SpendTotals {
  readonly calls: number;
  /** Calls whose outcome was `failed` / `parked` (counted in `calls` too). */
  readonly failed: number;
  readonly parked: number;
  /** Billed cost of the priced billed calls; null when none is priced. */
  readonly costUsd: number | null;
  /** Subscription-equivalent cost of the priced calls that are NOT billed; null when none. */
  readonly equivalentUsd: number | null;
  readonly tokensIn: number;
  readonly tokensOut: number;
  readonly cacheRead: number;
  readonly cacheWrite: number;
  /** Calls with no price (never counted as $0) and their input + output tokens. */
  readonly unpricedCalls: number;
  readonly unpricedTokens: number;
}

export type SpendGroupBy = 'system' | 'project' | 'session' | 'model' | 'account' | 'role' | 'feature';
export type SpendBucket = 'hour' | 'day';
/** `yes`: every call of the group was billed; `no`: none was (a subscription); `mixed`: both. */
export type SpendBilled = 'yes' | 'no' | 'mixed';

/** The key of a group whose dimension is empty (no project, no session, no model, no account, no feature). */
export const SPEND_NONE_KEY = '~none';
/** The longest report period, and the longest one by hour. */
export const SPEND_REPORT_MAX_DAYS = 366;
export const SPEND_HOUR_BUCKET_MAX_DAYS = 31;

export interface SpendReportQuery {
  readonly from: IsoTimestamp;
  readonly to: IsoTimestamp;
  /** An IANA time zone (`America/Chicago`): where the buckets' hours and days start. */
  readonly tz: string;
  readonly bucket: SpendBucket;
  readonly groupBy: SpendGroupBy;
  /** Filters (all combine). A project, session, model or account of `SPEND_NONE_KEY` matches rows with none. */
  readonly project?: string;
  readonly session?: string;
  readonly system?: SpendSystemKey;
  readonly model?: string;
  readonly account?: string;
}

export interface SpendGroup {
  /**
   * The group's value: a project, session or account id, a model id, a role, a feature key, or a system key
   * (`other:<feature>` for an unmapped feature: ./spend-systems.ts › otherGroupKey). `SPEND_NONE_KEY` when empty.
   */
  readonly key: string;
  /** A project's or session's name, an account's label; the key itself where there is no name (systems: the UI names them). */
  readonly label: string;
  readonly totals: SpendTotals;
  readonly billed: SpendBilled;
}

export interface SpendSeriesGroup {
  readonly key: string;
  readonly totals: SpendTotals;
}

export interface SpendSeriesPoint {
  /** The bucket's start (a local hour or midnight in `tz`, as an instant). */
  readonly start: IsoTimestamp;
  /** The groups with any call in the bucket (an empty bucket is listed with none). */
  readonly groups: readonly SpendSeriesGroup[];
}

export interface SpendReport {
  readonly period: {
    readonly from: IsoTimestamp;
    readonly to: IsoTimestamp;
    readonly tz: string;
    readonly bucket: SpendBucket;
  };
  readonly totals: SpendTotals;
  /** Largest first: by billed cost, then equivalent cost, then tokens. */
  readonly groups: readonly SpendGroup[];
  /** Every bucket of the period, oldest first. */
  readonly series: readonly SpendSeriesPoint[];
}

// ── The limits ──────────────────────────────────────────────────────────────────────────────────────

export type SpendLimitScopeKind = 'app' | 'project' | 'system' | 'model' | 'account';
export type SpendLimitWindow = 'day' | 'week' | 'month';
/** At 100%: park the work, use a cheaper path (skip a check, the next model or account), or only warn. */
export type SpendLimitAction = 'stop' | 'downgrade' | 'warn';
/** Where a limit is stored: its own row, an AI account's budget, or the app's AI policy ceiling. */
export type SpendLimitSource = 'limit' | 'account-budget' | 'app-policy';
export type SpendLimitState = 'ok' | 'warning' | 'reached' | 'resumed';

export const SPEND_LIMIT_DEFAULT_WARN_PCT = 80;

export interface SpendLimit {
  readonly id: Id;
  readonly scopeKind: SpendLimitScopeKind;
  /** Null for `app`; a project id, a system key, a model id or an account id otherwise. */
  readonly scopeId: string | null;
  /** Exactly one of the two amounts is set: dollars (billed cost) or tokens (every call). */
  readonly amountUsd: number | null;
  readonly amountTokens: number | null;
  readonly window: SpendLimitWindow;
  readonly action: SpendLimitAction;
  /** The warning is sent once per window at this share of the amount. */
  readonly warnPct: number;
  /** A dollar limit counts subscription-equivalent cost too. */
  readonly includeEquivalent: boolean;
  readonly enabled: boolean;
  /** Set by Resume: the reached limit lets work through until then (the window's end). */
  readonly resumeUntil: IsoTimestamp | null;
  readonly source: SpendLimitSource;
  /** Null for a folded limit. */
  readonly createdBy: Id | null;
  readonly createdAt: IsoTimestamp;
  readonly updatedAt: IsoTimestamp;
}

export interface SpendLimitProgress {
  /** What the limit counts in its current window (`spentUsd` billed, plus equivalent when the limit says so). */
  readonly spentUsd: number;
  readonly spentTokens: number;
  /** Calls the dollar figure could not count (no price) and their tokens. */
  readonly unpricedCalls: number;
  readonly unpricedTokens: number;
  /** Spent over the amount, in percent (may pass 100). */
  readonly pct: number;
  readonly state: SpendLimitState;
  readonly windowStart: IsoTimestamp;
  readonly resetsAt: IsoTimestamp;
}

export interface SpendLimitWithProgress {
  readonly limit: SpendLimit;
  readonly progress: SpendLimitProgress;
}

export interface SpendLimitList {
  readonly limits: readonly SpendLimitWithProgress[];
}

export interface SpendLimitInput {
  readonly scopeKind: SpendLimitScopeKind;
  readonly scopeId: string | null;
  /** Exactly one of the two. */
  readonly amountUsd?: number;
  readonly amountTokens?: number;
  readonly window: SpendLimitWindow;
  /** Absent: `defaultActionFor(scopeKind, scopeId)`. */
  readonly action?: SpendLimitAction;
  readonly warnPct?: number;
  readonly includeEquivalent?: boolean;
  readonly enabled?: boolean;
}

/** A change; switching unit sets the new amount and nulls the other. */
export interface SpendLimitPatch {
  readonly amountUsd?: number | null;
  readonly amountTokens?: number | null;
  readonly window?: SpendLimitWindow;
  readonly action?: SpendLimitAction;
  readonly warnPct?: number;
  readonly includeEquivalent?: boolean;
  readonly enabled?: boolean;
}

export interface SpendLimitDeleted {
  readonly ok: true;
}

/** Why a session's work is parked on a limit (`ParkedError('spend-limit')`): what the session's banner shows. */
export interface SpendLimitPark {
  readonly limitId: Id;
  /** The scope in a few words (a project's name, a system key, a model id, an account's label; `app` for the app). */
  readonly scopeLabel: string;
  readonly spent: number;
  readonly amount: number;
  readonly unit: 'usd' | 'tokens';
  readonly window: SpendLimitWindow;
  readonly resetsAt: IsoTimestamp;
}

export interface SpendParkedQuery {
  readonly session: Id;
}

/** What 100% does when a limit names no action (design 2026-11-25, § Limits). */
export function defaultActionFor(scopeKind: SpendLimitScopeKind, systemKey: string | null): SpendLimitAction {
  switch (scopeKind) {
    case 'app':
    case 'project':
      return 'stop';
    case 'model':
    case 'account':
      return 'downgrade';
    case 'system':
      return defaultSystemAction(systemKey as SpendSystemKey | null);
  }
}

function defaultSystemAction(system: SpendSystemKey | null): SpendLimitAction {
  switch (system) {
    case 'auto-reviewer':
    case 'other-checks':
    case 'router':
    case 'router-legacy':
    case 'knowledge':
    case 'summaries':
    case 'supervisor':
      return 'downgrade';
    // The cost is only known after a run: a stop can only refuse the next one.
    case 'claude-code':
    case 'opencode':
    case 'codex':
      return 'warn';
    // The work itself (and anything not named): parked with an explanation, never silently degraded.
    case 'coding-agent':
    case 'chat':
    case 'memory':
    case 'imports':
    case 'evaluations':
    case 'other':
    case null:
      return 'stop';
  }
}

// @gen:types

export const spendApi = defineApi({
  endpoints: {
    getSpendReport: endpoint.get('/v1/spend/report').query<SpendReportQuery>().returns<SpendReport>(),
    listSpendLimits: endpoint.get('/v1/spend/limits').returns<SpendLimitList>(),
    createSpendLimit: endpoint.post('/v1/spend/limits').body<SpendLimitInput>().returns<SpendLimit>(),
    updateSpendLimit: endpoint.patch('/v1/spend/limits/:limitId').body<SpendLimitPatch>().returns<SpendLimit>(),
    deleteSpendLimit: endpoint.delete('/v1/spend/limits/:limitId').returns<SpendLimitDeleted>(),
    /** A reached limit lets work through until its window resets. */
    resumeSpendLimit: endpoint.post('/v1/spend/limits/:limitId/resume').returns<SpendLimit>(),
    /** The limit a session's work is parked on, or null. */
    getSpendParked: endpoint.get('/v1/spend/parked').query<SpendParkedQuery>().returns<SpendLimitPark | null>(),
    // @gen:endpoints
  },
  client: ({ request }) => ({
    getSpendReport: (query: SpendReportQuery, options?: RequestOptions) =>
      request('getSpendReport', { query }, options),
    listSpendLimits: (options?: RequestOptions) => request('listSpendLimits', {}, options),
    createSpendLimit: (body: SpendLimitInput, options?: RequestOptions) =>
      request('createSpendLimit', { body }, options),
    updateSpendLimit: (limitId: Id, body: SpendLimitPatch, options?: RequestOptions) =>
      request('updateSpendLimit', { path: { limitId }, body }, options),
    deleteSpendLimit: (limitId: Id, options?: RequestOptions) =>
      request('deleteSpendLimit', { path: { limitId } }, options),
    resumeSpendLimit: (limitId: Id, options?: RequestOptions) =>
      request('resumeSpendLimit', { path: { limitId } }, options),
    getSpendParked: (query: SpendParkedQuery, options?: RequestOptions) =>
      request('getSpendParked', { query }, options),
    // @gen:client
  }),
});
