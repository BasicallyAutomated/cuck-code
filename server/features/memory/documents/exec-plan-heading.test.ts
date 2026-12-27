import { describe, expect, it } from 'vitest';
import { handoffRefusal, hasProgress, sectionsOf } from './exec-plan.ts';

describe('exec plan headings', () => {
  it('accepts a Progress heading that carries a timestamp', () => {
    expect(hasProgress('## Progress (2026-12-07 01:25 UTC)\n- done')).toBe(true);
    expect(handoffRefusal('## Progress: 2026-12-07\n- done')).toBeNull();
    expect(handoffRefusal('## Progress - 2026-12-07\n- done')).toBeNull();
  });
  it('does not take a different word that merely starts with Progress', () => {
    expect(hasProgress('## Progressive rollout\n- x')).toBe(false);
  });
  it('does not rewrite the "and" inside other words', () => {
    expect(sectionsOf('## Understanding\n')).toEqual([]);
    expect(sectionsOf('## Decision Log\n## Surprises and Discoveries\n')).toEqual([
      'Decision Log',
      'Surprises & Discoveries',
    ]);
  });
  it('lists the headings it saw and names what is missing', () => {
    const text = handoffRefusal('## Summary\n## Remains\n') ?? '';
    expect(text).toContain('## Summary');
    expect(text).toContain('## Remains');
    expect(text).toMatch(/starts with "Progress"/);
  });
  it('says so when there are no headings', () => {
    expect(handoffRefusal('just text') ?? '').toContain('no headings');
  });
});
