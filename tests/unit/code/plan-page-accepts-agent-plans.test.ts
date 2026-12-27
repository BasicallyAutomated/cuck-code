/**
 * 2026-12-23 (longrun "Dev tooling"). The agent's own reader (planning/schema.ts) took the plan; the page's answer schema capped a step's check at
 * 1,000 characters (it was 1,167), so the page dropped the whole plan and the approval bar never showed. Whatever
 * `submit_plan` accepts, the page accepts.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { parsePlanDocument } from '../../../packages/agent-runtime/src/planning/schema.ts';
import { codePlanActionSchema, codePlanDocumentSchema } from '../../../src/api/worker/http/knowledge.ts';

const long = (max: number) => fc.integer({ min: 1, max }).map((length) => 'x'.repeat(length));
const strings = (count: number) => fc.array(long(2000), { maxLength: count });
const step = fc.record({
  id: long(40),
  title: long(300),
  files: fc.array(fc.record({ path: long(500), isNew: fc.boolean() }), { maxLength: 5 }),
  reuses: strings(5),
  check: fc.integer({ min: 0, max: 20_000 }).map((length) => 'c'.repeat(length)),
  laneId: fc.option(long(80), { nil: null }),
});
const document = fc.record({
  title: long(200),
  context: long(8000),
  decisions: fc.array(fc.record({ text: long(2000), reason: long(2000) }), { maxLength: 5 }),
  steps: fc.array(step, { minLength: 1, maxLength: 8 }),
  risks: strings(5),
  assumptions: strings(5),
  knownUnknowns: strings(5),
});

/** What the server sends of a plan's document (server/features/knowledge/views.ts leaves lanes and estimates out). */
const sent = (value: unknown) => {
  const { lanes: _lanes, steps, ...rest } = parsePlanDocument(value);
  return { ...rest, steps: steps.map(({ estimate: _estimate, ...kept }) => kept) };
};
const plan = (check: string, steps = 1) => ({
  title: 'Dev toolkit',
  context: 'Why',
  steps: Array.from({ length: steps }, (_, at) => ({ id: `s${String(at)}`, title: 'Step', files: [], check })),
});

describe('the page reads every plan the agent can submit', () => {
  it('a step whose check is 1,167 characters (the plan that could not be approved)', () => {
    expect(codePlanDocumentSchema.safeParse(sent(plan('c'.repeat(1167)))).success).toBe(true);
  });

  it('200 steps, the most the agent may send', () => {
    expect(codePlanDocumentSchema.safeParse(sent(plan('run it', 200))).success).toBe(true);
  });

  it('that plan edited by the person is sent back', () => {
    const edit = { action: 'edit', document: sent(plan('c'.repeat(1167))) };
    expect(codePlanActionSchema.safeParse(edit).success).toBe(true);
  });

  it('property: whatever parsePlanDocument accepts, the page accepts', () => {
    fc.assert(
      fc.property(document, (value) => {
        expect(codePlanDocumentSchema.safeParse(sent(value)).error?.issues ?? []).toEqual([]);
      }),
      { numRuns: 60 },
    );
  });
});
