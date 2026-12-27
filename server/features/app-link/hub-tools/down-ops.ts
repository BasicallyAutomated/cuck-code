/**
 * The hub's two 2.3 down ops (./../../../../packages/sdk/src/hub/app-link/hub-tools.ts): a decision made at a HUB door
 * (its inbox, its approve page, its Code tab) or an expiry. The card held here follows it and its session gets the note
 * (never a continuation turn: the press was not in this app). Answered `{}`, also for a card this app does not hold
 * (another app of the same install's past, or one already forgotten): nothing to do then. A malformed request answers
 * `invalid` and does nothing.
 *
 * And at every new stream (`refreshOpenCards`): the open cards are read again, so a decision the hub sent while this
 * app was offline still reaches its card.
 *
 * Accounts phase 4b: a hub's decision moves only a card of its own link (another hub's card with that id is answered
 * `{}` and left as it was), and a link's new stream reads again only that link's cards.
 */
import {
  isAppLinkHubToolsOp,
  parseHubToolsRequest,
  type AppLinkActor,
  type AppLinkUpItem,
} from '../../../../packages/sdk/src/hub/app-link/index.ts';
import type { AppServices } from '../../../core/module.ts';
import {
  approvalCardId,
  heldCard,
  openCards,
  publishCardId,
  saveCard,
  withApprovalState,
  withStagedState,
} from './cards.ts';
import { refreshCard } from './decide.ts';
import { deliverNote } from './notes.ts';

/**
 * Answers a `hubTools.decided` / `builds.stagedDecided` request from the hub of the link `linkId`, or null when the
 * frame names another op.
 */
export async function answerHubToolsOp(
  services: AppServices,
  frame: { readonly requestId: string; readonly actor: AppLinkActor | null; readonly request: unknown },
  linkId: string,
): Promise<AppLinkUpItem | null> {
  const op = (frame.request as { op?: unknown } | null)?.op;
  if (typeof op !== 'string' || !isAppLinkHubToolsOp(op)) return null;
  const { requestId } = frame;
  const request = parseHubToolsRequest(frame.request);
  if (request === null)
    return {
      type: 'reply',
      requestId,
      ok: false,
      error: { code: 'invalid', message: `the ${op} request is malformed` },
    };
  try {
    if (request.op === 'hubTools.decided') {
      const held = await heldCard(services.db, approvalCardId(request.approval.approvalId));
      const card = held?.linkId === linkId ? held.card : null;
      if (
        card?.type === 'hub_approval' &&
        request.approval.outcome !== 'waiting' &&
        card.status !== request.approval.outcome
      ) {
        const next = withApprovalState(card, request.approval);
        await saveCard(services.db, next, services.now(), linkId);
        await deliverNote(services, next, false);
      }
    } else {
      const held = await heldCard(services.db, publishCardId(request.staged.publishId));
      const card = held?.linkId === linkId ? held.card : null;
      if (card?.type === 'hub_publish' && card.status !== request.staged.state) {
        const next = withStagedState(card, request.staged, services.now());
        await saveCard(services.db, next, services.now(), linkId);
        await deliverNote(services, next, false);
      }
    }
    return { type: 'reply', requestId, ok: true, result: {} };
  } catch (error) {
    services.log.warn({ err: error, op }, 'app-link: a hub card decision could not be kept');
    return {
      type: 'reply',
      requestId,
      ok: false,
      error: { code: 'failed', message: 'the decision could not be kept' },
    };
  }
}

/** Reads every open card of the link `linkId` again (at its new stream's start), from its own hub. */
export async function refreshOpenCards(services: AppServices, linkId: string): Promise<void> {
  for (const card of await openCards(services.db, linkId)) {
    // Every open card, the claimed ones too: a relay that died left them `deciding` / `publishing` (decide.ts).
    await refreshCard(services, card, linkId);
  }
}
