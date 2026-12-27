/**
 * Safety scans (A4b.8; DESIGN § Further ideas › Filling gaps 7). The rules: ./scan.ts and ./policy.ts.
 *
 *   getSafetyScans          the organisation's policy, its last 50 scans, when the advisory database was imported
 *   updateSafetyPolicy      sets the policy (`org.manage`)
 *   scanCodeProjectSafety   scans a project's working copy now (`org.manage`, 30 an hour)
 *
 * The gates are called by their owners: the import job (`importSafetyCheck`) and the lanes' git service
 * (`commitSafetyCheck`). The offline advisory database is filled by `node server/features/safety-scans/import-advisories.ts
 * <dir>` from OSV files. Both modes (L.7): in local mode the one person manages the one organisation's policy; the
 * lanes' commit gate stays the old hosted build's (server/features/lanes/workspace.ts).
 *
 * Removing it: delete this folder, its line in server/features/index.ts, and the two calls (imports/runner.ts,
 * lanes/workspace.ts).
 */
import {
  safetyPolicySchema,
  safetyScanSchema,
  safetyScansPageSchema,
} from '../../../src/api/worker/http/governance.ts';
import { systemFor } from '../../core/db/portable.ts';
import { signedIn } from '../../core/http/routes.ts';
import { defineModule } from '../../core/module.ts';
import { safetyPage, scanProjectNow, setPolicy } from './service.ts';
import { projectRowsCleanup } from '../code/project-rows.ts';

/** Its rows of a project, let go of when the project is deleted and swept at boot for orphans (../code/project-rows.ts). */
const PROJECT_ROWS = projectRowsCleanup('safety-scans', [['safety_scans', 'project_id']]);

export const safetyScansModule = defineModule({
  id: 'safety-scans',
  hooks: { releaseProject: PROJECT_ROWS.release },
  afterMigrate: PROJECT_ROWS.sweep,
  migrations: new URL('./migrations/', import.meta.url),
  routes(routes, app) {
    routes.add('getSafetyScans', { response: safetyScansPageSchema }, ({ ctx }) => safetyPage(ctx.db, signedIn(ctx)));
    routes.add('updateSafetyPolicy', { body: safetyPolicySchema, response: safetyScansPageSchema }, ({ body, ctx }) =>
      setPolicy(systemFor(app.db, ctx.db), signedIn(ctx), body, app.now()),
    );
    routes.add(
      'scanCodeProjectSafety',
      { response: safetyScanSchema, rateLimit: { bucket: 'safety.scan', limit: 30, windowSeconds: 3600 } },
      ({ path, ctx }) => scanProjectNow(app, signedIn(ctx), path.projectId, ctx.db),
    );
  },
});
