/**
 * The tool library (A5.6, DESIGN § One agent runtime, tier 4 "Promotion"): a tool an agent wrote in a session is
 * promoted, after a person reviewed its script, to the project's or the organisation's library, as a new version.
 * Sessions are then offered the newest version, run only in the project's sandbox (./library-tools.ts).
 *
 *   getToolLibrary       the project's and the organisation's versions, and the sessions' written tools to review
 *   promoteWrittenTool   one candidate, naming the SHA-256 of the script the reviewer read
 *
 * Proof: ./verify-tool-promotion.ts (scripts/verify/tool-promotion.ts; the real runner), checks with mutants.
 */
import {
  libraryToolSchema,
  promoteWrittenToolRequestSchema,
  toolLibrarySchema,
} from '../../../src/api/worker/http/extensions.ts';
import { signedIn } from '../../core/http/routes.ts';
import { defineModule } from '../../core/module.ts';
import { getToolLibrary, promoteTool } from './library.ts';
import { writtenToolsOf } from './session.ts';
import { localRoutes } from '../../core/http/local-routes.ts';

const promoteLimit = { bucket: 'code.tools.promote', limit: 60, windowSeconds: 3600 } as const;

export const toolLibraryModule = defineModule({
  id: 'tool-library',
  migrations: new URL('./migrations/', import.meta.url),
  routes(base, services) {
    // Local mode: on the system handle (server/core/http/local-routes.ts).
    const routes = localRoutes(base, services);
    const written = writtenToolsOf(services);
    const ctxOf = (
      db: Parameters<typeof getToolLibrary>[0]['base'],
      principal: Parameters<typeof getToolLibrary>[0]['principal'],
      projectId: string,
    ) => ({
      base: db,
      services,
      principal,
      projectId,
      written: () => written.written(),
      reserved: () => written.reserved(),
    });
    routes.add('getToolLibrary', { response: toolLibrarySchema }, ({ path, ctx }) =>
      getToolLibrary(ctxOf(ctx.db, signedIn(ctx), path.projectId)),
    );
    routes.add(
      'promoteWrittenTool',
      { body: promoteWrittenToolRequestSchema, response: libraryToolSchema, rateLimit: promoteLimit },
      ({ path, body, ctx }) => promoteTool(ctxOf(ctx.db, signedIn(ctx), path.projectId), body),
    );
  },
});
