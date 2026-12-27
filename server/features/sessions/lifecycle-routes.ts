/**
 * The Trash's and Clear's endpoints (./lifecycle.ts, ./purge.ts, ./clear.ts): `listCodeShelf`, `restoreCodeSession`,
 * `purgeCodeSession` ("Delete forever"), `emptyCodeTrash` and `clearCodeSession`. Archive and Unarchive are
 * `updateCodeSession { archived }` and Delete is `deleteCodeSession` (./module.ts). Every handler is `db: 'system'` and
 * opens its own short transactions, like the rest of the sessions module; a purge itself runs in the background job.
 */
import * as z from 'zod';
import { CODE_SHELVES, type CodeSession } from '../../../src/api/contract/index.ts';
import {
  codeSessionSchema,
  listCodeShelfResultSchema,
  purgeCodeSessionsResultSchema,
} from '../../../src/api/worker/http/code.ts';
import { notFound } from '../../core/errors.ts';
import { signedIn, type Routes } from '../../core/http/routes.ts';
import { isUuid } from '../../core/ids.ts';
import { enqueue } from '../../core/jobs/queue.ts';
import type { AppServices } from '../../core/module.ts';
import { clearSession } from './clear.ts';
import { emptyTrash, listShelf, purgeNow, restoreSession } from './lifecycle.ts';
import { PURGE_JOB } from './purge.ts';

const shelfQuery = z.object({ shelf: z.enum(CODE_SHELVES) });

/** Asks the purge job to run now (it takes the sessions whose `purge_after` has come). */
export async function purgeSoon(services: AppServices): Promise<void> {
  await enqueue(services.db, PURGE_JOB, {}, { dedupeKey: PURGE_JOB }).catch((error: unknown) => {
    services.log.warn({ err: error }, 'sessions: the purge of the Trash was not scheduled');
  });
}

export function addLifecycleRoutes(
  routes: Routes,
  services: AppServices,
  /** The session as `getCodeSession` answers it (./module.ts). */
  viewSession: (principal: ReturnType<typeof signedIn>, sessionId: string) => Promise<CodeSession>,
): void {
  routes.add(
    'listCodeShelf',
    { db: 'system', query: shelfQuery, response: listCodeShelfResultSchema },
    ({ query, ctx }) => listShelf(services, signedIn(ctx), query.shelf),
  );

  routes.add('restoreCodeSession', { db: 'system', response: codeSessionSchema }, async ({ path, ctx }) => {
    const principal = signedIn(ctx);
    if (!isUuid(path.sessionId)) throw notFound('The session in the Trash');
    await restoreSession(services, principal, path.sessionId);
    return viewSession(principal, path.sessionId);
  });

  routes.add('purgeCodeSession', { db: 'system', response: purgeCodeSessionsResultSchema }, async ({ path, ctx }) => {
    if (!isUuid(path.sessionId)) throw notFound('The session in the Trash');
    const purged = await purgeNow(services, signedIn(ctx), path.sessionId);
    await purgeSoon(services);
    return { purged };
  });

  routes.add('emptyCodeTrash', { db: 'system', response: purgeCodeSessionsResultSchema }, async ({ ctx }) => {
    const purged = await emptyTrash(services, signedIn(ctx));
    await purgeSoon(services);
    return { purged };
  });

  routes.add('clearCodeSession', { db: 'system', response: codeSessionSchema }, async ({ path, ctx }) => {
    const principal = signedIn(ctx);
    if (!isUuid(path.sessionId)) throw notFound('The session');
    await clearSession(services, principal, path.sessionId);
    return viewSession(principal, path.sessionId);
  });
}
