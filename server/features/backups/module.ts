/**
 * Project backups (A4b.7; DESIGN § Further ideas › Filling gaps 4). The rules: ./service.ts.
 *
 *   job `backups.nightly`   tonight's run; a tick every 15 minutes enqueues it once it is past BACKUP_HOUR_UTC and
 *                           tonight has not finished (the dedupe key is the date; the run itself is idempotent per
 *                           night, so any number of processes may tick)
 *   getCodeProjectBackup    a project's bundles and its last restore check (whoever can see the project)
 *   checkCodeProjectBackup  the restore check, now (whoever may work in it)
 *   get/updateCodeBackupSettings   the retention and the last night's totals (server admins)
 *
 * Both modes (L.7): in local mode the bundles go to the same folder on the person's own disk (<PROJECTS_ROOT>/backups),
 * the nightly run ticks while the app is open, and the settings are the person's own.
 */
import {
  codeBackupSettingsSchema,
  codeProjectBackupSchema,
  updateCodeBackupSettingsRequestSchema,
} from '../../../src/api/worker/http/code.ts';
import { signedIn } from '../../core/http/routes.ts';
import { enqueue } from '../../core/jobs/queue.ts';
import { defineModule, type AppServices } from '../../core/module.ts';
import { checkRestore, projectBackup, runDateOf, runNightly, settings, updateSettings } from './service.ts';
import { backupsDb } from './repo.ts';

export const NIGHTLY_JOB = 'backups.nightly';
/** The hour (UTC) after which tonight's run starts. */
export const BACKUP_HOUR_UTC = 3;
const TICK_MS = 15 * 60_000;

/** Enqueues tonight's run when it is due and not finished (what the tick does). */
export async function scheduleNightly(services: AppServices): Promise<boolean> {
  const now = services.now();
  if (now.getUTCHours() < BACKUP_HOUR_UTC) return false;
  const runDate = runDateOf(now);
  const done = await backupsDb(services.db)
    .selectFrom('code_backup_runs')
    .select('finished_at')
    .where('run_date', '=', runDate)
    .executeTakeFirst();
  if (done?.finished_at != null) return false;
  await enqueue(services.db, NIGHTLY_JOB, {}, { dedupeKey: `nightly:${runDate}`, maxAttempts: 3 });
  return true;
}

export const backupsModule = defineModule({
  id: 'backups',
  migrations: new URL('./migrations/', import.meta.url),
  routes(routes) {
    routes.add('getCodeProjectBackup', { response: codeProjectBackupSchema }, ({ path, ctx }) =>
      projectBackup(ctx.db, ctx.services, signedIn(ctx), path.projectId),
    );
    routes.add(
      'checkCodeProjectBackup',
      {
        response: codeProjectBackupSchema,
        rateLimit: { bucket: 'backups.check', limit: 30, windowSeconds: 3600 },
      },
      ({ path, ctx }) => checkRestore(ctx.db, ctx.services, signedIn(ctx), path.projectId),
    );
    routes.add('getCodeBackupSettings', { response: codeBackupSettingsSchema }, ({ ctx }) =>
      settings(ctx.db, ctx.services, signedIn(ctx)),
    );
    routes.add(
      'updateCodeBackupSettings',
      { body: updateCodeBackupSettingsRequestSchema, response: codeBackupSettingsSchema },
      ({ body, ctx }) => updateSettings(ctx.db, ctx.services, signedIn(ctx), body),
    );
  },
  jobs: (services) => ({
    [NIGHTLY_JOB]: async () => {
      const summary = await runNightly(services);
      if (summary.ran) {
        const failed = summary.outcomes.filter((outcome) => outcome.state === 'failed').length;
        services.log.info(
          { runDate: summary.runDate, projects: summary.outcomes.length, failed, pruned: summary.pruned.length },
          'backups: the nightly run finished',
        );
      }
    },
  }),
  http(app, services) {
    let tick: NodeJS.Timeout | undefined;
    app.addHook('onReady', () => {
      tick = setInterval(() => {
        scheduleNightly(services).catch((error: unknown) => {
          services.log.warn({ err: error }, 'backups: could not schedule the nightly run');
        });
      }, TICK_MS);
      tick.unref();
      return Promise.resolve();
    });
    app.addHook('preClose', () => {
      clearInterval(tick);
      return Promise.resolve();
    });
  },
});
