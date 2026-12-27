/**
 * The diff reviewer's host side (A5.48; docs/architecture/code-review.md): what a session's reviewer is given by the
 * server, and the view the routes answer.
 *
 *  - `reviewSinkFor`: every review a turn's end ran, with each finding and its fate, kept in the person's tenant. A
 *    failed write is logged and never fails the turn (the review already happened).
 *  - `precisionSourceFor`: the project's confirmed and dismissed counts, which set the reviewer's threshold.
 *  - `findingsView`: the project's findings, its precision and its latest run, as the contract shows them.
 */
import {
  MIN_DECIDED,
  NO_STATS,
  precisionOf,
  PRECISION_FLOOR,
  PRECISION_WINDOW,
  thresholdFor,
  type PrecisionSource,
  type ReviewSink,
} from '@cuckcode/agent-runtime/review';
import type { Kysely } from 'kysely';
import type { CodeReviewFindings } from '../../../src/api/contract/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { withTenant } from '../../core/db/tenancy.ts';
import type { AppServices } from '../../core/module.ts';
import { insertReview, lastRun, listFindings, precisionStats, type ProjectKeys } from './repo.ts';

/** Where `principal`'s sessions' reviews are kept; null without an organisation (nowhere to keep them). */
export function reviewSinkFor(services: AppServices, principal: Principal): ReviewSink | null {
  const orgId = principal.org?.id ?? null;
  if (orgId === null) return null;
  return {
    async recorded(record) {
      await withTenant(services.db, { userId: principal.userId, orgId }, (db) => insertReview(db, orgId, record)).catch(
        (error: unknown) => {
          services.log.warn({ err: error, sessionId: record.sessionId }, 'code review: the review was not kept');
        },
      );
    },
  };
}

/** The project's precision for the reviewer's threshold; a read that fails is no stats (the lowest threshold). */
export function precisionSourceFor(services: AppServices, principal: Principal): PrecisionSource | null {
  const orgId = principal.org?.id ?? null;
  if (orgId === null) return null;
  return {
    read: (projectId) =>
      withTenant(services.db, { userId: principal.userId, orgId }, (db) =>
        precisionStats(db, { orgId, projectId }),
      ).catch((error: unknown) => {
        services.log.warn(
          { err: error, projectId },
          'code review: the precision was not read; the lowest threshold runs',
        );
        return NO_STATS;
      }),
  };
}

/** The contract's view of a project's findings. */
export async function findingsView(
  db: Kysely<CoreTables>,
  keys: ProjectKeys,
  canDecide: boolean,
): Promise<CodeReviewFindings> {
  const [findings, stats, run] = await Promise.all([
    listFindings(db, keys),
    precisionStats(db, keys),
    lastRun(db, keys),
  ]);
  return {
    projectId: keys.projectId,
    precision: {
      ...stats,
      precision: precisionOf(stats),
      threshold: thresholdFor(stats),
      floor: PRECISION_FLOOR,
      minDecided: MIN_DECIDED,
      window: PRECISION_WINDOW,
    },
    lastRun: run,
    findings,
    canDecide,
  };
}
