/**
 * The fleet board's Merge checks panel (ledger A3.31; docs/architecture/build-tooling.md): per merge into the
 * integration branch, every gate check it was owed or spared, and why (`affected --explain`,
 * scripts/lib/affected/explain.ts). Selected checks name the changed files and the tests they run; a skipped check
 * names what it reads that the change left alone. Read-only, newest merge first.
 */
import type { IsoTimestamp } from './common.ts';
import { defineApi, endpoint, type RequestOptions } from './define.ts';

export interface MergeCheck {
  /** A gate shard or a family of them (`e2e-chromium-*`). */
  readonly name: string;
  readonly selected: boolean;
  /** Selected: the changed files or rules that made it due, and the tests it runs. Skipped: what it reads. */
  readonly reasons: readonly string[];
  /** How much of a test suite runs (`all`, `12 files`, a capability group), or null. */
  readonly scope: string | null;
}

export interface MergeCheckRecord {
  /** The merge commit (or the batch head) the checks were selected for. */
  readonly rev: string;
  /** The integration head before it: what the change is measured from. */
  readonly base: string;
  /** The merge's subject line. */
  readonly title: string;
  readonly at: IsoTimestamp;
  readonly changedFiles: number;
  readonly checks: readonly MergeCheck[];
  /** Checks only the wave gate runs. */
  readonly waveOnly: readonly string[];
  /** Owed, but not a gate shard (they run in jobs of their own). */
  readonly outsideGate: readonly string[];
}

/** GET /v1/fleet/merge-checks. */
export interface MergeChecksData {
  readonly merges: readonly MergeCheckRecord[];
}

// @gen:types

export const mergeChecksApi = defineApi({
  endpoints: {
    getMergeChecks: endpoint.get('/v1/fleet/merge-checks').returns<MergeChecksData>(),
    // @gen:endpoints
  },
  client: ({ request }) => ({
    getMergeChecks: (options?: RequestOptions) => request('getMergeChecks', {}, options),
    // @gen:client
  }),
});
