/** Which AI accounts are held for billing (out of credit): the turn error's account line (./HeldAccountNote.tsx). */
import type { AiAccount } from '../../api/contract/index.ts';

/** The accounts held for billing at `now`, each with the end of its hold. */
export function billingHolds(
  accounts: readonly AiAccount[],
  now: number,
): readonly { readonly account: AiAccount; readonly until: string }[] {
  return accounts.flatMap((account) =>
    account.status.kind === 'limited' && account.status.reason === 'billing' && Date.parse(account.status.until) > now
      ? [{ account, until: account.status.until }]
      : [],
  );
}
