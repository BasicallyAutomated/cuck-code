/**
 * The fresh-context diff reviewer's findings (A5.48; docs/architecture/code-review.md). The reviewer itself is
 * packages/agent-runtime/src/review, wired into a session by ../quality/lanes/review.ts under the `diffReviewer`
 * switch; this module keeps what it found (./repo.ts) and lets the person decide on it. The routes:
 *
 *   listCodeReviewFindings   the project's findings, newest first, with the reviewer's precision here (read access)
 *   decideCodeReviewFinding  confirm or dismiss one finding the reviewer stood behind (work access)
 *
 * Removing it: this folder, its line in ../index.ts and ../quality/lanes/review.ts's body.
 */
import type { Kysely } from 'kysely';
import {
  codeReviewFindingsSchema,
  decideCodeReviewFindingRequestSchema,
} from '../../../src/api/worker/http/code-review.ts';
import { CODE_REVIEW_DECIDABLE } from '../../../src/api/contract/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { HttpError, notFound, validation } from '../../core/errors.ts';
import { signedIn } from '../../core/http/routes.ts';
import { defineModule, type AppServices } from '../../core/module.ts';
import { openForCode } from '../code/workspace.ts';
import { decideFinding, findingById } from './repo.ts';
import { findingsView } from './service.ts';
import { projectRowsCleanup } from '../code/project-rows.ts';

const orgOf = (principal: Principal): string => {
  if (principal.org === null) throw validation('Pick an organisation first.');
  return principal.org.id;
};

async function mayDecide(db: Kysely<CoreTables>, services: AppServices, principal: Principal, projectId: string) {
  try {
    await openForCode(db, services, principal, projectId, 'work');
    return true;
  } catch (error) {
    if (error instanceof HttpError && error.code === 'forbidden') return false;
    throw error;
  }
}

const decideLimit = { bucket: 'code.review.decide', limit: 600, windowSeconds: 3600 } as const;

/** Its rows of a project, let go of when the project is deleted and swept at boot for orphans (../code/project-rows.ts). */
const PROJECT_ROWS = projectRowsCleanup('code-review', [
  ['code_review_findings', 'project_id'],
  ['code_review_runs', 'project_id'],
]);

export const codeReviewModule = defineModule({
  id: 'code-review',
  hooks: { releaseProject: PROJECT_ROWS.release },
  afterMigrate: PROJECT_ROWS.sweep,
  migrations: new URL('./migrations/', import.meta.url),
  routes(routes, services) {
    routes.add('listCodeReviewFindings', { response: codeReviewFindingsSchema }, async ({ path, ctx }) => {
      const principal = signedIn(ctx);
      const project = await openForCode(ctx.db, services, principal, path.projectId, 'read');
      const keys = { orgId: orgOf(principal), projectId: project.id };
      return findingsView(ctx.db, keys, await mayDecide(ctx.db, services, principal, project.id));
    });
    routes.add(
      'decideCodeReviewFinding',
      { body: decideCodeReviewFindingRequestSchema, response: codeReviewFindingsSchema, rateLimit: decideLimit },
      async ({ path, body, ctx }) => {
        const principal = signedIn(ctx);
        const project = await openForCode(ctx.db, services, principal, path.projectId, 'work');
        const keys = { orgId: orgOf(principal), projectId: project.id };
        const finding = await findingById(ctx.db, keys, path.findingId);
        if (finding === null) throw notFound('The finding');
        if (!CODE_REVIEW_DECIDABLE.includes(finding.fate))
          throw validation('Only a finding the reviewer stood behind can be confirmed or dismissed.');
        const note = body.note === undefined || body.note === null || body.note === '' ? null : body.note;
        await decideFinding(ctx.db, keys, finding.id, {
          decision: body.decision,
          note,
          by: principal.userId,
          at: services.now(),
        });
        return findingsView(ctx.db, keys, true);
      },
    );
  },
});
