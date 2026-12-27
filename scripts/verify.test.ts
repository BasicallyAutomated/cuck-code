import { describe, expect, it } from 'vitest';
import {
  BUSY_SHARE,
  MIN_VITEST_WORKERS,
  MIN_WORKERS,
  planCopies,
  planVitestWorkers,
  planWorkers,
  pool,
} from './lib/load.ts';
import { STEPS } from './verify.ts';

describe('verify: Playwright workers follow the load', () => {
  it('leaves Playwright alone on a quiet machine', () => {
    expect(planWorkers({ load: 4, cores: 48 })).toEqual({ workers: null, notice: null });
    expect(planWorkers({ load: 48 * BUSY_SHARE - 0.1, cores: 48 })).toEqual({ workers: null, notice: null });
  });

  it('caps the workers at half of what the other load leaves idle, and says so in one line', () => {
    const plan = planWorkers({ load: 30, cores: 48 });
    expect(plan.workers).toBe(9);
    expect(plan.notice).toMatch(/load 30\.0 on 48 cores/);
    expect(plan.notice).toMatch(/9 workers instead of 24/);
    expect(plan.notice).toMatch(/Budgets are unchanged/);
    expect(plan.notice).toMatch(/PW_WORKERS=<n> pnpm verify/);
    expect(plan.notice?.includes('\n')).toBe(false);
  });

  it('never goes below the floor, even when the machine is overloaded', () => {
    expect(planWorkers({ load: 90, cores: 48 }).workers).toBe(MIN_WORKERS);
  });

  it('never raises the count above Playwright’s default (small machines)', () => {
    // 4 cores, load 2: half of the idle 2 is 1, the floor is 2, the default is 2: nothing to cap.
    expect(planWorkers({ load: 2, cores: 4 })).toEqual({ workers: null, notice: null });
  });

  it('an explicit PW_WORKERS or CI wins', () => {
    expect(planWorkers({ load: 40, cores: 48, requested: '25%' })).toEqual({ workers: null, notice: null });
    expect(planWorkers({ load: 40, cores: 48, ci: true })).toEqual({ workers: null, notice: null });
    expect(planWorkers({ load: 40, cores: 48, requested: '' }).workers).toBe(4);
  });

  it('adapts the Playwright e2e steps only (the vitals spec runs one worker and calibrates its own budgets)', () => {
    expect(STEPS.filter((step) => step.playwright === true).map((step) => step.name)).toEqual(['e2e', 'check:rebrand']);
  });
});

describe('verify: vitest workers follow the load', () => {
  it('leaves vitest alone on a quiet machine, and caps it to the idle cores on a busy one', () => {
    expect(planVitestWorkers({ load: 4, cores: 48 })).toEqual({ workers: null, notice: null });
    const plan = planVitestWorkers({ load: 30, cores: 48 });
    expect(plan.workers).toBe(18);
    expect(plan.notice).toMatch(/vitest runs 18 workers instead of 47/);
    expect(planVitestWorkers({ load: 60, cores: 48 }).workers).toBe(MIN_VITEST_WORKERS);
  });

  it('an explicit VITEST_MAX_WORKERS wins, CI is left alone, and only the vitest steps adapt', () => {
    expect(planVitestWorkers({ load: 1, cores: 48, requested: '6' }).workers).toBe(6);
    expect(planVitestWorkers({ load: 40, cores: 48, ci: true }).workers).toBeNull();
    expect(STEPS.filter((step) => step.vitest === true).map((step) => step.name)).toEqual([
      'test',
      'test:browser:chromium',
    ]);
  });
});

describe('check:generators: removal copies follow the load', () => {
  it('runs every copy at once on a quiet machine, as many as the idle cores hold on a busy one', () => {
    expect(planCopies({ load: 4, cores: 48 }, 6, 6)).toEqual({ workers: null, notice: null });
    const plan = planCopies({ load: 30, cores: 48 }, 6, 6);
    expect(plan.workers).toBe(3);
    expect(plan.notice).toMatch(/^check:generators: the machine is busy \(load 30\.0 on 48 cores, 63%\)/);
    expect(plan.notice).toMatch(/3 of its 6 copies run at a time/);
    expect(plan.notice).toMatch(/GEN_COPIES=<n> pnpm check:generators/);
    expect(plan.notice?.includes('\n')).toBe(false);
    expect(planCopies({ load: 60, cores: 48 }, 6, 6).workers).toBe(1);
  });

  it('an explicit GEN_COPIES wins, and CI is left alone', () => {
    expect(planCopies({ load: 1, cores: 48, requested: '2' }, 6, 6).workers).toBe(2);
    expect(planCopies({ load: 40, cores: 48, ci: true }, 6, 6).workers).toBeNull();
  });

  it('the vitest notice names the gate it comes from', () => {
    expect(planVitestWorkers({ load: 30, cores: 48, gate: 'check:generators' }).notice).toMatch(
      /^check:generators: .*pnpm check:generators$/,
    );
  });

  it('pool runs at most `limit` tasks at once and keeps the results in task order', async () => {
    let running = 0;
    let most = 0;
    const task = (value: number, ms: number) => async () => {
      running += 1;
      most = Math.max(most, running);
      await new Promise((resolve) => setTimeout(resolve, ms));
      running -= 1;
      return value;
    };
    expect(await pool([task(1, 20), task(2, 1), task(3, 5), task(4, 1)], 2)).toEqual([1, 2, 3, 4]);
    expect(most).toBe(2);
  });
});
