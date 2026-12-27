/**
 * Stub data for AI spend and its limits (src/api/contract/spend.ts): thirty days of sample calls before the mock
 * epoch, deterministic (a fixed pseudo-random sequence), across every system the Spending tab names. It holds:
 *  - a subscription account (Claude Code on a Claude plan): its calls are NOT billed, only their equivalent;
 *  - a model with no price (`fireworks/glm-5p3`, feature `coding`): an unpriced-only group (`costUsd: null`);
 *  - older router calls (role `fast` under the agent's feature) beside the new `router` feature;
 *  - limits in every state, a folded account budget and app ceiling, and a reached Stop limit a session is parked on.
 * The report is folded from the calls by the same fold the engine uses (src/lib/spend-fold.ts).
 */
import type {
  LedgerOutcome,
  SpendGroupBy,
  SpendLimit,
  SpendLimitList,
  SpendLimitPark,
  SpendLimitWithProgress,
  SpendReport,
  SpendReportQuery,
} from '../api/contract/index.ts';
import { foldSpendReport, slotMinutesFor, type SpendSlotRow } from '../lib/spend-fold.ts';
import { MOCK_EPOCH_MS } from './chat.mock.ts';
import { apiError } from './errors.ts';
import { MOCK_PERSON } from './person.mock.ts';
import type { MockMutationVariants, MockVariants } from './types.ts';

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const LOADING = { delayMs: 1_400 } as const;

/** One sample call (what a ledger row holds of it). */
export interface SpendMockCall {
  readonly at: number;
  readonly projectId: string | null;
  readonly sessionId: string | null;
  readonly modelId: string;
  readonly accountId: string;
  readonly role: string;
  readonly feature: string;
  readonly reportedBy: string | null;
  readonly billed: boolean;
  readonly outcome: LedgerOutcome;
  readonly tokensIn: number;
  readonly tokensOut: number;
  readonly cacheRead: number;
  readonly cacheWrite: number;
  readonly costUsd: number | null;
}

export const SPEND_MOCK_LABELS: Readonly<Record<string, string>> = {
  'cc-project-web': 'Website',
  'cc-project-api': 'API server',
  'cc-session-web-1': 'Checkout page',
  'cc-session-web-2': 'Dark mode',
  'cc-session-api-1': 'Rate limits',
  'ai-account-1': 'Precision API key',
  'ai-account-claude': 'Claude Max (subscription)',
  'ai-account-fireworks': 'Personal Fireworks',
};

/** A fixed pseudo-random sequence (mulberry32): the same calls on every load. */
function sequence(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

interface Kind {
  readonly role: string;
  readonly feature: string;
  readonly modelId: string;
  readonly perDay: number;
  /** Dollars per million tokens in and out; null: the model has no price. */
  readonly price: readonly [number, number] | null;
  readonly tokens: readonly [number, number];
  readonly account?: string;
  readonly reportedBy?: string;
  readonly billed?: boolean;
  /** Days back the kind appears from (older router calls stop when the router got its own key). */
  readonly fromDay?: number;
  readonly toDay?: number;
  readonly project?: boolean;
}

const SONNET = 'anthropic/claude-sonnet-5-5';
const HAIKU = 'anthropic/claude-haiku-5-5';
const KINDS: readonly Kind[] = [
  { role: 'coder', feature: 'agent', modelId: SONNET, perDay: 6, price: [3, 15], tokens: [14_000, 900] },
  { role: 'planner', feature: 'agent', modelId: SONNET, perDay: 1, price: [3, 15], tokens: [9_000, 1_400] },
  { role: 'fast', feature: 'router', modelId: HAIKU, perDay: 4, price: [1, 5], tokens: [1_800, 40], toDay: 12 },
  { role: 'fast', feature: 'agent', modelId: HAIKU, perDay: 4, price: [1, 5], tokens: [1_800, 40], fromDay: 13 },
  { role: 'reviewer', feature: 'reviewer', modelId: HAIKU, perDay: 3, price: [1, 5], tokens: [6_000, 500] },
  { role: 'reviewer', feature: 'ladder-review', modelId: SONNET, perDay: 1, price: [3, 15], tokens: [7_000, 600] },
  { role: 'coder', feature: 'verifier', modelId: HAIKU, perDay: 2, price: [1, 5], tokens: [3_000, 300] },
  { role: 'coder', feature: 'chat', modelId: SONNET, perDay: 2, price: [3, 15], tokens: [2_400, 700], project: false },
  {
    role: 'embedder',
    feature: 'knowledge.embed',
    modelId: 'openai-compatible/text-embedding-3-small',
    perDay: 3,
    price: [0.02, 0],
    tokens: [40_000, 0],
  },
  { role: 'summariser', feature: 'agent', modelId: HAIKU, perDay: 1, price: [1, 5], tokens: [20_000, 1_200] },
  { role: 'coder', feature: 'supervisor', modelId: HAIKU, perDay: 1, price: [1, 5], tokens: [5_000, 200] },
  {
    role: 'coder',
    feature: 'engine.claude-code',
    modelId: SONNET,
    perDay: 1,
    price: [3, 15],
    tokens: [60_000, 4_000],
    account: 'ai-account-claude',
    reportedBy: 'claude-code',
    billed: false,
  },
  {
    role: 'coder',
    feature: 'coding',
    modelId: 'fireworks/glm-5p3',
    perDay: 1,
    price: null,
    tokens: [9_000, 400],
    account: 'ai-account-fireworks',
  },
];

const PROJECTS: readonly (readonly [string, readonly string[]])[] = [
  ['cc-project-web', ['cc-session-web-1', 'cc-session-web-2']],
  ['cc-project-api', ['cc-session-api-1']],
];

function generateCalls(): SpendMockCall[] {
  const next = sequence(20_261_125);
  const calls: SpendMockCall[] = [];
  for (let day = 29; day >= 0; day -= 1) {
    for (const kind of KINDS) {
      if (kind.fromDay !== undefined && day < kind.fromDay) continue;
      if (kind.toDay !== undefined && day > kind.toDay) continue;
      for (let index = 0; index < kind.perDay; index += 1) {
        const at = MOCK_EPOCH_MS - day * DAY_MS - Math.floor(next() * 20 * HOUR_MS) - 60_000;
        const [projectId, sessions] = PROJECTS[next() < 0.65 ? 0 : 1] ?? PROJECTS[0] ?? ['', []];
        const inProject = kind.project !== false;
        const tokensIn = Math.round(kind.tokens[0] * (0.6 + next() * 0.8));
        const tokensOut = Math.round(kind.tokens[1] * (0.6 + next() * 0.8));
        const roll = next();
        const outcome: LedgerOutcome = roll < 0.03 ? 'failed' : roll < 0.05 ? 'parked' : 'ok';
        const cacheRead = kind.role === 'coder' && kind.feature === 'agent' ? Math.round(tokensIn * 0.6) : 0;
        calls.push({
          at,
          projectId: inProject ? projectId : null,
          sessionId: inProject ? (sessions[Math.floor(next() * sessions.length)] ?? null) : null,
          modelId: kind.modelId,
          accountId: kind.account ?? 'ai-account-1',
          role: kind.role,
          feature: kind.feature,
          reportedBy: kind.reportedBy ?? null,
          billed: kind.billed ?? true,
          outcome,
          tokensIn: outcome === 'ok' ? tokensIn : 0,
          tokensOut: outcome === 'ok' ? tokensOut : 0,
          cacheRead: outcome === 'ok' ? cacheRead : 0,
          cacheWrite: 0,
          costUsd:
            outcome !== 'ok' || kind.price === null
              ? null
              : Math.round(((tokensIn * kind.price[0] + tokensOut * kind.price[1]) / 1e6) * 1e6) / 1e6,
        });
      }
    }
  }
  return calls.sort((a, b) => a.at - b.at);
}

export const SPEND_MOCK_CALLS: readonly SpendMockCall[] = generateCalls();

const dimensionOf = (call: SpendMockCall, groupBy: SpendGroupBy): string | null => {
  switch (groupBy) {
    case 'project':
      return call.projectId;
    case 'session':
      return call.sessionId;
    case 'model':
      return call.modelId;
    case 'account':
      return call.accountId;
    case 'system':
    case 'role':
    case 'feature':
      return null;
  }
};

const NONE = '~none';
const filterHolds = (wanted: string | undefined, value: string | null): boolean =>
  wanted === undefined || (wanted === NONE ? value === null : value === wanted);

/** The sample calls as the slot rows the fold reads (one call per row). */
export function spendMockSlotRows(query: SpendReportQuery, calls = SPEND_MOCK_CALLS): SpendSlotRow[] {
  const from = Date.parse(query.from);
  const to = Date.parse(query.to);
  const slot = slotMinutesFor(query.from, query.to, query.tz) * 60_000;
  return calls
    .filter((call) => call.at >= from && call.at < to)
    .filter(
      (call) =>
        filterHolds(query.project, call.projectId) &&
        filterHolds(query.session, call.sessionId) &&
        filterHolds(query.model, call.modelId) &&
        filterHolds(query.account, call.accountId),
    )
    .map((call) => ({
      slotStart: Math.floor(call.at / slot) * slot,
      role: call.role,
      feature: call.feature,
      reportedBy: call.reportedBy,
      billed: call.billed,
      outcome: call.outcome,
      dimension: dimensionOf(call, query.groupBy),
      calls: 1,
      pricedCalls: call.costUsd === null ? 0 : 1,
      costUsd: call.costUsd ?? 0,
      tokensIn: call.tokensIn,
      tokensOut: call.tokensOut,
      cacheRead: call.cacheRead,
      cacheWrite: call.cacheWrite,
      unpricedTokens: call.costUsd === null ? call.tokensIn + call.tokensOut : 0,
    }));
}

/** The report of the sample calls for `query`. */
export function spendMockReport(query: SpendReportQuery, calls = SPEND_MOCK_CALLS): SpendReport {
  return foldSpendReport({
    rows: spendMockSlotRows(query, calls),
    from: query.from,
    to: query.to,
    tz: query.tz,
    bucket: query.bucket,
    groupBy: query.groupBy,
    ...(query.system === undefined ? {} : { system: query.system }),
    labelOf: (key) => SPEND_MOCK_LABELS[key],
    slotMinutes: slotMinutesFor(query.from, query.to, query.tz),
  });
}

/** The default view: the last seven days, by day and system, in UTC. */
export const SPEND_MOCK_DEFAULT_QUERY: SpendReportQuery = {
  from: new Date(MOCK_EPOCH_MS - 7 * DAY_MS).toISOString(),
  to: new Date(MOCK_EPOCH_MS).toISOString(),
  tz: 'UTC',
  bucket: 'day',
  groupBy: 'system',
};

// ── Limits ──────────────────────────────────────────────────────────────────────────────────────────

const iso = (ms: number): string => new Date(ms).toISOString();
const WEEK_START = MOCK_EPOCH_MS - 3 * DAY_MS;
const DAY_START = MOCK_EPOCH_MS - 15 * HOUR_MS;
const MONTH_START = Date.UTC(2026, 8, 1);

const limit = (
  fields: Partial<SpendLimit> & Pick<SpendLimit, 'id' | 'scopeKind' | 'window' | 'action'>,
): SpendLimit => ({
  scopeId: null,
  amountUsd: null,
  amountTokens: null,
  warnPct: 80,
  includeEquivalent: false,
  enabled: true,
  resumeUntil: null,
  source: 'limit',
  createdBy: MOCK_PERSON.id,
  createdAt: iso(MOCK_EPOCH_MS - 20 * DAY_MS),
  updatedAt: iso(MOCK_EPOCH_MS - 2 * DAY_MS),
  ...fields,
});

/** The reached Stop limit `cc-session-api-1` is parked on. */
export const SPEND_MOCK_REACHED_LIMIT = limit({
  id: 'spend-limit-api',
  scopeKind: 'project',
  scopeId: 'cc-project-api',
  amountUsd: 20,
  window: 'week',
  action: 'stop',
});

export const SPEND_MOCK_LIMITS: readonly SpendLimitWithProgress[] = [
  {
    limit: limit({
      id: 'spend-limit-app',
      scopeKind: 'app',
      amountUsd: 500,
      window: 'month',
      action: 'stop',
      source: 'app-policy',
      createdBy: null,
    }),
    progress: progress(212.4, 9_800_000, 30, 400_000, 500, MONTH_START, Date.UTC(2026, 9, 1)),
  },
  {
    limit: limit({
      id: 'spend-limit-web',
      scopeKind: 'project',
      scopeId: 'cc-project-web',
      amountUsd: 50,
      window: 'week',
      action: 'stop',
    }),
    progress: progress(42.6, 2_100_000, 4, 37_000, 50, WEEK_START, WEEK_START + 7 * DAY_MS),
  },
  {
    limit: SPEND_MOCK_REACHED_LIMIT,
    progress: progress(20.31, 980_000, 2, 18_000, 20, WEEK_START, WEEK_START + 7 * DAY_MS),
  },
  {
    limit: limit({
      id: 'spend-limit-reviewer',
      scopeKind: 'system',
      scopeId: 'auto-reviewer',
      amountUsd: 0.5,
      window: 'day',
      action: 'downgrade',
      resumeUntil: iso(DAY_START + DAY_MS),
    }),
    progress: { ...progress(0.52, 31_000, 0, 0, 0.5, DAY_START, DAY_START + DAY_MS), state: 'resumed' },
  },
  {
    limit: limit({
      id: 'spend-limit-knowledge',
      scopeKind: 'system',
      scopeId: 'knowledge',
      amountTokens: 2_000_000,
      window: 'day',
      action: 'downgrade',
    }),
    progress: progress(0, 120_000, 0, 0, 2_000_000, DAY_START, DAY_START + DAY_MS, 'tokens'),
  },
  {
    limit: limit({
      id: 'spend-limit-account',
      scopeKind: 'account',
      scopeId: 'ai-account-1',
      amountUsd: 200,
      window: 'month',
      action: 'downgrade',
      source: 'account-budget',
      createdBy: null,
    }),
    progress: progress(181, 8_900_000, 0, 0, 200, MONTH_START, Date.UTC(2026, 9, 1)),
  },
];

function progress(
  spentUsd: number,
  spentTokens: number,
  unpricedCalls: number,
  unpricedTokens: number,
  amount: number,
  windowStart: number,
  resetsAt: number,
  unit: 'usd' | 'tokens' = 'usd',
): SpendLimitWithProgress['progress'] {
  const pct = Math.round(((unit === 'usd' ? spentUsd : spentTokens) / amount) * 1000) / 10;
  return {
    spentUsd,
    spentTokens,
    unpricedCalls,
    unpricedTokens,
    pct,
    state: pct >= 100 ? 'reached' : pct >= 80 ? 'warning' : 'ok',
    windowStart: iso(windowStart),
    resetsAt: iso(resetsAt),
  };
}

/** The session parked on the reached project limit, and what its banner says. */
export const SPEND_MOCK_PARKED_SESSION = 'cc-session-api-1';
export const SPEND_MOCK_PARK: SpendLimitPark = {
  limitId: SPEND_MOCK_REACHED_LIMIT.id,
  scopeLabel: 'API server',
  spent: 20.31,
  amount: 20,
  unit: 'usd',
  window: 'week',
  resetsAt: iso(WEEK_START + 7 * DAY_MS),
};

export const SPEND_LIMIT_ERRORS = {
  noLimit: apiError('not_found', 'That limit does not exist.', 'mock-req-spend-limit', false),
};

const saveFailed = (requestId: string) => apiError('unavailable', 'The limit could not be saved.', requestId, true);

export function createSpendMocks() {
  const populated = spendMockReport(SPEND_MOCK_DEFAULT_QUERY);
  return {
    getSpendReport: {
      populated,
      empty: spendMockReport(SPEND_MOCK_DEFAULT_QUERY, []),
      error: apiError('unavailable', 'The spending report is temporarily unavailable.', 'mock-req-spend-report', true),
      loading: LOADING,
    } satisfies MockVariants<SpendReport>,
    listSpendLimits: {
      populated: { limits: SPEND_MOCK_LIMITS },
      empty: { limits: [] },
      error: apiError('unavailable', 'The limits are temporarily unavailable.', 'mock-req-spend-limits', true),
      loading: LOADING,
    } satisfies MockVariants<SpendLimitList>,
    createSpendLimit: {
      success: SPEND_MOCK_REACHED_LIMIT,
      error: saveFailed('mock-req-spend-limit-create'),
    } satisfies MockMutationVariants<SpendLimit>,
    updateSpendLimit: {
      success: SPEND_MOCK_REACHED_LIMIT,
      error: saveFailed('mock-req-spend-limit-update'),
    } satisfies MockMutationVariants<SpendLimit>,
    deleteSpendLimit: {
      success: { ok: true },
      error: apiError('unavailable', 'The limit could not be removed.', 'mock-req-spend-limit-delete', true),
    } satisfies MockMutationVariants<{ readonly ok: true }>,
    resumeSpendLimit: {
      success: { ...SPEND_MOCK_REACHED_LIMIT, resumeUntil: SPEND_MOCK_PARK.resetsAt },
      error: saveFailed('mock-req-spend-limit-resume'),
    } satisfies MockMutationVariants<SpendLimit>,
    getSpendParked: {
      populated: SPEND_MOCK_PARK,
      empty: null,
      error: apiError('unavailable', 'The parked state is temporarily unavailable.', 'mock-req-spend-parked', true),
      loading: LOADING,
    } satisfies MockVariants<SpendLimitPark | null>,
    // @gen:mock-variants
  };
}
