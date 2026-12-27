/** The Merge checks panel's mock fragment: serves the variants in src/mocks/merge-checks.mock.ts (no data of its own). */
import type { mergeChecksApi } from '../../contract/index.ts';
import { createMergeChecksMocks } from '../../../mocks/merge-checks.mock.ts';
import type { MockFeature, MockFragment } from './context.ts';

export const createMergeChecksMock: MockFeature<typeof mergeChecksApi> = (mock) => ({
  getMergeChecks: (_input, ctx) => {
    const variants = mock.data.endpoints.getMergeChecks;
    return mock.query('getMergeChecks', undefined, null, ctx, variants, (mode) =>
      mode === 'empty' ? variants.empty : variants.populated,
    );
  },
  // @gen:handlers
});

/** The panel's fragment for the mock backend's table (./fragments.ts): loaded on its first request. */
export const mergeChecksMockFragment: MockFragment<typeof mergeChecksApi> = {
  data: createMergeChecksMocks,
  handlers: createMergeChecksMock,
};
