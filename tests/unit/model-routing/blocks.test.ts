/**
 * A4b.4's pure half: a chain walk, the ladder's router and its climb skip a model whose vendor is blocked (or outside
 * the organisation's AI policy) instead of failing, and say they did. The server proof drives the same predicate
 * through a real call (server/features/governance/verify-governance.test.ts).
 */
import { describe, expect, it } from 'vitest';
import {
  assignEntry,
  catalogueOf,
  climbLadder,
  DEFAULT_CHAINS,
  DEFAULT_LADDER,
  routerPrompt,
  vendorOfModel,
  walkChain,
  type LadderAssignment,
} from '@cuckcode/model-routing';

const catalogue = catalogueOf();
const NOW = '2026-11-16T12:00:00.000Z';
const coder = DEFAULT_CHAINS.find((chain) => chain.role === 'coder' && chain.featureKey === null);
const blockVendor =
  (vendor: string) =>
  (modelId: string): string | null =>
    vendorOfModel(modelId) === vendor ? `${vendor} is blocked for this project` : null;

describe('vendorOfModel', () => {
  it('names the vendor of a catalogue id', () => {
    expect(vendorOfModel('anthropic/claude-sonnet-5-5')).toBe('anthropic');
    expect(vendorOfModel('fireworks/glm-5p3')).toBe('fireworks');
    expect(vendorOfModel('bare')).toBe('bare');
  });
});

describe('walkChain with blocks', () => {
  it('skips a blocked vendor, records why, and keeps the tier', () => {
    if (coder === undefined) throw new Error('no coder chain');
    const walk = walkChain(coder.entries, catalogue, { needs: ['tools'], now: NOW, blocked: blockVendor('anthropic') });
    expect(walk).not.toBeNull();
    expect(walk?.candidates.map((c) => c.modelId)).not.toContain('anthropic/claude-sonnet-5-5');
    expect(walk?.candidates.every((c) => !c.modelId.startsWith('anthropic/'))).toBe(true);
    const said = walk?.skipped.find((hop) => hop.modelId === 'anthropic/claude-sonnet-5-5');
    expect(said?.trigger).toBe('blocked');
    expect(said?.detail).toBe('anthropic is blocked for this project');
    // A fallback never changes tier because of a block.
    expect(walk?.candidates.every((c) => c.tier === walk.tier)).toBe(true);
  });

  it('returns null (nothing usable) when every entry of the chain is blocked', () => {
    if (coder === undefined) throw new Error('no coder chain');
    const walk = walkChain(coder.entries, catalogue, { needs: ['tools'], now: NOW, blocked: () => 'all blocked' });
    expect(walk).toBeNull();
  });

  it('without blocks, the first entry is the primary (the control)', () => {
    if (coder === undefined) throw new Error('no coder chain');
    const walk = walkChain(coder.entries, catalogue, { needs: ['tools'], now: NOW });
    expect(walk?.candidates[0]?.modelId).toBe('anthropic/claude-sonnet-5-5');
  });
});

describe('the ladder with blocks', () => {
  const rule = { tier: 'standard' as const, reason: 'standard: feature in 2 files' };
  const blocked = blockVendor('anthropic');
  const onlyHaiku = (modelId: string) => (modelId === 'anthropic/claude-haiku-5-5' ? 'haiku is blocked' : null);

  it("skips the router's pick of a blocked entry and says so", () => {
    const assignment = assignEntry({
      ladder: DEFAULT_LADDER,
      catalogue,
      mode: 'on',
      router: { entryId: 'haiku-low', reason: 'a lookup' },
      agentPick: null,
      personPick: null,
      rule,
      gate: { blocked: onlyHaiku },
    });
    expect(assignment?.entryId).not.toBe('haiku-low');
    expect(assignment?.reason).toContain('haiku-low is skipped: haiku is blocked');
  });

  it('leaves blocked entries out of what the router is shown', () => {
    const prompt = routerPrompt(
      DEFAULT_LADDER,
      catalogue,
      { role: 'coder', title: 't', task: 'g', paths: [] },
      { blocked: onlyHaiku },
    );
    expect(prompt.user).not.toContain('haiku-low');
    expect(prompt.user).toContain('sonnet-medium');
  });

  it('answers no entry at all when every model on the list is blocked', () => {
    const assignment = assignEntry({
      ladder: DEFAULT_LADDER,
      catalogue,
      mode: 'on',
      router: null,
      agentPick: null,
      personPick: null,
      rule,
      gate: { blocked },
    });
    expect(assignment).toBeNull();
  });

  it('climbs past a blocked entry and names it', () => {
    const current: LadderAssignment = {
      entryId: 'haiku-low',
      index: 0,
      modelId: 'anthropic/claude-haiku-5-5',
      effort: 'low',
      tier: 'fast',
      source: 'router',
      reason: 'test',
      failures: {},
    };
    const decision = climbLadder(current, DEFAULT_LADDER, catalogue, 'verifier-failed', {
      blocked: (modelId) => (modelId === 'anthropic/claude-sonnet-5-5' ? 'sonnet is blocked' : null),
    });
    expect(decision.kind).toBe('climb');
    if (decision.kind !== 'climb') return;
    expect(decision.assignment.entryId).toBe('opus-high');
    expect(decision.assignment.reason).toContain('sonnet-medium skipped: sonnet is blocked');
  });
});
