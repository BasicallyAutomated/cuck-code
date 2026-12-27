/**
 * The tier refusals name the piece the parent is missing: the `reason` argument for a tier above the router's, and
 * for Frontier's session cap the cap, how many calls were used, and what to do instead.
 */
import { describe, expect, it } from 'vitest';
import { admitFrontier, requestTier, routeTask } from './tiers.ts';

const routed = routeTask({ kind: 'explore', paths: [], hotPaths: [], failures: {}, personPick: null });
const budget = {
  period: 'month',
  maxCostUsd: null,
  maxCalls: null,
  entries: ['person', 'strong-failed-twice'],
} as const;

describe('a tier above the router’s needs its reason, and the refusal says which argument', () => {
  it('names the `reason` argument and says to call again with it', () => {
    const refused = requestTier(routed, { tier: 'strong', reason: '' }, null);
    expect(refused.ok).toBe(false);
    if (refused.ok) return;
    expect(refused.reason).toContain('needs a reason');
    expect(refused.reason).toContain('`reason`');
    expect(refused.reason).toContain('call again');
  });
});

describe('the per-session Frontier cap says what it is, how much was used, and what to do instead', () => {
  it('names the fixed limit, the calls used, and the cheaper tier or the person as the way on', () => {
    const use = { sessionCalls: 3, periodCostUsd: 0, periodCalls: 0 };
    const refused = admitFrontier('person', use, budget, 3);
    expect(refused.ok).toBe(false);
    if (refused.ok) return;
    expect(refused.reason).toContain('fixed per-session limit of 3 frontier calls');
    expect(refused.reason).toContain('has used 3');
    expect(refused.reason).toContain('cheaper tier');
    expect(refused.reason).toContain('ask the person');
  });
});
