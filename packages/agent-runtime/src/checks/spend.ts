/**
 * Spend per check kind, from the ledger's own rows (A2b.16): each check's switch shows what it MEASURABLY costs in
 * this project. Only the project's rows count. A row with no price (the ledger's `cost_gap`) is counted and NAMED:
 * a kind whose calls are all unpriced has no cost (null), never 0, and a kind with no rows at all is "not measured".
 * Pure.
 */
import { CHECK_KINDS, checkKindOfRow, type CheckKind, type LedgerRowKey } from './kinds.ts';

export interface SpendRow extends LedgerRowKey {
  readonly projectId: string | null;
  readonly costUsd: number | null;
  /** Why the cost is unknown (the model with no price), when it is. */
  readonly costGap: string | null;
  readonly outcome: 'ok' | 'failed' | 'parked';
}

export interface CheckKindSpend {
  readonly kind: CheckKind;
  /** Calls filed under the kind (failed and parked ones too: a parked call cost nothing, a failed one may have). */
  readonly calls: number;
  /** The sum of the priced calls; null when no call has a price. A floor when `unpricedCalls` > 0. */
  readonly costUsd: number | null;
  readonly unpricedCalls: number;
  /** The models (or reasons) with no price, named so a person can add one. */
  readonly unpriced: readonly string[];
  /** Average over priced calls, or null. */
  readonly costPerCallUsd: number | null;
  /** False when the project has no row for the kind yet. */
  readonly measured: boolean;
}

export function spendByKind(rows: readonly SpendRow[], projectId: string): CheckKindSpend[] {
  const groups = new Map<CheckKind, SpendRow[]>();
  for (const row of rows) {
    if (row.projectId !== projectId) continue;
    const kind = checkKindOfRow(row);
    if (kind === null) continue;
    groups.set(kind, [...(groups.get(kind) ?? []), row]);
  }
  return CHECK_KINDS.map((kind): CheckKindSpend => {
    const list = groups.get(kind) ?? [];
    const priced = list.filter((row) => row.costUsd !== null);
    // A parked call never reached a model: it is not unpriced, it is free.
    const unpricedRows = list.filter((row) => row.costUsd === null && row.outcome !== 'parked');
    const total = priced.reduce((sum, row) => sum + (row.costUsd ?? 0), 0);
    const names = [...new Set(unpricedRows.map((row) => row.costGap ?? 'unknown price'))].sort();
    return {
      kind,
      calls: list.length,
      costUsd: priced.length === 0 ? null : round(total),
      unpricedCalls: unpricedRows.length,
      unpriced: names,
      costPerCallUsd: priced.length === 0 ? null : round(total / priced.length),
      measured: list.length > 0,
    };
  });
}

const round = (value: number): number => Math.round(value * 1e6) / 1e6;
