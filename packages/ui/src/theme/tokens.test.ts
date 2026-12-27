import { describe, expect, it } from 'vitest';
import { brand } from '#brand';
import { tokenNames } from '../../../../tools/vite-plugin-brand/tokens.ts';
import { CC_TOKENS, ccVar, isCcToken } from './tokens.ts';

describe('CC_TOKENS', () => {
  it("is the brand generator's token list under the --cc- prefix, in its order", () => {
    expect([...CC_TOKENS]).toEqual(tokenNames(brand).map((name) => `--cc-${name.slice(2)}`));
  });

  it('has no duplicates and only --cc- names', () => {
    expect(new Set(CC_TOKENS).size).toBe(CC_TOKENS.length);
    expect(CC_TOKENS.every((name) => /^--cc-[a-z0-9_-]+$/.test(name))).toBe(true);
  });

  it('recognises its own names and nothing else', () => {
    expect(isCcToken('--cc-color-bg')).toBe(true);
    expect(isCcToken('--color-bg')).toBe(false);
    expect(isCcToken('--cc-color-nope')).toBe(false);
  });

  it('writes var() with and without a fallback', () => {
    expect(ccVar('--cc-color-bg')).toBe('var(--cc-color-bg)');
    expect(ccVar('--cc-space-2', '0')).toBe('var(--cc-space-2, 0)');
  });
});
