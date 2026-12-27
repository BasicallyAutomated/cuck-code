/**
 * Sharing a chat on sessions by link (./shares.ts): the sharing contract's endpoints, a session id being the
 * conversation it is. `db: 'system'`: each read and write is its own short statement, like the rest of the module.
 */
import { conversationSchema } from '../../../src/api/worker/http/chat.ts';
import {
  conversationShareSchema,
  shareConversationRequestSchema,
  sharedConversationSchema,
} from '../../../src/api/worker/http/sharing.ts';
import { notFound } from '../../core/errors.ts';
import { signedIn, type Routes } from '../../core/http/routes.ts';
import { isUuid } from '../../core/ids.ts';
import type { AppServices } from '../../core/module.ts';
import { continueShared, sessionShareOf, sharedSession, shareSession, unshareSession } from './shares.ts';

/** A conversation id that can be a session's (anything else is no chat on sessions). */
function sessionIdOf(conversationId: string): string {
  if (!isUuid(conversationId)) throw notFound('The conversation');
  return conversationId;
}

export function addShareRoutes(routes: Routes, services: AppServices): void {
  routes.add('getConversationShare', { db: 'system', response: conversationShareSchema }, ({ path, ctx }) =>
    sessionShareOf(services, signedIn(ctx), sessionIdOf(path.conversationId)),
  );
  routes.add(
    'shareConversation',
    { db: 'system', body: shareConversationRequestSchema, response: conversationShareSchema },
    ({ path, body, ctx }) => shareSession(services, signedIn(ctx), sessionIdOf(path.conversationId), body),
  );
  routes.add('unshareConversation', { db: 'system', response: conversationShareSchema }, ({ path, ctx }) =>
    unshareSession(services, signedIn(ctx), sessionIdOf(path.conversationId)),
  );
  routes.add('getSharedConversation', { db: 'system', response: sharedConversationSchema }, ({ path, ctx }) =>
    sharedSession(services, signedIn(ctx), path.token),
  );
  routes.add('continueSharedConversation', { db: 'system', response: conversationSchema }, ({ ctx }) => {
    signedIn(ctx);
    return continueShared();
  });
}
