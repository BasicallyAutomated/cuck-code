/**
 * The chat strip's endpoints (./chat-strip.ts): `listCodeChatStrip` and `markCodeSessionSeen`. Both are
 * `db: 'system'` and open their own short tenant transactions, like the rest of the sessions module.
 */
import * as z from 'zod';
import { listCodeChatStripResultSchema, markCodeSessionSeenResultSchema } from '../../../src/api/worker/http/code.ts';
import { cursor, exactPartial } from '../../../src/api/worker/schemas.ts';
import { notFound } from '../../core/errors.ts';
import { signedIn, type Routes } from '../../core/http/routes.ts';
import { isUuid } from '../../core/ids.ts';
import type { AppServices } from '../../core/module.ts';
import { CHAT_STRIP_MAX_LIMIT, listChatStrip, markSessionSeen } from './chat-strip.ts';

const chatStripQuery = z.object(
  exactPartial({ limit: z.coerce.number().int().min(1).max(CHAT_STRIP_MAX_LIMIT), before: cursor }),
);

export function addChatStripRoutes(routes: Routes, services: AppServices): void {
  routes.add(
    'listCodeChatStrip',
    { db: 'system', query: chatStripQuery, response: listCodeChatStripResultSchema },
    ({ query, ctx }) => listChatStrip(services, signedIn(ctx), query),
  );
  routes.add('markCodeSessionSeen', { db: 'system', response: markCodeSessionSeenResultSchema }, ({ path, ctx }) => {
    if (!isUuid(path.sessionId)) throw notFound('The session');
    return markSessionSeen(services, signedIn(ctx), path.sessionId);
  });
}
