/**
 * People on a shared file over HTTP (A4g.10), from src/api/contract/co-editing.ts. Each route opens the project for the
 * caller (`work`: editing a shared file changes its tree), readies it for co-editing and calls ./people-api.ts.
 *
 *   POST …/shared-files/sync    join or stay, the cursor, and what changed since a revision
 *   POST …/shared-files/edit    the caller's edits, rebased onto the copy and refused inside an agent's claim
 *   POST …/shared-files/leave   gone at once
 *   POST …/shared-files/write   save the copy to the disk
 */
import {
  codeSharedEditRequestSchema,
  codeSharedEditResultSchema,
  codeSharedPathRequestSchema,
  codeSharedSyncRequestSchema,
  codeSharedSyncSchema,
  codeSharedWrittenSchema,
} from '../../../src/api/worker/http/co-editing.ts';
import type { CodeSharedSync } from '../../../src/api/contract/index.ts';
import { conflict, notFound, validation, type HttpError } from '../../core/errors.ts';
import { signedIn } from '../../core/http/routes.ts';
import type { HandlerContext, Routes } from '../../core/http/routes.ts';
import type { AppServices } from '../../core/module.ts';
import { openForCode } from '../code/workspace.ts';
import { edit, leave, sync, write, type Who } from './people-api.ts';
import type { PeopleSync } from './people-views.ts';
import { CoEditError } from './types.ts';
import { coEditingOf } from './workspace.ts';

/** Cursors and keystrokes are frequent: generous, still bounded per person. */
const syncLimit = { bucket: 'code.coedit.sync', limit: 6_000, windowSeconds: 600 } as const;
const editLimit = { bucket: 'code.coedit.edit', limit: 6_000, windowSeconds: 600 } as const;

const iso = (ms: number): string => new Date(ms).toISOString();

/** The copy's refusals as the API's (a closed set; the message is the reason in words). */
export function refusedAs(error: unknown): unknown {
  if (!(error instanceof CoEditError)) return error;
  switch (error.code) {
    case 'not_shared':
      return notFound('That shared file');
    case 'out_of_range':
      return validation(error.message);
    default:
      return conflict(`${error.code}: ${error.message}`);
  }
}

async function guarded<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    throw refusedAs(error) as HttpError;
  }
}

export function syncAnswerOf(view: PeopleSync): CodeSharedSync {
  return {
    ...view,
    people: view.people.map((person) => ({
      id: person.id,
      name: person.name,
      slot: person.slot,
      joinedAt: iso(person.joinedAt),
      cursor: person.cursor,
    })),
    agents: view.agents.map((agent) => ({ ...agent, joinedAt: iso(agent.joinedAt) })),
    claims: view.claims.map((claim) => ({ ...claim, expiresAt: iso(claim.expiresAt) })),
  };
}

export function addPeopleRoutes(routes: Routes, app: AppServices): void {
  const open = async (ctx: HandlerContext, projectId: string): Promise<Who> => {
    const principal = signedIn(ctx);
    const project = await openForCode(ctx.db, ctx.services, principal, projectId, 'work');
    await coEditingOf(app).attach(project);
    return { id: principal.userId, name: principal.displayName || principal.email };
  };
  routes.add(
    'syncCodeSharedFile',
    { body: codeSharedSyncRequestSchema, response: codeSharedSyncSchema, rateLimit: syncLimit },
    ({ path, body, ctx }) =>
      guarded(async () =>
        syncAnswerOf(await sync(coEditingOf(app).service, path.projectId, await open(ctx, path.projectId), body)),
      ),
  );
  routes.add(
    'editCodeSharedFile',
    { body: codeSharedEditRequestSchema, response: codeSharedEditResultSchema, rateLimit: editLimit },
    ({ path, body, ctx }) =>
      guarded(async () => edit(coEditingOf(app).service, path.projectId, await open(ctx, path.projectId), body)),
  );
  routes.add(
    'leaveCodeSharedFile',
    { body: codeSharedPathRequestSchema, response: codeSharedPathRequestSchema, rateLimit: syncLimit },
    ({ path, body, ctx }) =>
      guarded(async () => {
        await leave(coEditingOf(app).service, path.projectId, await open(ctx, path.projectId), body.path);
        return { path: body.path };
      }),
  );
  routes.add(
    'writeCodeSharedFile',
    { body: codeSharedPathRequestSchema, response: codeSharedWrittenSchema, rateLimit: editLimit },
    ({ path, body, ctx }) =>
      guarded(async () => write(coEditingOf(app).service, path.projectId, await open(ctx, path.projectId), body.path)),
  );
}
