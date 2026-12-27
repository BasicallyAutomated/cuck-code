/**
 * Hooks (A5.2, Claude Code parity): a code project's commands at PreToolUse, PostToolUse, Stop, SessionStart and
 * UserPromptSubmit, run in the project's sandbox and never on the server (./port.ts), and an imported hook kept off
 * until a person reviews its exact command (./service.ts, and the table's own check).
 *
 *   listCodeHooks / createCodeHook / updateCodeHook / deleteCodeHook   the project's hooks (writes: managers)
 *   reviewCodeHook    a person names the SHA-256 of the command they read and turns it on (or leaves it off)
 *   importCodeHooks   Claude Code's `hooks` settings block, as hooks that are off and unreviewed
 *
 * Proof: ./verify-hooks.ts (scripts/verify/hooks.ts; the real runner and a container), each check with a mutant.
 */
import {
  codeHookListSchema,
  codeHookPatchSchema,
  codeHookSchema,
  extensionGoneSchema,
  importCodeHooksRequestSchema,
  reviewCodeHookRequestSchema,
  saveCodeHookRequestSchema,
} from '../../../src/api/worker/http/extensions.ts';
import { signedIn, type HandlerContext } from '../../core/http/routes.ts';
import { defineModule, type AppServices } from '../../core/module.ts';
import { createHook, deleteHook, importHooks, listHooks, reviewHook, updateHook } from './service.ts';
import { localRoutes } from '../../core/http/local-routes.ts';

const writeLimit = { bucket: 'code.hooks.write', limit: 120, windowSeconds: 3600 } as const;

const ctxOf = (ctx: HandlerContext, services: AppServices, projectId: string) => ({
  base: ctx.db,
  services,
  principal: signedIn(ctx),
  projectId,
});

export const hooksModule = defineModule({
  id: 'hooks',
  migrations: new URL('./migrations/', import.meta.url),
  routes(base, services) {
    // Local mode: on the system handle (server/core/http/local-routes.ts).
    const routes = localRoutes(base, services);
    routes.add('listCodeHooks', { response: codeHookListSchema }, ({ path, ctx }) =>
      listHooks(ctxOf(ctx, services, path.projectId)),
    );
    routes.add(
      'createCodeHook',
      { body: saveCodeHookRequestSchema, response: codeHookSchema, rateLimit: writeLimit },
      ({ path, body, ctx }) => createHook(ctxOf(ctx, services, path.projectId), body),
    );
    routes.add(
      'updateCodeHook',
      { body: codeHookPatchSchema, response: codeHookSchema, rateLimit: writeLimit },
      ({ path, body, ctx }) => updateHook(ctxOf(ctx, services, path.projectId), path.hookId, body),
    );
    routes.add(
      'reviewCodeHook',
      { body: reviewCodeHookRequestSchema, response: codeHookSchema, rateLimit: writeLimit },
      ({ path, body, ctx }) => reviewHook(ctxOf(ctx, services, path.projectId), path.hookId, body),
    );
    routes.add(
      'importCodeHooks',
      { body: importCodeHooksRequestSchema, response: codeHookListSchema, rateLimit: writeLimit },
      ({ path, body, ctx }) => importHooks(ctxOf(ctx, services, path.projectId), body.settingsJson, body.source),
    );
    routes.add('deleteCodeHook', { response: extensionGoneSchema, rateLimit: writeLimit }, ({ path, ctx }) =>
      deleteHook(ctxOf(ctx, services, path.projectId), path.hookId),
    );
  },
});
