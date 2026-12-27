/**
 * Who pays for a chat reply (A1c.4's owed wiring, L.4). A reply is a turn of the chat's agent (./agent.ts), and every
 * model call it makes goes through the accounts layer's `billedStream` (../accounts/billing.ts) on the session's own
 * model port (../sessions/hosting.ts › `tenantModelPort`), billed as the chat's (`CHAT_FEATURE_KEY`, no project). So:
 *
 *  - the account comes from the app default pool (a chat belongs to no project), strictly: never another pool's;
 *  - the model comes from the role's chain (or the chat feature's own, `ai_model_chains.feature_key = 'chat'`), a
 *    model the call cannot use (no image input for a picture) is skipped with a recorded hop, a fallback never leaves
 *    its tier, and a picked model is tried first;
 *  - an account that signals it is spent (a 429, a billing refusal, its budget) is marked limited and the next
 *    account of the pool answers, before any token streamed;
 *  - every call is ONE ledger row (feature `chat`) naming the account and every hop, priced or with its named gap;
 *  - a chat with no account that can pay answers the same typed refusal a session's turn does (`ParkedError`: "No
 *    account can pay for this work."), and nothing is sent to any vendor.
 *
 * The configuration's keys (`ModelGateway`, core/llm/gateway.ts) are never used here: a key from the environment pays
 * only as the environment's account (../accounts/env-accounts.ts), through the pool, on the ledger.
 *
 * The call is not held in a transaction (SQLite has one connection): billing writes its rows on the app's handle.
 */
import { usableCatalogue } from '@cuckcode/model-routing';
import type { BillingDeps } from '../accounts/billing.ts';

/** The ledger feature a chat's calls are filed under (a stable identifier, never the brand). */
export const CHAT_FEATURE_KEY = 'chat';

/** Whether a model id is one the billing router can be pinned to (shipped or listed by its vendor, and not retired). */
export const billableModel = (modelId: string): boolean => usableCatalogue().get(modelId) !== undefined;

/**
 * Seams for the proofs: `providerFor` points the vendors at stand-ins (in-process tests); `viaGateway` is the
 * MUTANT the chat-billing verify must catch (the reply paid off the chat's payer: the session's own port, the agent's
 * feature and the project's pool, never the chat's ledger row or typed refusal). Never set outside a test.
 */
export const chatBillingSeam: {
  providerFor: BillingDeps['providerFor'] | undefined;
  viaGateway: boolean;
} = { providerFor: undefined, viaGateway: false };
