/**
 * Hub-linked workers over the link (capability `hubWorkers`, ../../../../packages/sdk/src/hub/app-link/hub-workers.ts):
 * the hub's `workers.pairingCode`, `workers.status`, `workers.stop` and `workers.resume`, checked with the wire's own
 * strict parser and answered by the machines module (../../machines/hub-workers.ts). A malformed request answers
 * `invalid` and does nothing. Nothing here logs a request or an answer: a pairing code reaches only the reply.
 */
import {
  isAppLinkHubWorkerOp,
  parseHubWorkersRequest,
  type AppLinkActor,
  type AppLinkJson,
  type AppLinkUpItem,
} from '../../../../packages/sdk/src/hub/app-link/index.ts';
import type { AppServices } from '../../../core/module.ts';
import { HubWorkerRefusal } from '../../machines/hub-workers.ts';
import { hubWorkersOf } from '../../machines/module.ts';
import { isPrimaryLink, LINK_ROW_ID } from '../repo.ts';
import { appLinkSeams } from '../seams.ts';

/**
 * Answers a `workers.*` request from the hub of the link `linkId`, or null when the frame names another op. Accounts
 * phase 4b: a code and a status are that hub's agents' (../../machines/hub-workers.ts); while hub-linked workers are the
 * primary link's only (../seams.ts › primaryOnly) another hub's ops are refused. Every hub's stop and resume, the
 * primary's included, reach only its own workers (`stopLink`, `resumeLink`; 2026-12-05, the primary's
 * 2026-12-06): never another hub's or the person's own, and no hub turns "Accept workers" (the person's own switch) on
 * or off.
 */
export async function answerHubWorkersOp(
  services: AppServices,
  frame: { readonly requestId: string; readonly actor: AppLinkActor | null; readonly request: unknown },
  linkId: string = LINK_ROW_ID,
): Promise<AppLinkUpItem | null> {
  const op = (frame.request as { op?: unknown } | null)?.op;
  if (typeof op !== 'string' || !isAppLinkHubWorkerOp(op)) return null;
  const { requestId } = frame;
  const refused = (code: string, message: string): AppLinkUpItem => ({
    type: 'reply',
    requestId,
    ok: false,
    error: { code, message },
  });
  const primary = await isPrimaryLink(services.db, linkId);
  if (!primary && appLinkSeams.primaryOnly().has('hubWorkers'))
    return refused('unsupported', 'hub-linked workers are paired through the first AutoHUB linked to this app');
  const request = parseHubWorkersRequest(frame.request);
  if (request === null) return refused('invalid', `the ${op} request is malformed`);
  const workers = hubWorkersOf(services);
  if (workers === undefined) return refused('unsupported', 'this app has no workers to pair yet');
  const actor = frame.actor?.subject ?? 'hub';
  try {
    const result =
      request.op === 'workers.pairingCode'
        ? await workers.pairingCode({ autohubDeviceId: request.autohubDeviceId, hostname: request.hostname }, linkId)
        : request.op === 'workers.status'
          ? await workers.status(request.autohubDeviceIds, linkId)
          : request.op === 'workers.stop'
            ? await workers.stopLink(actor, linkId)
            : await workers.resumeLink(actor, linkId);
    return { type: 'reply', requestId, ok: true, result: result as unknown as AppLinkJson };
  } catch (error) {
    if (error instanceof HubWorkerRefusal) return refused(error.code, error.message);
    // The op only: never the request (a status names agents, an answer would carry a code).
    services.log.warn({ err: error, op }, 'app-link: a hub workers request failed');
    return refused('failed', 'the request failed');
  }
}
