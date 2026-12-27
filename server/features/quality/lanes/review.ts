/**
 * Lane REVIEW's wiring (A5.48; docs/architecture/code-review.md): the fresh-context diff reviewer
 * (packages/agent-runtime/src/review) for `principal`'s sessions, with what only the server has: the project's
 * precision (its threshold) and where each review and its findings are kept (../../code-review). The runtime's stop
 * gate asks it under the `diffReviewer` switch only. Who reviews: one rung above the coder's tier, by tier, so the
 * session's router picks the model (`pickOneRungUp`). Without the code-review module running here there is nowhere
 * to keep findings or read the precision, so the lane plugs in nothing (the runtime's stub finds nothing).
 */
import { createDiffReviewer } from '@cuckcode/agent-runtime/review';
import { moduleRuns } from '../../../core/running-modules.ts';
import { precisionSourceFor, reviewSinkFor } from '../../code-review/service.ts';
import { NOTHING, type QualityLane } from './types.ts';

export const reviewQuality: QualityLane = (services, principal) => {
  if (!moduleRuns(services, 'code-review')) return NOTHING;
  return {
    reviewer: createDiffReviewer({
      precision: precisionSourceFor(services, principal),
      sink: reviewSinkFor(services, principal),
    }),
  };
};
