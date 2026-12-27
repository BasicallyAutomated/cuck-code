/**
 * The person's presses on a session's hub cards (hub API 2.3, §6 and §8.2), and a card read as it stands now.
 *
 * Person-only: a press is refused when it comes from the hub (`isHubCall`: the hub's `api.call` can never approve
 * its own proposal), from anything that is not the person at this machine (another credential's principal), when it
 * does not carry the person's press key (../../../core/auth/person-press.ts: the launch token alone is what a
 * session's own Bash could send, so it never presses), and for any id this app holds no card for. The card is CLAIMED first (`waiting → deciding`, a guarded move: two presses relay
 * one), then the press is relayed over the link, bound to the preview hash (or the staged zip's) the card showed.
 * Whatever the hub answers, the card follows it, and the session gets its note (./notes.ts).
 *
 * Accounts phase 4b: a card's press, read and refresh go to the hub of the card's own link (./cards.ts › heldCard),
 * never to another paired hub.
 */
import type { FastifyRequest } from 'fastify';
import {
  AppLinkError,
  type AppLinkHubApprovalState,
  type AppLinkStagedBuildState,
} from '../../../../packages/sdk/src/hub/app-link/index.ts';
import type {
  DecideHubApprovalRequest,
  DecideHubPublishRequest,
  HubApprovalPart,
  HubCard,
  HubPublishPart,
} from '../../../../src/api/contract/index.ts';
import { carriesPersonPress } from '../../../core/auth/person-press.ts';
import { LOCAL_SESSION_ID, type Principal } from '../../../core/auth/principal.ts';
import { conflict, forbidden, HttpError, notFound } from '../../../core/errors.ts';
import type { AppServices } from '../../../core/module.ts';
import { isHubCall } from '../hub-calls.ts';
import { hubClientOf } from '../hub-reads.ts';
import { moveClientOf } from '../transfers/client.ts';
import {
  approvalCardId,
  heldCard,
  moveCard,
  OPEN_STATUSES,
  publishCardId,
  saveCard,
  withApprovalState,
  withStagedState,
} from './cards.ts';
import { deliverNote } from './notes.ts';
import { hubCardSeams } from './seams.ts';

/** The press must be the person's own (see the header); throws otherwise. */
export function assertPersonPress(principal: Principal, request: Pick<FastifyRequest, 'headers'>): void {
  if (hubCardSeams.refuseHubCalls() && isHubCall(request))
    throw forbidden('Only the person presses a hub card; the hub cannot.');
  if (hubCardSeams.personOnly() && principal.sessionId !== LOCAL_SESSION_ID)
    throw forbidden('Only the person at this computer presses a hub card.');
  if (hubCardSeams.pressBound() && !carriesPersonPress(request.headers))
    throw forbidden(
      'Press this card in the app’s window or on the signed-in page, or in AutoHUB: this client cannot press it.',
    );
}

function unreachable(error: unknown): HttpError {
  if (error instanceof AppLinkError && error.status >= 400 && error.status < 500)
    return conflict(`The hub refused (${error.code}): ${error.message}`);
  return new HttpError('unavailable', 'The hub could not be reached; nothing was decided.', { retryable: true });
}

/** A card of the link `linkId` moved by an outcome: kept, and its session told once it ended. */
async function settle(services: AppServices, card: HubCard, pressedHere: boolean, linkId: string): Promise<HubCard> {
  await saveCard(services.db, card, services.now(), linkId);
  if (!OPEN_STATUSES.includes(card.status)) await deliverNote(services, card, pressedHere);
  return card;
}

export async function decideApproval(
  services: AppServices,
  approvalId: string,
  body: DecideHubApprovalRequest,
): Promise<HubApprovalPart> {
  const held = await heldCard(services.db, approvalCardId(approvalId));
  const card = held?.card;
  if (held === null || card?.type !== 'hub_approval') throw notFound('The card');
  if (card.status !== 'waiting') throw conflict('This card was already decided.');
  if (hubCardSeams.bindHash() && body.previewHash !== card.previewHash)
    throw conflict('The card changed: look at it again.');
  if (!(await moveCard(services.db, 'waiting', { ...card, status: 'deciding' }, services.now())))
    throw conflict('This card is being decided.');
  return relayed(card.id, () => relayApproval(services, card, approvalId, body, held.linkId));
}

async function relayApproval(
  services: AppServices,
  card: HubApprovalPart,
  approvalId: string,
  body: DecideHubApprovalRequest,
  linkId: string,
): Promise<HubApprovalPart> {
  const client = await hubClientOf(services, undefined, undefined, linkId);
  let state: AppLinkHubApprovalState;
  try {
    if (client === null) throw new AppLinkError(0, 'not-linked', 'This app is not linked to a hub.');
    state = await client.decideHubApproval(approvalId, { decision: body.decision, previewHash: body.previewHash });
  } catch (error) {
    // Closed at the hub already (another door, expiry): the card follows the hub's own state.
    if (error instanceof AppLinkError && error.code === 'approval-closed' && client !== null) {
      const known = (await client.hubApprovals([approvalId]).catch(() => null))?.approvals[0];
      if (known !== undefined)
        return (await settle(services, withApprovalState(card, known), true, linkId)) as HubApprovalPart;
    }
    await saveCard(services.db, card, services.now(), linkId);
    throw unreachable(error);
  }
  return (await settle(services, withApprovalState(card, state), true, linkId)) as HubApprovalPart;
}

export async function decidePublish(
  services: AppServices,
  publishId: string,
  body: DecideHubPublishRequest,
): Promise<HubPublishPart> {
  const held = await heldCard(services.db, publishCardId(publishId));
  const card = held?.card;
  if (held === null || card?.type !== 'hub_publish') throw notFound('The card');
  if (card.status !== 'staged') throw conflict('This card was already decided.');
  if (hubCardSeams.bindZip() && body.zipSha256 !== card.zipSha256)
    throw conflict('The card changed: look at it again.');
  if (!(await moveCard(services.db, 'staged', { ...card, status: 'publishing', reason: null }, services.now())))
    throw conflict('This card is being decided.');
  return relayed(card.id, () => relayPublish(services, card, publishId, body, held.linkId));
}

async function relayPublish(
  services: AppServices,
  card: HubPublishPart,
  publishId: string,
  body: DecideHubPublishRequest,
  linkId: string,
): Promise<HubPublishPart> {
  const moves = await moveClientOf(services, linkId);
  let state: AppLinkStagedBuildState;
  try {
    if (moves === null) throw new AppLinkError(0, 'not-linked', 'This app is not linked to a hub.');
    state = await moves.confirmStagedBuild(publishId, { decision: body.decision, zipSha256: body.zipSha256 });
  } catch (error) {
    if (error instanceof AppLinkError && error.code === 'business-storage-limit') {
      // Back to staged with the reason: the person frees space and presses again before it expires.
      const back: HubPublishPart = {
        ...card,
        reason: 'The organization’s storage limit at the hub has no room for this build.',
      };
      await saveCard(services.db, back, services.now(), linkId);
      return back;
    }
    if (error instanceof AppLinkError && error.code === 'publish-closed' && moves !== null) {
      const known = (await moves.stagedBuilds([publishId]).catch(() => null))?.builds[0];
      if (known !== undefined)
        return (await settle(services, withStagedState(card, known, services.now()), true, linkId)) as HubPublishPart;
    }
    await saveCard(services.db, card, services.now(), linkId);
    throw unreachable(error);
  }
  return (await settle(services, withStagedState(card, state, services.now()), true, linkId)) as HubPublishPart;
}

/**
 * The cards whose press this process is relaying now: their `deciding` / `publishing` is live. A claimed card NOT in
 * here was left so by a relay that died (a restart, a lost answer): a read or a refresh asks the hub where it stands.
 */
const relaying = new Set<string>();

async function relayed<T>(cardId: string, run: () => Promise<T>): Promise<T> {
  relaying.add(cardId);
  try {
    return await run();
  } finally {
    relaying.delete(cardId);
  }
}

/** A card as it stands now: an open one is asked of the hub (best effort; the card held here otherwise). */
export async function readCard(services: AppServices, cardId: string): Promise<HubCard> {
  const held = await heldCard(services.db, cardId);
  if (held === null) throw notFound('The card');
  const { card } = held;
  if (!OPEN_STATUSES.includes(card.status) || relaying.has(card.id)) return card;
  return refreshCard(services, card, held.linkId);
}

/**
 * Asks the hub where an open card stands, and keeps the answer (a hub door's decision missed while offline). A card
 * left claimed by a relay that died goes back to `waiting` / `staged` while the hub still holds it open (its buttons
 * come back), or to the hub's own end. Only the hub of the card's link `linkId` is asked.
 */
export async function refreshCard(services: AppServices, card: HubCard, linkId: string): Promise<HubCard> {
  if (relaying.has(card.id)) return card;
  try {
    if (card.type === 'hub_approval') {
      const client = await hubClientOf(services, undefined, undefined, linkId);
      const state = (await client?.hubApprovals([card.approvalId]))?.approvals[0];
      if (state === undefined) return card;
      if (state.outcome === 'waiting') {
        if (card.status !== 'deciding') return card;
        const back: HubApprovalPart = { ...card, status: 'waiting' };
        return (await moveCard(services.db, 'deciding', back, services.now())) ? back : card;
      }
      return await settle(services, withApprovalState(card, state), false, linkId);
    }
    const moves = await moveClientOf(services, linkId);
    const state = (await moves?.stagedBuilds([card.publishId]))?.builds[0];
    if (state === undefined || state.state === 'publishing') return card;
    if (state.state === 'staged') {
      if (card.status !== 'publishing') return card;
      const back: HubPublishPart = { ...card, status: 'staged' };
      return (await moveCard(services.db, 'publishing', back, services.now())) ? back : card;
    }
    return await settle(services, withStagedState(card, state, services.now()), false, linkId);
  } catch {
    return card;
  }
}
