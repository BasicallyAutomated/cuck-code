/**
 * Stub data for round two's quality switches (A5.42): ALL of its mock data, keyed by endpoint id. The populated view
 * is the sample project on the tiered defaults with two switches of its own (the reviewer on, masking off); empty is
 * a project that never set one. The switch list is the runtime's own (packages/agent-runtime/src/quality), so the
 * mock cannot drift from it. Timestamps are fixed relative to MOCK_EPOCH_MS.
 */
import { QUALITY_ITEMS } from '@cuckcode/agent-runtime/quality';
import type { CodeProjectQuality, CodeQualitySwitch } from '../api/contract/index.ts';
import { MOCK_EPOCH_MS } from './chat.mock.ts';
import { SAMPLE_PROJECT_ID } from './code.mock.ts';
import { apiError } from './errors.ts';
import type { MockMutationVariants, MockVariants } from './types.ts';

const at = (minutesAgo: number): string => new Date(MOCK_EPOCH_MS - minutesAgo * 60_000).toISOString();

/** The project's own values in the populated sample. */
const OWN: Readonly<Partial<Record<CodeQualitySwitch['key'], boolean>>> = { diffReviewer: true, masking: false };

const switchesWith = (own: typeof OWN): readonly CodeQualitySwitch[] =>
  QUALITY_ITEMS.map((item) => {
    const value = own[item.key];
    return {
      key: item.key,
      rank: item.rank,
      tier: item.tier,
      on: value ?? item.on,
      from: value === undefined ? 'default' : 'project',
      defaultOn: item.on,
    };
  });

export const SAMPLE_PROJECT_QUALITY: CodeProjectQuality = {
  projectId: SAMPLE_PROJECT_ID,
  switches: switchesWith(OWN),
  arm: null,
  canChange: true,
  updatedAt: at(30),
};

export const PROJECT_QUALITY_DEFAULTS: CodeProjectQuality = {
  projectId: SAMPLE_PROJECT_ID,
  switches: switchesWith({}),
  arm: null,
  canChange: true,
  updatedAt: null,
};

export function createQualityMocks() {
  return {
    getCodeProjectQuality: {
      populated: SAMPLE_PROJECT_QUALITY,
      empty: PROJECT_QUALITY_DEFAULTS,
      error: apiError('unavailable', 'The quality switches are temporarily unavailable.', 'mock-req-quality', true),
      loading: { delayMs: 1_200 },
    } satisfies MockVariants<CodeProjectQuality>,
    setCodeProjectQuality: {
      success: { ...SAMPLE_PROJECT_QUALITY, updatedAt: at(0) },
      error: apiError('forbidden', 'You need work access to this project.', 'mock-req-quality-set', false),
    } satisfies MockMutationVariants<CodeProjectQuality>,
    // @gen:mock-variants
  };
}
