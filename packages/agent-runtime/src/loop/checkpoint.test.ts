/** A turn's checkpoint is named by what the turn was asked, not by its id (overnight 2026-11-19). */
import { describe, expect, it } from 'vitest';
import { checkpointLabel } from './checkpoint.ts';

describe('checkpointLabel', () => {
  it('is the first line of the input, at most 60 characters', () => {
    expect(checkpointLabel('fix the failing test\nand more', 't1')).toBe('fix the failing test');
    expect(checkpointLabel('x'.repeat(80), 't1')).toBe(`${'x'.repeat(59)}…`);
  });

  it('is the turn id only when the turn was asked nothing', () => {
    expect(checkpointLabel('   ', '147f8aa0')).toBe('147f8aa0');
  });
});
