/**
 * A reply's start inside its ledger scope (../ledger/reply-scope.ts): every model call the turn goes on to make is
 * tagged with the reply's id and the model the person picked for the message, so the message's info line
 * (`getCodeMessageCalls`, ../ledger/reply-calls.ts) lists exactly its calls.
 *
 * The pick is the one the message was sent with, else the session's stored one (`/model`, ./choice.ts): what the
 * person had selected when they sent it, whichever way the client passed it. A pick that is a model pins the reply's
 * own calls to it (`pinnedModelId`): it answers, or the reply ends saying why, never on another model.
 */
import type { AppServices } from '../../core/module.ts';
import { AUTO_MODEL_ID } from '../../../src/api/contract/index.ts';
import { withLedgerReply } from '../ledger/reply-scope.ts';
import { sessionAccountPicksOf, type SessionAccountPicks } from './account-pick-store.ts';
import { sessionChoiceOf } from './choice.ts';
import { asOwner, type SessionOwner } from './store.ts';

export async function inReplyLedger<T>(
  services: AppServices,
  owner: SessionOwner,
  sessionId: string,
  replyId: string,
  choice: { readonly modelId?: string },
  start: () => Promise<T>,
  options: { readonly pin?: boolean } = {},
): Promise<T> {
  const askedModelId =
    choice.modelId ??
    (await asOwner(services, owner, (db) => sessionChoiceOf(db, sessionId)).catch(() => ({ modelId: null }))).modelId;
  // The reply's calls run on the person's pick and nothing else (../accounts/picked-model.ts); Auto and no pick route.
  const pinnedModelId = options.pin === false || askedModelId === AUTO_MODEL_ID ? null : askedModelId;
  // The chat's own API account per platform (./account-picks.ts): its calls on this app's agent are paid by them.
  const accountPicks = (await sessionAccountPicksOf(services, owner, sessionId).catch((): SessionAccountPicks => ({})))[
    'cuck-code'
  ];
  return withLedgerReply(
    { sessionId, replyId, askedModelId, pinnedModelId, ...(accountPicks === undefined ? {} : { accountPicks }) },
    start,
  );
}
