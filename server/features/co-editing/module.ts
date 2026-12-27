/**
 * The co-editing module (A4g.9): a project's shared live copies over HTTP, from src/api/contract/co-editing.ts.
 *
 *   GET /v1/code/projects/:projectId/shared-files          every file agents share now (who, claims, last checks)
 *   GET /v1/code/projects/:projectId/shared-files/file     one of them with its text (`?path=`)
 *
 * Read: anyone who can open the project (A1.13's `read`). Agents edit through their co-edit tools (./tool-port.ts);
 * people edit through ./people-routes.ts (A4g.10). Shared copies live in the app's memory (they are live and worth nothing once
 * written and left). Removing it: delete this folder and its line in server/features/index.ts.
 */
import {
  codeSharedFileDetailSchema,
  codeSharedFileListSchema,
  codeSharedFileQuerySchema,
} from '../../../src/api/worker/http/co-editing.ts';
import type { CodeSharedFile, CodeSharedFileDetail } from '../../../src/api/contract/index.ts';
import { notFound } from '../../core/errors.ts';
import { signedIn } from '../../core/http/routes.ts';
import { defineModule } from '../../core/module.ts';
import { openForCode } from '../code/workspace.ts';
import type { PersonRecord } from './people.ts';
import type { SharedFileView } from './types.ts';
import { addPeopleRoutes } from './people-routes.ts';
import { coEditingOf } from './workspace.ts';

const iso = (ms: number): string => new Date(ms).toISOString();

export function sharedFileOf(view: SharedFileView, people: readonly PersonRecord[]): CodeSharedFile {
  return {
    path: view.path,
    featureId: view.featureId,
    revision: view.revision,
    writtenRevision: view.writtenRevision,
    lastCommit: view.lastCommit,
    checking: view.checking,
    participants: view.participants.map((p) => ({ agentId: p.agentId, name: p.name, joinedAt: iso(p.joinedAt) })),
    people: people.map((person) => ({
      id: person.id,
      name: person.name,
      slot: person.slot,
      joinedAt: iso(person.joinedAt),
      cursor: person.cursor,
    })),
    claims: view.claims.map((claim) => ({ ...claim, expiresAt: iso(claim.expiresAt) })),
    lastCheck: view.lastCheck,
  };
}

export const coEditingModule = defineModule({
  id: 'co-editing',
  routes(routes, app) {
    routes.add('listCodeSharedFiles', { response: codeSharedFileListSchema }, async ({ path, ctx }) => {
      const project = await openForCode(ctx.db, ctx.services, signedIn(ctx), path.projectId, 'read');
      const service = coEditingOf(app).service;
      // One row per path (the page picks a file by its path): the project folder's copy, else a lane worktree's.
      return {
        data: service
          .list(project.id)
          .filter((file) => service.find(project.id, file.path) === file)
          .map((file) => sharedFileOf(file.view(), file.people())),
      };
    });
    routes.add(
      'getCodeSharedFile',
      { query: codeSharedFileQuerySchema, response: codeSharedFileDetailSchema },
      async ({ path, query, ctx }): Promise<CodeSharedFileDetail> => {
        const project = await openForCode(ctx.db, ctx.services, signedIn(ctx), path.projectId, 'read');
        let file;
        try {
          file = coEditingOf(app).service.find(project.id, query.path);
        } catch {
          file = null;
        }
        if (file === null) throw notFound('That shared file');
        const view = file.view();
        return { ...sharedFileOf(view, file.people()), text: view.text };
      },
    );
    addPeopleRoutes(routes, app);
  },
  http(fastify, services) {
    fastify.addHook('preClose', async () => {
      await coEditingOf(services).close();
    });
  },
});
