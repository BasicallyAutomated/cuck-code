/**
 * Round two's quality program (A5.42; docs/architecture/quality-program.md): one switch per item, set per project,
 * and the seams the turn loop asks (packages/agent-runtime/src/quality). The routes:
 *
 *   getCodeProjectQuality  every switch with its value and where it came from (arm, project, default)
 *   setCodeProjectQuality  the project's own values; null puts one back to its default (work access)
 *
 * The session wiring is ./wiring.ts (the bundle and the switches) and ../sessions/start-context.ts (the starting
 * context's composer); each lane's own ports are ./lanes/<lane>.ts.
 * Removing it: this folder, its line in ../index.ts and the calls named in ./wiring.ts.
 */
import type { Kysely } from 'kysely';
import { codeProjectQualitySchema, setCodeProjectQualityRequestSchema } from '../../../src/api/worker/http/quality.ts';
import type { Principal } from '../../core/auth/principal.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { HttpError, validation } from '../../core/errors.ts';
import { signedIn } from '../../core/http/routes.ts';
import { defineModule, type AppServices } from '../../core/module.ts';
import { openForCode } from '../code/workspace.ts';
import { qualityView, readProjectQuality, writeProjectQuality } from './settings.ts';
import { qualityArmOf } from './wiring.ts';
import { projectRowsCleanup } from '../code/project-rows.ts';

const orgOf = (principal: Principal): string => {
  if (principal.org === null) throw validation('Pick an organisation first.');
  return principal.org.id;
};

async function mayChange(db: Kysely<CoreTables>, services: AppServices, principal: Principal, projectId: string) {
  try {
    await openForCode(db, services, principal, projectId, 'work');
    return true;
  } catch (error) {
    if (error instanceof HttpError && error.code === 'forbidden') return false;
    throw error;
  }
}

const writeLimit = { bucket: 'code.quality.write', limit: 240, windowSeconds: 3600 } as const;

/** Its rows of a project, let go of when the project is deleted and swept at boot for orphans (../code/project-rows.ts). */
const PROJECT_ROWS = projectRowsCleanup('quality', [['quality_settings', 'project_id']]);

export const qualityModule = defineModule({
  id: 'quality',
  hooks: { releaseProject: PROJECT_ROWS.release },
  afterMigrate: PROJECT_ROWS.sweep,
  migrations: new URL('./migrations/', import.meta.url),
  routes(routes, services) {
    routes.add('getCodeProjectQuality', { response: codeProjectQualitySchema }, async ({ path, ctx }) => {
      const principal = signedIn(ctx);
      const project = await openForCode(ctx.db, services, principal, path.projectId, 'read');
      const stored = await readProjectQuality(ctx.db, { orgId: orgOf(principal), projectId: project.id });
      const canChange = await mayChange(ctx.db, services, principal, project.id);
      return qualityView(project.id, stored, qualityArmOf(services), canChange);
    });
    routes.add(
      'setCodeProjectQuality',
      { body: setCodeProjectQualityRequestSchema, response: codeProjectQualitySchema, rateLimit: writeLimit },
      async ({ path, body, ctx }) => {
        const principal = signedIn(ctx);
        const project = await openForCode(ctx.db, services, principal, path.projectId, 'work');
        const stored = await writeProjectQuality(
          ctx.db,
          { orgId: orgOf(principal), projectId: project.id },
          body.switches,
          principal.userId,
          services.now(),
        );
        return qualityView(project.id, stored, qualityArmOf(services), true);
      },
    );
  },
});
