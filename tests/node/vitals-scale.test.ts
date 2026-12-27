import { describe, expect, it } from 'vitest';
import { VITALS_LAB } from '../../config/budgets.ts';
import { budgetScale, fixedBudgetScale, median } from '../vitals/stats.ts';

describe('check:vitals calibration', () => {
  const { probeMs, maxScale } = VITALS_LAB.calibration;

  it('scales the timing budgets by the measured slowdown', () => {
    expect(budgetScale(probeMs * 1.6, probeMs, maxScale)).toBeCloseTo(1.6);
  });

  it('never tightens a budget on a fast moment, and never loosens one past the cap', () => {
    expect(budgetScale(probeMs / 2, probeMs, maxScale)).toBe(1);
    expect(budgetScale(probeMs * 10, probeMs, maxScale)).toBe(maxScale);
    expect(maxScale).toBeLessThanOrEqual(2.5);
  });

  it('VITALS_BUDGET_SCALE: unset or empty calibrates; a number ≥ 1 replaces it; anything else is an error', () => {
    expect(fixedBudgetScale(undefined)).toBeNull();
    expect(fixedBudgetScale('')).toBeNull(); // CI's unset repository variable
    expect(fixedBudgetScale('2')).toBe(2);
    expect(() => fixedBudgetScale('0.5')).toThrow(/≥ 1/);
    expect(() => fixedBudgetScale('two')).toThrow(/got 'two'/);
  });

  it('a failed probe (no number) leaves the budgets as they are', () => {
    expect(budgetScale(Number.NaN, probeMs, maxScale)).toBe(1);
    expect(budgetScale(median([]), probeMs, maxScale)).toBe(1);
  });
});
