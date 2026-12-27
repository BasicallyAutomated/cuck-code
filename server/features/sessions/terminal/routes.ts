/**
 * Terminal mode's endpoints (src/api/contract/session-terminal.ts, ./service.ts): `getCodeSessionTerminal`,
 * `openCodeSessionTerminal` and `closeCodeSessionTerminal`. Every handler is `db: 'system'` and opens its own short
 * tenant transactions, like the rest of the sessions module (a terminal runs on beyond the request).
 */
import {
  codeSessionTerminalSchema,
  openCodeSessionTerminalRequestSchema,
} from '../../../../src/api/worker/http/session-terminal.ts';
import { notFound } from '../../../core/errors.ts';
import { signedIn, type Routes } from '../../../core/http/routes.ts';
import { isUuid } from '../../../core/ids.ts';
import type { AppServices } from '../../../core/module.ts';
import { refuseOutsideEngine } from '../outside-engines.ts';
import { closeSessionTerminal, openSessionTerminal, sessionTerminalView } from './service.ts';

export function addSessionTerminalRoutes(routes: Routes, services: AppServices): void {
  routes.add('getCodeSessionTerminal', { db: 'system', response: codeSessionTerminalSchema }, async ({ path, ctx }) => {
    const principal = signedIn(ctx);
    if (!isUuid(path.sessionId)) throw notFound('The session');
    return sessionTerminalView(services, principal, path.sessionId);
  });
  routes.add(
    'openCodeSessionTerminal',
    // Opening twice answers the terminal already open: a retried request never starts a second program.
    {
      db: 'system',
      body: openCodeSessionTerminalRequestSchema,
      response: codeSessionTerminalSchema,
      idempotent: false,
    },
    async ({ path, body, ctx }) => {
      const principal = signedIn(ctx);
      if (!isUuid(path.sessionId)) throw notFound('The session');
      // Its program (Claude Code, or this app's CLI) runs on this machine unconfined: an admin's only (accounts phase 5).
      refuseOutsideEngine(principal);
      return openSessionTerminal(services, principal, path.sessionId, body);
    },
  );
  routes.add(
    'closeCodeSessionTerminal',
    { db: 'system', response: codeSessionTerminalSchema },
    async ({ path, ctx }) => {
      const principal = signedIn(ctx);
      if (!isUuid(path.sessionId)) throw notFound('The session');
      return closeSessionTerminal(services, principal, path.sessionId);
    },
  );
}
