/**
 * Typing into a terminal from the hub (hub API 2.2, capability `terminalInput`): `terminals.input` and
 * `terminals.resize` do what the person's own realtime `code.terminal.input` / `code.terminal.resize` actions do
 * (../../code/terminal-actions.ts), for a terminal the hub OPENED through the link (`api.call POST
 * /v1/code/projects/:id/terminals`, noted by the relay: the same rule its output relay uses). Any other terminal,
 * and one of a hidden project, is `not_found`; a link that did not agree the capability is answered `unsupported`.
 * Keystrokes stay in order: the dispatcher orders the ops of one terminal (../dispatch.ts).
 */
import type { AppLinkTerminalAction } from '../../../../packages/sdk/src/hub/app-link/index.ts';
import type { AppServices } from '../../../core/module.ts';
import { localPrincipal } from '../../auth/local.ts';
import { liveOf } from '../../code/module.ts';
import type { EventRelay } from '../events.ts';
import { assertVisible, refuse } from '../remote.ts';

export type TerminalRequest =
  | { readonly op: 'terminals.input'; readonly projectId: string; readonly terminalId: string; readonly data: string }
  | {
      readonly op: 'terminals.resize';
      readonly projectId: string;
      readonly terminalId: string;
      readonly cols: number;
      readonly rows: number;
    };

export async function terminalAction(
  services: AppServices,
  relay: EventRelay,
  request: TerminalRequest,
): Promise<AppLinkTerminalAction> {
  if (!relay.agreed('terminalInput')) throw refuse('unsupported', `this link does not offer ${request.op}`);
  await assertVisible(services, [request.projectId]);
  if (!relay.openedThroughLink(request.projectId, request.terminalId)) {
    throw refuse('not_found', 'no such terminal opened through the link');
  }
  const { userId } = await localPrincipal(services.db, services.now());
  const live = liveOf(services);
  try {
    if (request.op === 'terminals.input') {
      await live.input(request.projectId, userId, request.terminalId, request.data);
    } else {
      await live.resize(request.projectId, userId, request.terminalId, request.cols, request.rows);
    }
  } catch {
    // The terminal ended and was forgotten (or lives in another process of this app): it is gone for the hub too.
    throw refuse('not_found', 'the terminal is gone');
  }
  return { projectId: request.projectId, terminalId: request.terminalId };
}
