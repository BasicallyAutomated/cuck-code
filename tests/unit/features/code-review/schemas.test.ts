/** code-review (A5.48): each HTTP schema infers exactly its contract interface, the mocks parse, the mock recounts. */
import { afterEach, describe, expect, expectTypeOf, it } from 'vitest';
import type * as z from 'zod';
import type { CodeReviewFindings, DecideCodeReviewFindingRequest } from '../../../../src/api/contract/index.ts';
import { createInProcessApiClient, type ApiClientHandle } from '../../../../src/api/index.ts';
import {
  codeReviewFindingsSchema,
  decideCodeReviewFindingRequestSchema,
} from '../../../../src/api/worker/http/code-review.ts';
import { createCodeReviewMocks } from '../../../../src/mocks/code-review.mock.ts';
import { SAMPLE_PROJECT_ID } from '../../../../src/mocks/code.mock.ts';

const handles: ApiClientHandle[] = [];
afterEach(() => {
  for (const handle of handles.splice(0)) handle.dispose();
});

describe('code-review schemas', () => {
  it('infer their contract types', () => {
    expectTypeOf<z.infer<typeof codeReviewFindingsSchema>>().toEqualTypeOf<CodeReviewFindings>();
    expectTypeOf<
      z.infer<typeof decideCodeReviewFindingRequestSchema>
    >().toEqualTypeOf<DecideCodeReviewFindingRequest>();
  });

  it('accept the mock data, and refuse a decision that is not one', () => {
    const mocks = createCodeReviewMocks();
    expect(codeReviewFindingsSchema.safeParse(mocks.listCodeReviewFindings.populated).success).toBe(true);
    expect(codeReviewFindingsSchema.safeParse(mocks.listCodeReviewFindings.empty).success).toBe(true);
    expect(decideCodeReviewFindingRequestSchema.safeParse({ decision: 'maybe' }).success).toBe(false);
    expect(decideCodeReviewFindingRequestSchema.safeParse({ decision: 'dismissed', extra: 1 }).success).toBe(false);
  });

  it('the mock keeps a decision and recounts the precision; a refuted finding stays undecided', async () => {
    const handle = createInProcessApiClient({
      scenario: { global: 'populated', endpoints: {} },
      seed: 1,
      deltaSink: () => undefined,
      latencyScale: 0,
    });
    handles.push(handle);
    const api = handle.client;
    const after = await api.decideCodeReviewFinding(SAMPLE_PROJECT_ID, 'review-finding-1', { decision: 'dismissed' });
    expect(after.precision).toMatchObject({ confirmed: 1, dismissed: 1 });
    expect(after.findings.find((finding) => finding.id === 'review-finding-1')?.decision).toBe('dismissed');
    const refuted = await api.decideCodeReviewFinding(SAMPLE_PROJECT_ID, 'review-finding-3', { decision: 'confirmed' });
    expect(refuted.findings.find((finding) => finding.id === 'review-finding-3')?.decision).toBeNull();
    expect((await api.listCodeReviewFindings(SAMPLE_PROJECT_ID)).precision.dismissed).toBe(1);
  });
});
