/**
 * AI spend and its limits over HTTP (../../contract/spend.ts): the zod schemas HttpBackend validates answers with and
 * the engine validates requests with (server/features/ledger, server/features/spend-limits). Rows hold ids, counts
 * and money only: no prompt, no key.
 */
import * as z from 'zod';
import {
  SPEND_HOUR_BUCKET_MAX_DAYS,
  SPEND_REPORT_MAX_DAYS,
  SPEND_SYSTEM_KEYS,
  isSpendSystemKey,
  type SpendBilled,
  type SpendBucket,
  type SpendGroupBy,
  type SpendLimitAction,
  type SpendLimitScopeKind,
  type SpendLimitSource,
  type SpendLimitState,
  type SpendLimitWindow,
  type spendApi,
} from '../../contract/index.ts';
import { count, exactPartial, id, timestamp } from '../schemas.ts';
import type { HttpRoutesFor } from './types.ts';

const GROUP_BYS = [
  'system',
  'project',
  'session',
  'model',
  'account',
  'role',
  'feature',
] as const satisfies readonly SpendGroupBy[];
const BUCKETS = ['hour', 'day'] as const satisfies readonly SpendBucket[];
const BILLED = ['yes', 'no', 'mixed'] as const satisfies readonly SpendBilled[];
const SCOPE_KINDS = ['app', 'project', 'system', 'model', 'account'] as const satisfies readonly SpendLimitScopeKind[];
const WINDOWS = ['day', 'week', 'month'] as const satisfies readonly SpendLimitWindow[];
const ACTIONS = ['stop', 'downgrade', 'warn'] as const satisfies readonly SpendLimitAction[];
const SOURCES = ['limit', 'account-budget', 'app-policy'] as const satisfies readonly SpendLimitSource[];
const STATES = ['ok', 'warning', 'reached', 'resumed'] as const satisfies readonly SpendLimitState[];

export const spendSystemKeySchema = z.enum(SPEND_SYSTEM_KEYS);

/** The refusals' paths and messages (diagnostics for the engine's 400 answer), and the locale `Intl` is asked in. */
const ISSUE = {
  backwards: { path: ['to'], message: '`to` must be after `from`' },
  tooLong: { path: ['to'], message: 'the period is too long for its bucket' },
  zone: 'not a known time zone',
  zoneLocale: 'en-US',
  scope: { path: ['scopeId'], message: 'the app takes no scope id; every other kind needs one' },
  system: { path: ['scopeId'], message: 'not a spend system' },
  oneAmount: { path: ['amountUsd'], message: 'set exactly one of amountUsd and amountTokens' },
  patchOneAmount: { path: ['amountUsd'], message: 'a limit has exactly one amount' },
  needsTokens: { path: ['amountTokens'], message: 'clearing the dollar amount needs a token amount' },
  needsUsd: { path: ['amountUsd'], message: 'clearing the token amount needs a dollar amount' },
} as const;

/** One refusal of ISSUE as zod's custom issue. */
const issue = (which: { readonly path: readonly string[]; readonly message: string }) => ({
  code: 'custom' as const,
  path: [...which.path],
  message: which.message,
});

/** An IANA time zone the runtime knows (`Intl` refuses the rest). */
export const timeZoneSchema = z
  .string()
  .min(1)
  .max(64)
  .refine((tz) => {
    try {
      return Intl.DateTimeFormat(ISSUE.zoneLocale, { timeZone: tz }).resolvedOptions().timeZone.length > 0;
    } catch {
      return false;
    }
  }, ISSUE.zone);

/** A filter value: an id, a model id or `SPEND_NONE_KEY`. */
const filterValue = z.string().trim().min(1).max(200);

export const spendTotalsSchema = z
  .object({
    calls: count,
    failed: count,
    parked: count,
    costUsd: z.number().nonnegative().nullable(),
    equivalentUsd: z.number().nonnegative().nullable(),
    tokensIn: count,
    tokensOut: count,
    cacheRead: count,
    cacheWrite: count,
    unpricedCalls: count,
    unpricedTokens: count,
  })
  .readonly();

export const spendGroupSchema = z
  .object({ key: z.string(), label: z.string(), totals: spendTotalsSchema, billed: z.enum(BILLED) })
  .readonly();

export const spendSeriesGroupSchema = z.object({ key: z.string(), totals: spendTotalsSchema }).readonly();

export const spendSeriesPointSchema = z
  .object({ start: timestamp, groups: z.array(spendSeriesGroupSchema).readonly() })
  .readonly();

export const spendReportSchema = z
  .object({
    period: z.object({ from: timestamp, to: timestamp, tz: z.string(), bucket: z.enum(BUCKETS) }).readonly(),
    totals: spendTotalsSchema,
    groups: z.array(spendGroupSchema).readonly(),
    series: z.array(spendSeriesPointSchema).readonly(),
  })
  .readonly();

const DAY_MS = 86_400_000;

/** The query of `getSpendReport` as it arrives in a URL: a period of at most a year (a month by hour). */
export const spendReportQuerySchema = z
  .object({
    from: timestamp,
    to: timestamp,
    tz: timeZoneSchema,
    bucket: z.enum(BUCKETS),
    groupBy: z.enum(GROUP_BYS),
    ...exactPartial({
      project: filterValue,
      session: filterValue,
      system: spendSystemKeySchema,
      model: filterValue,
      account: filterValue,
    }),
  })
  .strict()
  .superRefine((query, ctx) => {
    const span = Date.parse(query.to) - Date.parse(query.from);
    if (!(span > 0)) ctx.addIssue(issue(ISSUE.backwards));
    const max = (query.bucket === 'hour' ? SPEND_HOUR_BUCKET_MAX_DAYS : SPEND_REPORT_MAX_DAYS) * DAY_MS;
    if (span > max) ctx.addIssue(issue(ISSUE.tooLong));
  })
  .readonly();

/** Dollars: positive, at most ten million. Tokens: a positive whole number. */
const usd = z.number().positive().max(10_000_000);
const tokens = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const warnPct = z.number().int().min(1).max(99);
const scopeId = z.string().trim().min(1).max(200);

export const spendLimitSchema = z
  .object({
    id,
    scopeKind: z.enum(SCOPE_KINDS),
    scopeId: z.string().nullable(),
    amountUsd: usd.nullable(),
    amountTokens: tokens.nullable(),
    window: z.enum(WINDOWS),
    action: z.enum(ACTIONS),
    warnPct,
    includeEquivalent: z.boolean(),
    enabled: z.boolean(),
    resumeUntil: timestamp.nullable(),
    source: z.enum(SOURCES),
    createdBy: id.nullable(),
    createdAt: timestamp,
    updatedAt: timestamp,
  })
  .readonly();

export const spendLimitProgressSchema = z
  .object({
    spentUsd: z.number().nonnegative(),
    spentTokens: count,
    unpricedCalls: count,
    unpricedTokens: count,
    pct: z.number().nonnegative(),
    state: z.enum(STATES),
    windowStart: timestamp,
    resetsAt: timestamp,
  })
  .readonly();

export const spendLimitWithProgressSchema = z
  .object({ limit: spendLimitSchema, progress: spendLimitProgressSchema })
  .readonly();

export const spendLimitListSchema = z.object({ limits: z.array(spendLimitWithProgressSchema).readonly() }).readonly();

/** The scope id a kind takes: none for the app, a known system key for a system, an id otherwise. */
function checkScope(
  value: { readonly scopeKind: SpendLimitScopeKind; readonly scopeId: string | null },
  ctx: z.RefinementCtx,
): void {
  if (value.scopeKind === 'app' ? value.scopeId !== null : value.scopeId === null) ctx.addIssue(issue(ISSUE.scope));
  if (value.scopeKind === 'system' && value.scopeId !== null && !isSpendSystemKey(value.scopeId))
    ctx.addIssue(issue(ISSUE.system));
}

export const spendLimitInputSchema = z
  .object({
    scopeKind: z.enum(SCOPE_KINDS),
    scopeId: scopeId.nullable(),
    ...exactPartial({
      amountUsd: usd,
      amountTokens: tokens,
      action: z.enum(ACTIONS),
      warnPct,
      includeEquivalent: z.boolean(),
      enabled: z.boolean(),
    }),
    window: z.enum(WINDOWS),
  })
  .strict()
  .superRefine((input, ctx) => {
    checkScope(input, ctx);
    if ((input.amountUsd === undefined) === (input.amountTokens === undefined)) ctx.addIssue(issue(ISSUE.oneAmount));
  })
  .readonly();

export const spendLimitPatchSchema = z
  .object(
    exactPartial({
      amountUsd: usd.nullable(),
      amountTokens: tokens.nullable(),
      window: z.enum(WINDOWS),
      action: z.enum(ACTIONS),
      warnPct,
      includeEquivalent: z.boolean(),
      enabled: z.boolean(),
    }),
  )
  .strict()
  .superRefine((patch, ctx) => {
    // Both amounts named: exactly one may be a number (switching unit); naming one alone keeps the other as it is.
    if (
      patch.amountUsd !== undefined &&
      patch.amountTokens !== undefined &&
      (patch.amountUsd === null) === (patch.amountTokens === null)
    )
      ctx.addIssue(issue(ISSUE.patchOneAmount));
    if (patch.amountUsd === null && patch.amountTokens === undefined) ctx.addIssue(issue(ISSUE.needsTokens));
    if (patch.amountTokens === null && patch.amountUsd === undefined) ctx.addIssue(issue(ISSUE.needsUsd));
  })
  .readonly();

export const spendLimitDeletedSchema = z.object({ ok: z.literal(true) }).readonly();

export const spendLimitParkSchema = z
  .object({
    limitId: id,
    scopeLabel: z.string(),
    spent: z.number().nonnegative(),
    amount: z.number().positive(),
    unit: z.enum(['usd', 'tokens']),
    window: z.enum(WINDOWS),
    resetsAt: timestamp,
  })
  .readonly();

export const spendParkedQuerySchema = z.object({ session: id }).strict().readonly();

// @gen:schemas

export const spendHttp = {
  getSpendReport: spendReportSchema,
  listSpendLimits: spendLimitListSchema,
  createSpendLimit: spendLimitSchema,
  updateSpendLimit: spendLimitSchema,
  deleteSpendLimit: spendLimitDeletedSchema,
  resumeSpendLimit: spendLimitSchema,
  getSpendParked: spendLimitParkSchema.nullable(),
  // @gen:http
} satisfies HttpRoutesFor<typeof spendApi>;
