/**
 * Project memory documents (A2b.2; DESIGN § Long-horizon › Additions 2). The rules: ./service.ts; a session's edges:
 * ./session.ts; the agent's tools: ./tools.ts.
 *
 *   listCodeProjectDocuments        the four documents' current versions (whoever reaches the project's notes)
 *   getCodeProjectDocument          one document with its versions
 *   getCodeProjectDocumentVersion   one older version's text
 *   updateCodeProjectDocument       a person's edit: a new version (`conflict` on a stale base version)
 *
 * The caller is the memory module's (`callerOf` over the projects the person belongs to), so the documents and the
 * project-anchored memory notes are seen by exactly the same people. Removing it: delete this folder and its line
 * in server/features/index.ts.
 */
import type { ProjectDocumentKind } from '../../../../src/api/contract/index.ts';
import {
  projectDocumentDetailSchema,
  projectDocumentKindSchema,
  projectDocumentsSchema,
  projectDocumentVersionSchema,
  updateProjectDocumentRequestSchema,
} from '../../../../src/api/worker/http/project-documents.ts';
import type { Kysely } from 'kysely';
import type { Principal } from '../../../core/auth/principal.ts';
import type { CoreTables } from '../../../core/db/database.ts';
import { notFound, validation } from '../../../core/errors.ts';
import { signedIn, type HandlerContext } from '../../../core/http/routes.ts';
import { isUuid } from '../../../core/ids.ts';
import { defineModule, type AppServices } from '../../../core/module.ts';
import { callerOf } from '../engine.ts';
import { projectIdsFromMembership } from '../project-membership.ts';
import { documentsDb } from './repo.ts';
import { ProjectDocumentsService } from './service.ts';

export interface DocumentsModuleOptions {
  readonly projectIdsFor?: (
    principal: Principal,
    services: AppServices,
    within?: Kysely<CoreTables>,
  ) => Promise<readonly string[]>;
}

const kindOf = (value: string): ProjectDocumentKind => {
  const parsed = projectDocumentKindSchema.safeParse(value);
  if (!parsed.success) throw notFound('That document');
  return parsed.data;
};

export function createDocumentsModule(options: DocumentsModuleOptions = {}) {
  const projectIdsFor = options.projectIdsFor ?? projectIdsFromMembership;
  async function open(ctx: HandlerContext, projectId: string) {
    const principal = signedIn(ctx);
    const orgId = principal.org?.id;
    if (orgId === undefined) throw validation('Pick an organisation first.');
    if (!isUuid(projectId)) throw notFound('The project');
    const caller = callerOf(principal, await projectIdsFor(principal, ctx.services, ctx.db));
    const service = new ProjectDocumentsService(documentsDb(ctx.db), orgId, ctx.services.now);
    return { principal, caller, service, canEdit: await service.canWrite(caller, projectId) };
  }
  async function detail(ctx: HandlerContext, projectId: string, kind: ProjectDocumentKind) {
    const { caller, service, canEdit } = await open(ctx, projectId);
    const { current, versions } = await service.versions(caller, projectId, kind);
    return { projectId, kind, current, versions, canEdit };
  }
  return defineModule({
    id: 'memory-documents',
    migrations: new URL('./migrations/', import.meta.url),
    routes(routes) {
      routes.add('listCodeProjectDocuments', { response: projectDocumentsSchema }, async ({ path, ctx }) => {
        const { caller, service, canEdit } = await open(ctx, path.projectId);
        const current = await service.current(caller, path.projectId);
        return {
          projectId: path.projectId,
          documents: current.map(({ kind, current: version }) => {
            if (version === null) return { kind, current: null, excerpt: '' };
            const { body, ...info } = version;
            return { kind, current: info, excerpt: body.split('\n').slice(0, 3).join('\n').slice(0, 400) };
          }),
          canEdit,
        };
      });
      routes.add('getCodeProjectDocument', { response: projectDocumentDetailSchema }, ({ path, ctx }) =>
        detail(ctx, path.projectId, kindOf(path.kind)),
      );
      routes.add('getCodeProjectDocumentVersion', { response: projectDocumentVersionSchema }, async ({ path, ctx }) => {
        const version = Number(path.version);
        if (!Number.isInteger(version) || version < 1) throw notFound('That version');
        const { caller, service } = await open(ctx, path.projectId);
        return service.version(caller, path.projectId, kindOf(path.kind), version);
      });
      routes.add(
        'updateCodeProjectDocument',
        { body: updateProjectDocumentRequestSchema, response: projectDocumentDetailSchema },
        async ({ path, body, ctx }) => {
          const kind = kindOf(path.kind);
          const { principal, caller, service } = await open(ctx, path.projectId);
          await service.write(caller, {
            projectId: path.projectId,
            kind,
            body: body.body,
            baseVersion: body.baseVersion,
            author: { kind: 'person', id: principal.userId, sessionId: null },
          });
          return detail(ctx, path.projectId, kind);
        },
      );
    },
  });
}

export const documentsModule = createDocumentsModule();
