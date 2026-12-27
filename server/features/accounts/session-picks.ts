/**
 * A chat's own API account per platform (2026-12-09; ../sessions/account-picks.ts keeps and checks the
 * picks). The billing router (./billing.ts) is handed the chat's picks for this app's agent (`BilledRequest.
 * vendorAccounts`, vendor → account id): a model of a picked platform is paid by that account ALONE, as if it were
 * the work's whole pool, so one that is used up or gone parks that model (the chain may go on to another platform's)
 * and is never quietly replaced by another key of the same platform. A platform with no pick: the pools, as before.
 */
import { accountServes, type AccountRef, type Pool } from '@cuckcode/model-routing';

/** The pool level a picked account is chosen at (a host's own level: the ledger's reason names it). */
export const SESSION_PICK_LEVEL = 'host:session-pick' as const;

/** A catalogue id's platform prefix (`anthropic/…`, `openai/…`) as an account's vendor names it. */
const vendorPrefix = (vendor: string): string => (vendor === 'openai-compatible' ? 'openai' : vendor);
const prefixOf = (modelId: string): string => modelId.slice(0, Math.max(0, modelId.indexOf('/')));

/**
 * The account `picks` names for `modelId`, or null: a picked account that serves it, else (it is gone or no longer
 * usable) the pick of the model's own platform, so the model parks instead of running on another key.
 */
export function pickedAccountFor(
  picks: Readonly<Record<string, string>> | undefined,
  accounts: ReadonlyMap<string, AccountRef>,
  modelId: string,
): string | null {
  if (picks === undefined) return null;
  for (const accountId of Object.values(picks)) {
    const account = accounts.get(accountId);
    if (account !== undefined && accountServes(account, modelId)) return accountId;
  }
  for (const [vendor, accountId] of Object.entries(picks))
    if (vendorPrefix(vendor) === prefixOf(modelId) && !accounts.has(accountId)) return accountId;
  return null;
}

/** The one-account pool a picked account pays from. */
export const pickedPool = (accountId: string): Pool => ({
  level: SESSION_PICK_LEVEL,
  ownerId: null,
  accountIds: [accountId],
  borrowFrom: null,
});
