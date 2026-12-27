import { describe, expect, it } from 'vitest';
import { CARD_FILING_TOOLS } from './tool-step.ts';

describe('CARD_FILING_TOOLS', () => {
  it('runs the deploy card tools without a tool prompt, withdrawing included', () => {
    expect(CARD_FILING_TOOLS.has('request_deploy')).toBe(true);
    expect(CARD_FILING_TOOLS.has('withdraw_deploy_request')).toBe(true);
  });
});
