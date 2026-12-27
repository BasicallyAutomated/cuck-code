/**
 * What an agent host gives the `autohub` tools (packages/agent-runtime/src/tools/autohub) in this app: the linked
 * hub's 2.3 routes through the link's device key, answered at the hub for the person who linked it (never anyone a
 * session names). Lent unchanged to Claude Code runs (../../sessions/engine-run-tools.ts lends every tool folder).
 *
 *  - list / call: `POST /app/hub-tools/{list,call}`, the session's project naming the organization when its job is
 *    linked. A `pending` call becomes a `hub_approval` card held here (./cards.ts), shown in the session.
 *  - stage: ./stage.ts, then a `hub_publish` card. The gate of the session asked before this ran.
 *
 * Nothing here approves or publishes anything: only the person's press on a card does (./decide.ts).
 *
 * Accounts phase 4b: a session's tools act for ONE hub, the session's (`sessionLinkOf`): its offer, its client, its
 * name on the cards, and the cards are kept under its link. A proposal or staged publish id that another hub's card
 * already holds is never shown in its place (`TAKEN`).
 */
import type { AutohubAccess, AutohubAnswer, AutohubCall, AutohubGap } from '@cuckcode/agent-runtime/tools';
import type { AppLinkHubToolCallAnswer } from '../../../../packages/sdk/src/hub/app-link/index.ts';
import { BuildRefusal } from '../transfers/build.ts';
import type { AppServices } from '../../../core/module.ts';
import { hubClientOf } from '../hub-reads.ts';
import { linkOfSession } from '../ops/store.ts';
import { loadLink } from '../repo.ts';
import { approvalCard, approvalCardId, heldCard, publishCard, saveCard } from './cards.ts';
import { gapOf, NOT_LINKED, notAgreed } from './gaps.ts';
import { lateStagedNote, queueNote } from './notes.ts';
import { hubToolsOffer } from './offer.ts';
import { stageWithin, StageRefusal } from './stage.ts';

const WAITING_NOTE =
  'Nothing has changed in AutoHUB. The change is waiting for the person’s Approve on the card; never say it was done.';

async function hubName(services: AppServices, linkId: string): Promise<string> {
  return (await loadLink(services.db, linkId))?.hub_name ?? 'AutoHUB';
}

/**
 * The link whose hub a session's tools act for: the hub that last started a turn of the session (../ops/store.ts ›
 * linkOfSession), else (a session of this app's own) the primary link. Null when that link is gone (no other hub stands
 * in for it) or nothing is linked.
 */
export async function sessionLinkOf(services: AppServices, sessionId: string): Promise<string | null> {
  const started = await linkOfSession(services.db, sessionId);
  return (await loadLink(services.db, started ?? undefined))?.id ?? null;
}

/** The hub named a proposal or a staged publish whose card another hub's link holds: nothing is shown for it. */
const TAKEN: AutohubGap = {
  gap: 'refused',
  code: 'card-of-another-hub',
  message: 'The hub named a proposal this app holds for another AutoHUB: nothing is shown and nothing changed here.',
};

/**
 * A tool call's answer as the model reads it, and the card it shows (a parked proposal, kept under the link
 * `linkId`); null when the proposal's id is another hub's card.
 */
async function callOutcome(
  services: AppServices,
  sessionId: string,
  answer: AppLinkHubToolCallAnswer,
  linkId: string,
): Promise<AutohubCall | null> {
  switch (answer.state) {
    case 'ran':
      return { state: 'ran', value: { ...answer }, card: null };
    case 'refused':
      return {
        state: 'refused',
        value: { ...answer, note: 'Nothing ran and nothing changed in AutoHUB.' },
        card: null,
      };
    case 'decided':
      return {
        state: 'decided',
        value: { ...answer, note: `The proposal was ${answer.outcome}: nothing changed in AutoHUB.` },
        card: null,
      };
    case 'pending': {
      const approval = answer.approval;
      // The same proposal answered again (a re-call): the card held here is the one shown, as it stands.
      const held = await heldCard(services.db, approvalCardId(approval.approvalId));
      if (held !== null && held.linkId !== linkId) return null;
      const card = held?.card ?? approvalCard(sessionId, await hubName(services, linkId), approval);
      if (held === null && !(await saveCard(services.db, card, services.now(), linkId))) return null;
      return {
        state: 'pending',
        value: {
          state: 'pending',
          tool: answer.tool,
          organization: answer.organization,
          approvalId: approval.approvalId,
          title: approval.title,
          previewText: approval.previewText,
          expiresAt: approval.expiresAt,
          note: WAITING_NOTE,
        },
        card,
      };
    }
  }
}

export function autohubAccessFor(services: AppServices): AutohubAccess {
  return {
    offered: () => hubToolsOffer(services),
    async list(session, request, signal) {
      const linkId = await sessionLinkOf(services, session.id);
      if (linkId !== null && !hubToolsOffer(services, linkId).tools) return { ok: false, ...notAgreed('hubTools') };
      const client = linkId === null ? null : await hubClientOf(services, undefined, undefined, linkId);
      if (linkId === null || client === null) return { ok: false, ...NOT_LINKED };
      try {
        const value = await client.listHubTools(
          {
            projectId: session.projectId,
            ...(request.query === undefined ? {} : { query: request.query }),
            ...(request.names === undefined ? {} : { names: request.names }),
            ...(request.businessId === undefined ? {} : { businessId: request.businessId }),
          },
          signal,
        );
        return { ok: true, value };
      } catch (error) {
        return { ok: false, ...gapOf(error) };
      }
    },
    async call(session, request, signal): Promise<AutohubAnswer<AutohubCall>> {
      const linkId = await sessionLinkOf(services, session.id);
      if (linkId !== null && !hubToolsOffer(services, linkId).tools) return { ok: false, ...notAgreed('hubTools') };
      const client = linkId === null ? null : await hubClientOf(services, undefined, undefined, linkId);
      if (linkId === null || client === null) return { ok: false, ...NOT_LINKED };
      let answer: AppLinkHubToolCallAnswer;
      try {
        answer = await client.callHubTool(
          {
            name: request.name,
            input: request.input,
            projectId: session.projectId,
            ...(request.businessId === undefined ? {} : { businessId: request.businessId }),
          },
          signal,
        );
      } catch (error) {
        return { ok: false, ...gapOf(error) };
      }
      const outcome = await callOutcome(services, session.id, answer, linkId);
      return outcome === null ? { ok: false, ...TAKEN } : { ok: true, value: outcome };
    },
    async stage(session, request) {
      const linkId = await sessionLinkOf(services, session.id);
      if (linkId === null) return { ok: false, ...NOT_LINKED };
      if (!hubToolsOffer(services, linkId).stage) return { ok: false, ...notAgreed('stagedPublish') };
      try {
        const staged = await stageWithin(
          services,
          {
            linkId,
            projectId: session.projectId,
            title: request.title,
            ...(request.businessId === undefined ? {} : { businessId: request.businessId }),
          },
          {
            sessionId: session.id,
            // Staged after the tool stopped waiting: the card is kept (presses and hub doors work on it) and the
            // session is told to call again, which shows it.
            onLate: async (built) => {
              const card = publishCard(session.id, session.projectId, await hubName(services, linkId), built);
              if (await saveCard(services.db, card, services.now(), linkId))
                await queueNote(services, card, lateStagedNote(card));
            },
          },
        );
        const card = publishCard(session.id, session.projectId, await hubName(services, linkId), staged);
        if (!(await saveCard(services.db, card, services.now(), linkId))) return { ok: false, ...TAKEN };
        return {
          ok: true,
          value: {
            state: 'staged',
            value: {
              state: 'staged',
              publishId: staged.publishId,
              title: staged.title,
              organization: staged.organization,
              files: staged.files,
              zipBytes: staged.zipBytes,
              expiresAt: staged.expiresAt,
              replaces: staged.replaces,
            },
            card,
          },
        };
      } catch (error) {
        if (error instanceof StageRefusal)
          return {
            ok: false,
            gap: error.code === 'not-staged' ? 'not-agreed' : error.code === 'not-linked' ? 'app-offline' : 'refused',
            code: error.code,
            message: error.message,
          };
        if (error instanceof BuildRefusal)
          return { ok: false, gap: 'refused', code: error.code, message: error.message };
        return { ok: false, ...gapOf(error) };
      }
    },
  };
}
