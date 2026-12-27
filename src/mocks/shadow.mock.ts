/**
 * Stub data for shadow mode (A5.11): ALL of its mock data, keyed by endpoint id. The populated project has one
 * automation in shadow with four events seen (one where it would have done what people did, one where it differed,
 * one people have not recorded yet, one it would have skipped), and one promoted to live. Timestamps are fixed
 * relative to MOCK_EPOCH_MS.
 */
import type { CodeShadowReport, CodeShadowReports } from '../api/contract/index.ts';
import { MOCK_EPOCH_MS } from './chat.mock.ts';
import { apiError } from './errors.ts';
import type { MockMutationVariants, MockVariants } from './types.ts';

const at = (minutesAgo: number): string => new Date(MOCK_EPOCH_MS - minutesAgo * 60_000).toISOString();

export const SAMPLE_SHADOW: CodeShadowReport = {
  triggerId: 'trigger-deploy-hook',
  name: 'Deploy hook',
  mode: 'shadow',
  promotedAt: null,
  rows: [
    {
      eventKey: 'webhook:msg_2Lq8',
      wouldHave: [{ kind: 'notification', target: 'owner' }],
      actual: [{ kind: 'notification', target: 'owner' }],
      verdict: 'same',
    },
    {
      eventKey: 'webhook:msg_9Fe1',
      wouldHave: [{ kind: 'task', target: 'Look at the failed deploy' }],
      actual: [{ kind: 'notification', target: 'owner' }],
      verdict: 'differs',
    },
    {
      eventKey: 'webhook:msg_c03K',
      wouldHave: [{ kind: 'notification', target: 'owner' }],
      actual: null,
      verdict: 'would-only',
    },
    {
      eventKey: 'webhook:msg_Rr72',
      wouldHave: [],
      actual: [{ kind: 'review_branch', target: 'review' }],
      verdict: 'actual-only',
    },
  ],
  counts: { same: 1, differs: 1, 'would-only': 1, 'actual-only': 1 },
  agreement: 0.25,
};

export const SAMPLE_LIVE: CodeShadowReport = {
  triggerId: 'trigger-nightly-report',
  name: 'Nightly report',
  mode: 'live',
  promotedAt: at(3 * 24 * 60),
  rows: [],
  counts: { same: 0, differs: 0, 'would-only': 0, 'actual-only': 0 },
  agreement: null,
};

export function createShadowMocks() {
  return {
    getCodeShadowReports: {
      populated: { automations: [SAMPLE_SHADOW, SAMPLE_LIVE] },
      empty: { automations: [] },
      error: apiError('unavailable', 'Shadow reports are temporarily unavailable.', 'mock-req-shadow', true),
      loading: { delayMs: 1_000 },
    } satisfies MockVariants<CodeShadowReports>,
    recordCodeShadowActual: {
      success: SAMPLE_SHADOW,
      error: apiError('conflict', 'This automation was never in shadow.', 'mock-req-shadow-actual', false),
    } satisfies MockMutationVariants<CodeShadowReport>,
    promoteCodeTrigger: {
      success: { ...SAMPLE_SHADOW, mode: 'live', promotedAt: at(0) },
      error: apiError('conflict', 'nothing has been observed yet', 'mock-req-shadow-promote', false),
    } satisfies MockMutationVariants<CodeShadowReport>,
    // @gen:mock-variants
  };
}
