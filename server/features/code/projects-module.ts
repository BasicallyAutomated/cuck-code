/**
 * The code projects module (A1.3): the project endpoints of src/api/contract/code.ts (list, create, open, change,
 * delete), in three scopes, on both dialects. The rest of the `code` contract (tree, files, search, git, terminals,
 * test runs, language intelligence) is the code module's (CC5, server/features/code/module.ts), which reads projects
 * through ./projects-service.ts.
 *
 *   ./projects-repo.ts        the tables and THE scope predicate
 *   ./projects-service.ts     the rules (who sees, creates and changes what; members; bypass needs a grant)
 *   ./projects-migrations     the tables (both dialects) and their row-level security (the old hosted database)
 *   ./projects-delete.ts      deleting one: refused while a session runs, its folder only when inside the root
 *
 * And the members endpoints (src/api/contract/project-members.ts): list, add (by id or by address), remove, and the
 * people a manager may share the project with. They sit here, not in the people directory (admins and organisation
 * owners only): the right they need is the project's own manage right. Display names and the people lookups use the
 * system handle (a member from another organisation is outside the tenant's `users`); the project itself is always
 * found through the scope predicate, so a project the caller cannot open is `not_found`.
 */
import * as z from 'zod';
import {
  codeProjectDeletedSchema,
  codeProjectDeletionSchema,
  codeProjectPageSchema,
  codeProjectSchema,
  createCodeProjectRequestSchema,
  updateCodeProjectRequestSchema,
} from '../../../src/api/worker/http/code.ts';
import {
  addCodeProjectMemberRequestSchema,
  codeProjectMemberListSchema,
  shareablePeopleListSchema,
} from '../../../src/api/worker/http/project-members.ts';
import { exactPartial, pageQueryShape } from '../../../src/api/worker/schemas.ts';
import { signedIn } from '../../core/http/routes.ts';
import { defineModule } from '../../core/module.ts';
import {
  addMemberBy,
  createProject,
  listMembers,
  listProjects,
  listShareablePeople,
  openProject,
  removeMember,
  updateProject,
} from './projects-service.ts';
import { registerAreaRoutes } from './areas/routes.ts';
import { connectAppSource } from './app-source.ts';
import { liveOf } from './module.ts';
import { deleteProject, projectDeletion } from './projects-delete.ts';
import { fillProjectFolder } from './sample.ts';
import { openForCode, workspacesOf } from './workspace.ts';
import { localEgressOf } from '../sandbox-egress/local-proxy.ts';

const NETWORK_KEYS = ['network', 'networkAllow', 'networkBlock', 'networkAssets'] as const;

// `scope=all`: an admin's "Everyone's projects" (./projects-service.ts › listProjects; anyone else: forbidden).
const listQuery = z.object({ ...pageQueryShape, ...exactPartial({ scope: z.enum(['all']) }) });

export const codeProjectsModule = defineModule({
  id: 'code-projects',
  migrations: new URL('./projects-migrations/', import.meta.url),
  routes(routes, services) {
    // Each with its owner by name, read on the system handle (a sharer from another organisation is outside the
    // tenant's `users`), as the members' names are.
    routes.add('listCodeProjects', { query: listQuery, response: codeProjectPageSchema }, async ({ query, ctx }) =>
      listProjects(ctx.db, signedIn(ctx), query, undefined, services.db),
    );
    routes.add(
      'createCodeProject',
      { body: createCodeProjectRequestSchema, response: codeProjectSchema },
      // The code module (A1.13) fills the new folder from `source` BEFORE the row is written: git and the files run
      // outside the request's write transaction, and a failure writes nothing.
      async ({ body, ctx }) => {
        const project = await createProject(ctx.db, services, signedIn(ctx), body, {
          fill: (dir) => fillProjectFolder(services, dir, body.source, body.settings?.testCommand),
        });
        if (body.source.kind === 'appSource')
          await connectAppSource(ctx.db, services, project.id, signedIn(ctx).userId);
        return project;
      },
    );
    routes.add('getCodeProject', { response: codeProjectSchema }, async ({ path, ctx }) =>
      openProject(ctx.db, services, signedIn(ctx), path.projectId),
    );
    routes.add(
      'updateCodeProject',
      { body: updateCodeProjectRequestSchema, response: codeProjectSchema },
      async ({ path, body, ctx }) => {
        const updated = await updateProject(ctx.db, services, signedIn(ctx), path.projectId, body);
        const settings = body.settings ?? {};
        if (NETWORK_KEYS.some((key) => key in settings)) {
          // A4b.3: a sandbox already running gets the new network now; failing to reach its runner never fails the
          // change (the next ensure applies it).
          const project = await openForCode(ctx.db, services, signedIn(ctx), updated.id, 'read');
          await workspacesOf(services)
            .networkChanged(project)
            .catch((error: unknown) => {
              services.log.warn({ err: error, projectId: updated.id }, 'code: could not apply the new network now');
            });
          // This machine's own proxy for the project (the agent's browser, a sandbox without the internet): at once.
          await localEgressOf(services)
            ?.ensure(project)
            .catch((error: unknown) => {
              services.log.warn({ err: error, projectId: updated.id }, 'code: could not apply the new network now');
            });
        }
        return updated;
      },
    );
    // Deleting one (./projects-delete.ts). On the system handle, never inside a request transaction: letting go of
    // the project's hub job waits on the hub, and SQLite's one connection must not be held across a network call.
    routes.add('getCodeProjectDeletion', { response: codeProjectDeletionSchema, db: 'system' }, ({ path, ctx }) =>
      projectDeletion(ctx.services, signedIn(ctx), path.projectId),
    );
    routes.add('deleteCodeProject', { response: codeProjectDeletedSchema, db: 'system' }, ({ path, ctx }) =>
      deleteProject(ctx.services, signedIn(ctx), path.projectId, {
        ip: ctx.request.ip,
        beforeRows: async (projectId) => {
          await liveOf(ctx.services).endProject(projectId);
          workspacesOf(ctx.services).forget(projectId);
        },
      }),
    );

    routes.add('listCodeProjectMembers', { response: codeProjectMemberListSchema }, async ({ path, ctx }) =>
      listMembers(ctx.db, signedIn(ctx), path.projectId, services.db),
    );
    routes.add(
      'addCodeProjectMember',
      { body: addCodeProjectMemberRequestSchema, response: codeProjectMemberListSchema },
      async ({ path, body, ctx }) => {
        const principal = signedIn(ctx);
        await addMemberBy(ctx.db, services.db, services, principal, path.projectId, body);
        // The answer's names are read in the request's transaction, which holds the writer once the member is written
        // (on the system handle that read was the database guard's stale read, one per share). It names a person
        // from another organisation all the same: SQLite has no per-organisation view of `users` (core/db/tenancy.ts).
        return listMembers(ctx.db, principal, path.projectId);
      },
    );
    routes.add('removeCodeProjectMember', { response: null }, async ({ path, ctx }) => {
      await removeMember(ctx.db, services, signedIn(ctx), path.projectId, path.userId);
      return null;
    });
    routes.add('listShareablePeople', { response: shareablePeopleListSchema }, async ({ path, ctx }) =>
      listShareablePeople(ctx.db, services.db, signedIn(ctx), path.projectId),
    );

    // The project's areas (./areas: detect, confirm, ignore, rename, add, promote in place).
    registerAreaRoutes(routes, services);
  },
});
