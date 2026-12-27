/**
 * The runtime's own reviewer when the host gives none: it finds nothing, so its stop gate (../index.ts ›
 * `reviewStopGate`) passes. The real one is `createDiffReviewer` (../../review/reviewer.ts, A5.48), which a host
 * wires with what the runtime does not have: who reviews (the routing), the project's precision and where the
 * findings are kept (the server: server/features/quality/lanes/review.ts over server/features/code-review). It stays
 * a no-op here so a bundle without a host's reviewer never makes a model call of its own (the byte-identical proof,
 * tests/unit/quality/verify-quality-seams.test.ts, holds at every arm).
 */
import type { ReviewPort } from '../ports.ts';

export const reviewer: ReviewPort = {
  review: () => Promise.resolve([]),
};
