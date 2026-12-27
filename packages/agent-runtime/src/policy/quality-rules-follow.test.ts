/**
 * A test follows the behaviour change the person asked for (2026-12-09). The quality rules say so: the tests pinning the OLD behaviour are part of the
 * change, declared with `declare_test_update` and the person's words, updated to the new behaviour at least as
 * strongly, and named in the reply; stopping to report stays for a test that contradicts the request otherwise or pins
 * behaviour nobody asked to change. The rules' text keeps to its size budget (a small model reads every word).
 */
import { describe, expect, it } from 'vitest';
import { QUALITY_DEFAULTS } from '../quality/switches.ts';
import { QUALITY_RULES_MAX_CHARS, qualityPolicyText } from './working-policy.ts';

describe('the quality rules: a test follows the change the person asked for', () => {
  const text = qualityPolicyText(QUALITY_DEFAULTS) ?? '';

  it('says the old behaviour’s tests change with the asked-for change, declared, never weakened, named in the reply', () => {
    expect(text).toContain('When the person asks to change a behaviour, the tests pinning the old one change with it');
    expect(text).toContain('`declare_test_update` quoting their words');
    expect(text).toContain('at least as strongly');
    expect(text).toContain('name each in your reply (file, old → new, the words)');
    // The card stays the way for every other test change, and the stop-and-report for any other contradiction.
    expect(text).toContain('`propose_test_change`');
    expect(text).toContain(
      'or it guards behaviour not asked to change, stop and report it (which, what it expects, what was asked); never edit it to pass',
    );
  });

  it('keeps the rules within their size budget', () => {
    expect(typeof QUALITY_RULES_MAX_CHARS).toBe('number');
    expect(text.length).toBeLessThanOrEqual(QUALITY_RULES_MAX_CHARS);
  });
});
