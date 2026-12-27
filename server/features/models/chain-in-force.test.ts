/**
 * The person's own chains come before the shipped defaults, whatever the feature (./defaults.ts › chainInForce;
 * 2026-11-26: a shipped `memory` chain beat the owner's own `extractor` chain, so memory extraction stayed on
 * Fireworks after he set local Qwen for it).
 */
import { describe, expect, it } from 'vitest';
import type { Chain } from '@cuckcode/model-routing';
import { chainFor } from '@cuckcode/model-routing';
import { chainInForce } from './defaults.ts';

const chain = (role: string, featureKey: string | null, modelId: string): Chain =>
  ({ role, featureKey, entries: [{ modelId }] }) as unknown as Chain;

const own = [chain('extractor', null, 'openai/qwen3.8-27b-utility')];
const defaults = [chain('extractor', 'memory', 'fireworks/glm-5p3'), chain('extractor', null, 'fireworks/glm-5p3')];

describe('chainInForce', () => {
  it("the person's role chain beats a shipped feature chain", () => {
    expect(chainInForce({ own, defaults }, 'extractor', 'memory')?.entries[0]?.modelId).toBe(
      'openai/qwen3.8-27b-utility',
    );
  });

  it("the person's own feature chain beats their role chain", () => {
    const mine = [...own, chain('extractor', 'memory', 'anthropic/claude-haiku-5-5')];
    expect(chainInForce({ own: mine, defaults }, 'extractor', 'memory')?.entries[0]?.modelId).toBe(
      'anthropic/claude-haiku-5-5',
    );
  });

  it('with no chain of their own, the shipped feature chain applies', () => {
    expect(chainInForce({ own: [], defaults }, 'extractor', 'memory')).toBe(defaults[0]);
  });

  it('negative control: one list searched feature-first picks the shipped chain', () => {
    expect(chainFor([...own, ...defaults], 'extractor', 'memory')?.entries[0]?.modelId).toBe('fireworks/glm-5p3');
  });
});
