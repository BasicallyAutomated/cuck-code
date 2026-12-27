/**
 * The one question every AI call asks before it is sent (../accounts/billing.ts, the knowledge indexer, the outside
 * engines): may this call run under the organisation's spend limits, and if not, what does 100% do?
 *
 *   checkSpend(app, call)   allow | warn | downgrade | stop, with the limit and what the session's banner says
 *
 * A call matches a limit by its scope: the app (every call), its project, its system (`systemOf` of the call's role
 * and feature: the same rule the Spending tab shows) and, when the call names one, its model. An AI account's own
 * budget is not checked here: billing's account choice already skips an account over its budget
 * (../accounts/billing.ts › syncBudgets) and moves to the pool's next account, as it always has.
 *
 * Of the matching limits, the strictest reached one decides (stop over downgrade over warn). A disabled limit counts
 * nothing; a resumed one lets work through until its window ends. Crossing a limit's warning share, and reaching it,
 * each write one event per window (./repo.ts › claimEvent: the claim) and send the person one notice; a stop on a
 * session's call writes the session's park (GET /v1/spend/parked reads it).
 */
import { randomUUID } from 'node:crypto';
import type { Kysely } from 'kysely';
import {
  systemOf,
  type SpendLimit,
  type SpendLimitAction,
  type SpendLimitPark,
  type SpendLimitProgress,
  type SpendLimitScopeKind,
  type SpendLimitWindow,
} from '../../../src/api/contract/index.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { claimEvent, toSpendLimit, windowOf, type SpendEventKind } from './repo.ts';
import { limitsOf, totalsFor, type SpendApp, type WindowTotals } from './totals.ts';

export interface SpendCall {
  readonly orgId: string;
  /** Who the call is for (the notice goes to them); null: background work with nobody to tell. */
  readonly userId: string | null;
  readonly projectId: string | null;
  readonly role: string | null;
  readonly featureKey: string | null;
  /** The model about to be tried: model limits are checked only with one. */
  readonly modelId?: string | null;
  /** The session the call belongs to: a stop on it writes the session's park. */
  readonly sessionId?: string | null;
}

export interface SpendCheckOptions {
  /** The scopes to check (default: app, project and system; billing checks `model` per candidate). */
  readonly scopes?: readonly SpendLimitScopeKind[];
}

export type SpendDecision =
  | { readonly kind: 'allow' }
  | {
      readonly kind: SpendLimitAction;
      readonly limit: SpendLimit;
      readonly park: SpendLimitPark;
    };

const DEFAULT_SCOPES: readonly SpendLimitScopeKind[] = ['app', 'project', 'system'];
const SEVERITY: Readonly<Record<SpendLimitAction, number>> = { warn: 1, downgrade: 2, stop: 3 };

/** How a notice reaches the person (the module sets it per app: the in-app notification center). */
export type SpendNotifier = (
  db: Kysely<CoreTables>,
  notice: { readonly userId: string; readonly orgId: string; readonly title: string; readonly body: string },
) => Promise<void>;
const notifiers = new WeakMap<object, SpendNotifier>();

export function setSpendNotifier(key: object, notifier: SpendNotifier | null): void {
  if (notifier === null) notifiers.delete(key);
  else notifiers.set(key, notifier);
}

const round2 = (value: number): number => Math.round(value * 100) / 100;
const round8 = (value: number): number => Math.round(value * 1e8) / 1e8;

/** A limit's progress in the window `now` is in, from what its scope counted there. */
export function progressOf(limit: SpendLimit, totals: WindowTotals, now: Date): SpendLimitProgress {
  const { start, end } = windowOf(limit.window, now);
  const spentUsd = totals.billedUsd + (limit.includeEquivalent ? totals.equivalentUsd : 0);
  const spent = limit.amountUsd !== null ? spentUsd : totals.tokens;
  const amount = limit.amountUsd ?? limit.amountTokens ?? 0;
  const pct = amount > 0 ? Math.round((spent / amount) * 1000) / 10 : 0;
  const resumed = limit.resumeUntil !== null && Date.parse(limit.resumeUntil) > now.getTime();
  return {
    spentUsd: round8(spentUsd),
    spentTokens: totals.tokens,
    unpricedCalls: totals.unpricedCalls,
    unpricedTokens: totals.unpricedTokens,
    pct,
    state: resumed ? 'resumed' : pct >= 100 ? 'reached' : pct >= limit.warnPct ? 'warning' : 'ok',
    windowStart: start.toISOString(),
    resetsAt: end.toISOString(),
  };
}

/** Whether a call falls in a limit's scope. */
export function callInScope(limit: Pick<SpendLimit, 'scopeKind' | 'scopeId'>, call: SpendCall): boolean {
  switch (limit.scopeKind) {
    case 'app':
      return true;
    case 'project':
      return call.projectId !== null && call.projectId === limit.scopeId;
    case 'system':
      return systemOf(call.role, call.featureKey, null) === limit.scopeId;
    case 'model':
      return call.modelId !== undefined && call.modelId !== null && call.modelId === limit.scopeId;
    case 'account':
      return false;
  }
}

const WINDOW_WORDS: Readonly<Record<SpendLimitWindow, string>> = {
  day: 'today',
  week: 'this week',
  month: 'this month',
};

/** "$20.31 of $20.00 this week" / "2,100,000 of 2,000,000 tokens today". */
export function spentWords(park: Pick<SpendLimitPark, 'spent' | 'amount' | 'unit' | 'window'>): string {
  const figure = (value: number): string =>
    park.unit === 'usd' ? `$${value.toFixed(2)}` : Math.round(value).toLocaleString('en-US');
  return `${figure(park.spent)} of ${figure(park.amount)}${park.unit === 'tokens' ? ' tokens' : ''} ${WINDOW_WORDS[park.window]}`;
}

/** The scope in a few words: a project's name, a system key, a model id, `app`. */
export async function scopeLabelOf(
  db: Kysely<CoreTables>,
  limit: Pick<SpendLimit, 'scopeKind' | 'scopeId'>,
): Promise<string> {
  if (limit.scopeKind === 'app' || limit.scopeId === null) return 'app';
  if (limit.scopeKind !== 'project') return limit.scopeId;
  const row = await db
    .$extendTables<{ code_projects: { id: string; name: string } }>()
    .selectFrom('code_projects')
    .select('name')
    .where('id', '=', limit.scopeId)
    .executeTakeFirst()
    .catch(() => undefined);
  return row?.name ?? limit.scopeId;
}

export function parkOf(limit: SpendLimit, progress: SpendLimitProgress, scopeLabel: string): SpendLimitPark {
  const usd = limit.amountUsd !== null;
  return {
    limitId: limit.id,
    scopeLabel,
    spent: usd ? round2(progress.spentUsd) : progress.spentTokens,
    amount: usd ? limit.amountUsd : (limit.amountTokens ?? 0),
    unit: usd ? 'usd' : 'tokens',
    window: limit.window,
    resetsAt: progress.resetsAt,
  };
}

const KIND_WORDS: Readonly<Record<SpendLimitScopeKind, string>> = {
  app: 'The app’s',
  project: 'The project',
  system: 'The',
  model: 'The model',
  account: 'The account',
};

async function notifyOnce(
  app: SpendApp,
  call: SpendCall,
  limit: SpendLimit,
  park: SpendLimitPark,
  kind: Extract<SpendEventKind, 'warned' | 'reached'>,
  windowStart: Date,
): Promise<void> {
  const claimed = await claimEvent(app.db, {
    id: randomUUID(),
    orgId: call.orgId,
    limitId: limit.id,
    kind,
    windowStart,
    spent: park.spent,
    amount: park.amount,
    at: app.now(),
  });
  const notifier = notifiers.get(app.key);
  if (!claimed || notifier === undefined || call.userId === null) return;
  const who = limit.scopeKind === 'app' ? 'The app’s' : `${KIND_WORDS[limit.scopeKind]} ${park.scopeLabel}`;
  const title =
    kind === 'warned' ? `${who} spend limit is at ${String(limit.warnPct)}%` : `${who} spend limit is reached`;
  const after =
    kind === 'warned'
      ? ''
      : limit.action === 'stop'
        ? ' Its work is paused.'
        : limit.action === 'downgrade'
          ? ' A cheaper path is used.'
          : '';
  await notifier(app.db, {
    userId: call.userId,
    orgId: call.orgId,
    title,
    body: `${spentWords(park)}.${after} It resets ${park.resetsAt}.`,
  }).catch(() => undefined);
}

/** Whether `call` may run under the organisation's limits (the strictest reached limit decides). */
export async function checkSpend(
  app: SpendApp,
  call: SpendCall,
  options: SpendCheckOptions = {},
): Promise<SpendDecision> {
  const scopes = options.scopes ?? DEFAULT_SCOPES;
  const rows = await limitsOf(app, call.orgId);
  const now = app.now();
  let worst: Extract<SpendDecision, { limit: SpendLimit }> | null = null;
  for (const row of rows) {
    const limit = toSpendLimit(row);
    if (!limit.enabled || !scopes.includes(limit.scopeKind) || !callInScope(limit, call)) continue;
    const totals = await totalsFor(app, limit.id, {
      orgId: call.orgId,
      scopeKind: limit.scopeKind,
      scopeId: limit.scopeId,
      window: limit.window,
    });
    const progress = progressOf(limit, totals, now);
    if (progress.state === 'ok' || progress.state === 'resumed') continue;
    const park = parkOf(limit, progress, await scopeLabelOf(app.db, limit));
    const windowStart = new Date(progress.windowStart);
    await notifyOnce(app, call, limit, park, 'warned', windowStart);
    if (progress.state !== 'reached') continue;
    await notifyOnce(app, call, limit, park, 'reached', windowStart);
    if (worst === null || SEVERITY[limit.action] > SEVERITY[worst.kind]) worst = { kind: limit.action, limit, park };
  }
  if (worst === null) return { kind: 'allow' };
  if (worst.kind === 'stop' && call.sessionId !== undefined && call.sessionId !== null)
    await claimEvent(app.db, {
      id: randomUUID(),
      orgId: call.orgId,
      limitId: worst.limit.id,
      kind: 'parked',
      windowStart: windowOf(worst.limit.window, now).start,
      sessionId: call.sessionId,
      spent: worst.park.spent,
      amount: worst.park.amount,
      at: now,
    });
  return worst;
}
