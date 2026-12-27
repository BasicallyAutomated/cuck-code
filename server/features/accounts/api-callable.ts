/**
 * Which models one of this app's OWN API calls can reach for a person in a project right now (found 2026-11-28 on
 * apphost): the same question billing answers before a call (./billing.ts › `routedStream`), asked of every model
 * at once. Billing pays from the work's own pool (the project's, else the person's app default, and the lender it
 * names), with an account that serves the model, is an API account (a Claude subscription is pass-through only, A0.7:
 * it runs the unmodified `claude` binary and never answers an API call, billing's `apiCallsOnly`), and is usable now
 * (not revoked, not at a limit, over budget or with a refused key, which billing marks limited for a while).
 *
 * The catalogue's `available` counts any account of the vendor, subscriptions and accounts outside the pool included,
 * so on an install whose Anthropic accounts were all subscriptions Auto routed a harder message to Claude Sonnet and
 * the reply failed in a second ("Every account for this work is at its limit"), and parent mode offered Sonnet as a
 * reachable worker. Read by the routing ladder's gate (../sessions/ladder.ts: an entry no account can call now is
 * skipped, and said) and the parent's list of nameable workers (../sessions/worker-models.ts). Nothing here calls a
 * model.
 */
import { chooseAccount } from '@cuckcode/model-routing';
import { toAccountRef } from './repo.ts';
import { applicablePools, usableAccounts, type AccountsEnv, type Actor } from './service.ts';

/** Why a ladder entry or a worker model is closed when no account can call it now (server text, like a block's). */
export const NO_API_ACCOUNT =
  'no API account in the pool that pays for this work can call it now (a Claude subscription runs only in Claude ' +
  'Code sessions; a key at its limit or refused waits until its account is usable again)';

/** Whether billing would find a paying API account for `modelId` in `projectId` (null: no project) now. */
export async function apiCallable(
  env: AccountsEnv,
  actor: Actor,
  projectId: string | null,
): Promise<(modelId: string) => boolean> {
  const now = env.now();
  const accounts = new Map((await usableAccounts(env, actor)).map((row) => [row.id, toAccountRef(row, now)]));
  const pools = await applicablePools(env, actor, projectId);
  const at = now.toISOString();
  return (modelId) => chooseAccount(pools, accounts, { modelId, now: at, apiCallsOnly: true }).kind === 'chosen';
}
