/** A refusal's sizes ("600 MiB", "99 GiB"): what holds for every byte count, and the examples people see. */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { sizeText } from './size-text.ts';

const UNIT = { bytes: 1, KiB: 1024, MiB: 1024 ** 2, GiB: 1024 ** 3, TiB: 1024 ** 4 } as const;

describe('sizeText', () => {
  it('reads as people expect', () => {
    expect(sizeText(0)).toBe('0 bytes');
    expect(sizeText(512 * 1024 ** 2)).toBe('512 MiB');
    expect(sizeText(1.5 * 1024 ** 3)).toBe('1.5 GiB');
    expect(sizeText(99 * 1024 ** 3)).toBe('99 GiB');
  });

  it('for every size: a number and a unit, under 1024 of that unit, within rounding of the real size', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: Number.MAX_SAFE_INTEGER }), (bytes) => {
        const match = /^(\d+(?:\.\d)?) (bytes|KiB|MiB|GiB|TiB)$/.exec(sizeText(bytes));
        expect(match).not.toBeNull();
        const value = Number(match?.[1]);
        const unit = UNIT[(match?.[2] ?? 'bytes') as keyof typeof UNIT];
        if (unit !== UNIT.TiB) expect(value).toBeLessThanOrEqual(1024);
        expect(Math.abs(value * unit - bytes)).toBeLessThanOrEqual(0.5 * unit);
      }),
    );
  });
});
