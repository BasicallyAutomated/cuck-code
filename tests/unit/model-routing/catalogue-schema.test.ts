import { describe, expect, it } from 'vitest';
import { DEFAULT_CATALOGUE } from '@cuckcode/model-routing';
import { modelCatalogueSchema } from '../../../src/api/worker/http/models.ts';

// Lab › Models › Catalogue parses the engine's answer with the client schema: one entry the schema refuses (a
// date-only `effectiveFrom`, the shakeout's "An unexpected error occurred") breaks the whole page.
describe('the shipped catalogue against the client schema', () => {
  it('every entry parses, prices carry a full timestamp', () => {
    const models = DEFAULT_CATALOGUE.map((entry) => ({ ...entry, available: true, effortControl: true, listed: true }));
    const parsed = modelCatalogueSchema.safeParse({ models });
    expect(parsed.success, parsed.error?.message).toBe(true);
  });

  it('a date-only effectiveFrom is refused (the negative control)', () => {
    const first = DEFAULT_CATALOGUE.find((entry) => entry.price !== null);
    expect(first).toBeDefined();
    if (first?.price == null) return;
    const broken = { ...first, available: true, price: { ...first.price, effectiveFrom: '2026-01-01' } };
    expect(modelCatalogueSchema.safeParse({ models: [broken] }).success).toBe(false);
  });
});
