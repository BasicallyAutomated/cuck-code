/** The affiliation rule: it catches a planted claim, and leaves the plain "runs Claude Code" wording alone. */
import { describe, expect, it } from 'vitest';
import { findAffiliationClaims } from './brand-affiliation.ts';

const rules = (text: string): string[] => findAffiliationClaims(text).map((found) => found.rule);

describe('findAffiliationClaims', () => {
  it('allows plain statements of what the product runs', () => {
    expect(rules('This app runs Claude Code in a sandbox.')).toEqual([]);
    expect(rules('Pick a Claude model, or any other vendor’s.')).toEqual([]);
    expect(rules('Sign in with your Anthropic account to use your plan.')).toEqual([]);
  });

  it('catches an official or endorsed claim, either way round', () => {
    expect(rules('The official Claude Code app')).not.toEqual([]);
    expect(rules('Certified by Anthropic')).not.toEqual([]);
    expect(rules('Claude Code is our official partner')).not.toEqual([]);
  });

  it('catches made-by and powered-by wording', () => {
    expect(rules('Powered by Claude Code')).not.toEqual([]);
    expect(rules('An IDE from Anthropic')).not.toEqual([]);
    expect(rules('Built by Anthropic')).not.toEqual([]);
  });

  it('catches a logo reference, the mascot name and block-character art', () => {
    expect(rules('Use the Claude Code logo here')).not.toEqual([]);
    expect(rules('Say hi to Clawd')).not.toEqual([]);
    expect(rules(' ▐▛███▜▌\n▝▜█████▛▘')).not.toEqual([]);
  });

  it('reports the line of a planted string', () => {
    expect(findAffiliationClaims('ok\nfine\nOfficial Claude Code build')[0]?.line).toBe(3);
  });
});
