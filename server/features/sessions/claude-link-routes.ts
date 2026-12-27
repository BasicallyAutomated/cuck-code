/**
 * The linked-folder and transcript-registration endpoints (./claude-links.ts): `listCodeFolderLinks`,
 * `putCodeFolderLink` and `registerClaudeTranscript`. Every handler is `db: 'system'` and opens its own short tenant
 * transactions, like the rest of the sessions module.
 */
import {
  codeFolderLinkListSchema,
  codeFolderLinkSchema,
  putCodeFolderLinkRequestSchema,
  registerClaudeTranscriptRequestSchema,
  registerClaudeTranscriptResultSchema,
} from '../../../src/api/worker/http/code.ts';
import { stat } from 'node:fs/promises';
import type { Principal } from '../../core/auth/principal.ts';
import { notFound, validation } from '../../core/errors.ts';
import { signedIn, type Routes } from '../../core/http/routes.ts';
import { withTenant } from '../../core/db/tenancy.ts';
import type { AppServices } from '../../core/module.ts';
import { modulesRun } from '../../core/running-modules.ts';
import { openForCode } from '../code/workspace.ts';
import { folderLinksOf, putFolderLink, registerTranscript, sessionOfTranscript } from './claude-links.ts';
import { confineTranscript } from './claude-transcript-place.ts';
import { linksChanged, syncClaudeTranscriptsOnce } from './claude-transcripts.ts';

const ownerOf = (principal: Principal) => ({ userId: principal.userId, orgId: principal.org?.id ?? null });

export function addClaudeLinkRoutes(routes: Routes, services: AppServices): void {
  const linking = (): void => {
    if (!modulesRun(services, ['engines'])) throw notFound('Linked folders');
  };

  routes.add('listCodeFolderLinks', { db: 'system', response: codeFolderLinkListSchema }, async ({ ctx }) => {
    const principal = signedIn(ctx);
    if (!modulesRun(services, ['engines'])) return { links: [] };
    const links = await withTenant(services.db, ownerOf(principal), (db) => folderLinksOf(db, principal.userId));
    return { links: [...links] };
  });

  routes.add(
    'putCodeFolderLink',
    { db: 'system', body: putCodeFolderLinkRequestSchema, response: codeFolderLinkSchema },
    async ({ path, body, ctx }) => {
      const principal = signedIn(ctx);
      linking();
      const link = await withTenant(services.db, ownerOf(principal), async (db) => {
        const project = await openForCode(db, services, principal, path.projectId, 'read');
        return putFolderLink(db, principal.userId, project.id, body.folder, services.now());
      });
      // A new link may match transcripts nothing matched before: the next pass looks at them again.
      linksChanged(services, principal.userId);
      return link;
    },
  );

  routes.add(
    'registerClaudeTranscript',
    {
      db: 'system',
      body: registerClaudeTranscriptRequestSchema,
      response: registerClaudeTranscriptResultSchema,
      idempotent: false,
    },
    async ({ path, body, ctx }) => {
      const principal = signedIn(ctx);
      linking();
      const project = await withTenant(services.db, ownerOf(principal), (db) =>
        openForCode(db, services, principal, path.projectId, 'read'),
      );
      // Only a file in one of the person's own Claude folders, refused before anything looks at it
      // (./claude-transcript-place.ts): never an existence check or a read of anybody else's file.
      const place = await confineTranscript(services, principal, body.transcriptPath);
      // Claude Code may not have written the file yet at SessionStart; once there, it must be a file.
      const info = await stat(place.path).catch(() => null);
      if (info !== null && !info.isFile()) throw validation('The transcript is not a file.');
      const answer = await registerTranscript(
        services,
        principal,
        project.id,
        { ...body, transcriptPath: place.path },
        () => place.account,
      );
      // Read what is there now (a SessionEnd's registration finds the whole run); a failed read waits for the timer.
      if (info === null) return answer;
      await syncClaudeTranscriptsOnce(services, principal, { projectId: project.id }).catch((error: unknown) => {
        services.log.warn({ err: error }, 'sessions: a registered Claude Code transcript was not read yet');
      });
      return { ...answer, sessionId: await sessionOfTranscript(services, principal, place.path) };
    },
  );
}
