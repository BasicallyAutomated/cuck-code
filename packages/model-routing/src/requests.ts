/**
 * Frontier's caps (§ Choosing the model): the most expensive tier has three ways in (a person picks it, `strong`
 * failed twice, a large plan) and a budget per period, so a request for it carries why and what it may spend.
 */
import type { FrontierEntry } from './tiers.ts';

export interface FrontierBudget {
  /** The period the cap counts over. */
  readonly period: 'day' | 'week' | 'month';
  /** Spend cap in US dollars for the period (null: no cap of its own, the account's budget applies). */
  readonly maxCostUsd: number | null;
  /** Calls allowed in the period (null: no count cap). */
  readonly maxCalls: number | null;
  /** The ways in that are allowed (a project may close `large-plan`, say). */
  readonly entries: readonly FrontierEntry[];
}

/** A frontier request: which way in, and the budget it draws on. */
export interface FrontierRequest {
  readonly entry: FrontierEntry;
  readonly budget: FrontierBudget;
  readonly reason: string;
}
