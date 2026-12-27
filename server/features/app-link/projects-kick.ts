/**
 * P.9: a project made on this computer reaches the hub at once (as hiding one and linking a job already do), so the hub
 * finds it in the set it holds and need not ask `projects.list` on a miss.
 *
 * Projects are made by several routes (the Code page's New project, a starter, a scratch folder, a borrowed session,
 * the hub's own calls through the local API) and all of them commit before they answer. So instead of a hook in each,
 * every successful change request is followed by one cheap look at the project set's fingerprint (how many projects,
 * the newest made and changed, how many hidden): when it moved, the set is sent now. A rename or a deletion goes up the
 * same way; a request that changed no project sends nothing. The link's own routes are left out (they kick for
 * themselves, ./module.ts and ./hub-reads.ts).
 */
import type { FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';
import type { AppServices } from '../../core/module.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { appLinkDb } from './repo.ts';
import { kickAll } from './runner.ts';
import { appLinkSeams } from './seams.ts';

const LINK_ROUTES = '/v1/app-link';

const stamp = (value: Date | string | number | null | undefined): string =>
  value === null || value === undefined ? '-' : new Date(value).toISOString();

/** What changes when a project is made, renamed, moved on, deleted, hidden or shown. */
export async function projectSetFingerprint(db: Kysely<CoreTables>): Promise<string> {
  const handle = appLinkDb(db);
  const [projects, hidden] = await Promise.all([
    handle
      .selectFrom('code_projects')
      .select((eb) => [
        eb.fn.countAll<number | string>().as('n'),
        eb.fn.max('created_at').as('made'),
        eb.fn.max('updated_at').as('changed'),
      ])
      .executeTakeFirst(),
    handle
      .selectFrom('app_link_hidden_projects')
      .select((eb) => eb.fn.countAll<number | string>().as('n'))
      .executeTakeFirst(),
  ]);
  return [String(projects?.n ?? 0), stamp(projects?.made), stamp(projects?.changed), String(hidden?.n ?? 0)].join('|');
}

/** Installs the watch on this app's HTTP server (called once, from the module's `http`). */
export function kickProjectSetOnChange(app: FastifyInstance, services: AppServices): void {
  let last: string | null = null;
  let looking: Promise<void> = Promise.resolve();
  const look = (send: boolean) => {
    looking = looking
      .then(async () => {
        const now = await projectSetFingerprint(services.db);
        if (send && last !== null && now !== last) kickAll(services, 'projects');
        last = now;
      })
      .catch((error: unknown) => {
        services.log.warn({ err: error }, 'app-link: could not look at the project set');
      });
  };
  // The set the link sends when it connects is what is there at launch.
  app.addHook('onReady', () => {
    look(false);
    return looking;
  });
  app.addHook('onResponse', (request, reply, done) => {
    if (
      appLinkSeams.kickOnCreate() &&
      request.method !== 'GET' &&
      request.method !== 'HEAD' &&
      request.method !== 'OPTIONS' &&
      reply.statusCode < 300 &&
      !request.url.startsWith(LINK_ROUTES)
    ) {
      look(true);
    }
    done();
  });
}
