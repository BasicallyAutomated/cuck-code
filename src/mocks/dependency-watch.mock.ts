/**
 * Stub data for the dependency watch (A5.12): ALL of its mock data, keyed by endpoint id. The populated project's
 * watch runs every morning; its newest offer is an upgrade branch that passed the definition of done (an advisory
 * fix and a same-major release), and an older one was held because the upgrade broke a test. Timestamps are fixed
 * relative to MOCK_EPOCH_MS.
 */
import type { CodeDependencyOffer, CodeDependencyWatch } from '../api/contract/index.ts';
import { MOCK_EPOCH_MS } from './chat.mock.ts';
import { SAMPLE_PROJECT_ID } from './code.mock.ts';
import { apiError } from './errors.ts';
import { SAMPLE_WATCH_SCHEDULE } from './schedules.mock.ts';
import type { MockMutationVariants, MockVariants } from './types.ts';

const at = (minutesAgo: number): string => new Date(MOCK_EPOCH_MS - minutesAgo * 60_000).toISOString();

export const SAMPLE_OFFER: CodeDependencyOffer = {
  id: 'offer-semver-fix',
  projectId: SAMPLE_PROJECT_ID,
  branch: 'deps/upgrade-3fa91c02d1',
  state: 'offered',
  changes: [
    { name: 'semver', from: '7.5.1', to: '7.5.2', reason: 'advisory', advisories: ['GHSA-c2qf-rxjj-qqgw'] },
    { name: 'picocolors', from: '1.0.0', to: '1.1.1', reason: 'release', advisories: [] },
  ],
  message: null,
  definitionVersion: 3,
  createdAt: at(230),
};

export const SAMPLE_HELD: CodeDependencyOffer = {
  id: 'offer-vitest-held',
  projectId: SAMPLE_PROJECT_ID,
  branch: 'deps/upgrade-8b0e44a917',
  state: 'held',
  changes: [{ name: 'tinybench', from: '2.5.0', to: '2.9.0', reason: 'release', advisories: [] }],
  message: 'Not done: done tests "unit" failed: 2 of 14 failed',
  definitionVersion: 3,
  createdAt: at(3 * 24 * 60),
};

const WATCH: CodeDependencyWatch = {
  projectId: SAMPLE_PROJECT_ID,
  scheduleId: SAMPLE_WATCH_SCHEDULE.id,
  cron: SAMPLE_WATCH_SCHEDULE.cron,
  lastRunAt: at(230),
  offers: [SAMPLE_OFFER, SAMPLE_HELD],
};

export const WATCH_OFF: CodeDependencyWatch = {
  projectId: SAMPLE_PROJECT_ID,
  scheduleId: null,
  cron: null,
  lastRunAt: null,
  offers: [],
};

export function createDependencyWatchMocks() {
  return {
    getCodeDependencyWatch: {
      populated: WATCH,
      empty: WATCH_OFF,
      error: apiError('unavailable', 'The dependency watch is temporarily unavailable.', 'mock-req-deps', true),
      loading: { delayMs: 1_000 },
    } satisfies MockVariants<CodeDependencyWatch>,
    setCodeDependencyWatch: {
      success: WATCH,
      error: apiError(
        'validation',
        'The schedule is refused: the cron expression is not five valid fields.',
        'mock-req-deps-set',
        false,
      ),
    } satisfies MockMutationVariants<CodeDependencyWatch>,
    runCodeDependencyWatch: {
      success: { ...WATCH, lastRunAt: at(0) },
      error: apiError('unavailable', 'The advisory feed did not answer.', 'mock-req-deps-run', true),
    } satisfies MockMutationVariants<CodeDependencyWatch>,
    // @gen:mock-variants
  };
}
