/**
 * The limit editor's draft (./LimitDialog.tsx) and what it sends: a new limit's body (exactly one amount, the action
 * as chosen or the scope's default) or a stored limit's patch (only what changed; switching unit sets the new
 * amount and nulls the other). Pure.
 */
import {
  defaultActionFor,
  SPEND_LIMIT_DEFAULT_WARN_PCT,
  type SpendLimit,
  type SpendLimitAction,
  type SpendLimitInput,
  type SpendLimitPatch,
  type SpendLimitScopeKind,
  type SpendLimitWindow,
} from '../../api/contract/index.ts';

export type Unit = 'usd' | 'tokens';

export interface Draft {
  readonly scopeKind: SpendLimitScopeKind;
  readonly scopeId: string | null;
  readonly unit: Unit;
  readonly amount: number | null;
  readonly window: SpendLimitWindow;
  /** Null: the scope's default. */
  readonly action: SpendLimitAction | null;
  readonly warnPct: number;
  readonly includeEquivalent: boolean;
  readonly enabled: boolean;
}

export function draftOf(limit: SpendLimit | null): Draft {
  if (limit === null)
    return {
      scopeKind: 'project',
      scopeId: null,
      unit: 'usd',
      amount: null,
      window: 'week',
      action: null,
      warnPct: SPEND_LIMIT_DEFAULT_WARN_PCT,
      includeEquivalent: false,
      enabled: true,
    };
  return {
    scopeKind: limit.scopeKind,
    scopeId: limit.scopeId,
    unit: limit.amountTokens === null ? 'usd' : 'tokens',
    amount: limit.amountTokens ?? limit.amountUsd,
    window: limit.window,
    action: limit.action,
    warnPct: limit.warnPct,
    includeEquivalent: limit.includeEquivalent,
    enabled: limit.enabled,
  };
}

/** The editor's create body (exactly one amount; the action as chosen, else the scope's default). */
export function inputOf(draft: Draft, amount: number): SpendLimitInput {
  const scopeId = draft.scopeKind === 'app' ? null : draft.scopeId;
  return {
    scopeKind: draft.scopeKind,
    scopeId,
    ...(draft.unit === 'usd' ? { amountUsd: amount } : { amountTokens: amount }),
    window: draft.window,
    action: draft.action ?? defaultActionFor(draft.scopeKind, scopeId),
    warnPct: draft.warnPct,
    includeEquivalent: draft.unit === 'usd' && draft.includeEquivalent,
    enabled: draft.enabled,
  };
}

/** What changed against the stored limit; switching unit sets the new amount and nulls the other. */
export function patchOf(limit: SpendLimit, draft: Draft, amount: number): SpendLimitPatch {
  const before = draftOf(limit);
  const amountChanged = draft.unit !== before.unit || amount !== before.amount;
  return {
    ...(amountChanged
      ? draft.unit === 'usd'
        ? { amountUsd: amount, amountTokens: null }
        : { amountTokens: amount, amountUsd: null }
      : {}),
    ...(draft.window === before.window ? {} : { window: draft.window }),
    ...(draft.action === null || draft.action === before.action ? {} : { action: draft.action }),
    ...(draft.warnPct === before.warnPct ? {} : { warnPct: draft.warnPct }),
    ...(draft.includeEquivalent === before.includeEquivalent ? {} : { includeEquivalent: draft.includeEquivalent }),
    ...(draft.enabled === before.enabled ? {} : { enabled: draft.enabled }),
  };
}
