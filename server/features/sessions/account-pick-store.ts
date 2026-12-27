/**
 * Where a chat's own API account per platform is kept (migration 0024, `agent_session_account_picks`; ./account-picks.ts
 * checks a pick and says what it does). Ids only.
 */
import type { AccountPickHarness, CodeSessionAccountPick, ModelVendor } from '../../../src/api/contract/index.ts';
import type { AppServices } from '../../core/module.ts';
import { asOwner, type SessionOwner } from './store.ts';

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs T to be a Record
type AccountPickTables = {
  agent_session_account_picks: { session_id: string; harness: string; vendor: string; account_id: string };
};

/** A chat's picks: harness → platform (vendor) → account id. */
export type SessionAccountPicks = Readonly<Partial<Record<AccountPickHarness, Readonly<Record<string, string>>>>>;

export async function sessionAccountPicksOf(
  services: AppServices,
  owner: SessionOwner,
  sessionId: string,
): Promise<SessionAccountPicks> {
  const rows = await asOwner(services, owner, (db) =>
    db
      .$extendTables<AccountPickTables>()
      .selectFrom('agent_session_account_picks')
      .select(['harness', 'vendor', 'account_id'])
      .where('session_id', '=', sessionId)
      .orderBy('vendor')
      .execute(),
  );
  const picks: Partial<Record<AccountPickHarness, Record<string, string>>> = {};
  for (const row of rows) {
    const harness = row.harness as AccountPickHarness;
    picks[harness] = { ...picks[harness], [row.vendor]: row.account_id };
  }
  return picks;
}

export async function writePick(
  services: AppServices,
  owner: SessionOwner,
  sessionId: string,
  pick: CodeSessionAccountPick,
): Promise<void> {
  await asOwner(services, owner, async (db) => {
    const picks = db.$extendTables<AccountPickTables>();
    if (pick.accountId === null) {
      await picks
        .deleteFrom('agent_session_account_picks')
        .where('session_id', '=', sessionId)
        .where('harness', '=', pick.harness)
        .where('vendor', '=', pick.vendor)
        .execute();
      return;
    }
    const row = { session_id: sessionId, harness: pick.harness, vendor: pick.vendor, account_id: pick.accountId };
    await picks
      .insertInto('agent_session_account_picks')
      .values(row)
      .onConflict((conflict) =>
        conflict.columns(['session_id', 'harness', 'vendor']).doUpdateSet({ account_id: row.account_id }),
      )
      .execute();
  });
}

/** A fork answers on the accounts its source was picked to: every harness's picks copied (the two chats differ freely after). */
export async function copyAccountPicks(
  services: AppServices,
  owner: SessionOwner,
  fromId: string,
  toId: string,
): Promise<void> {
  const picks = await sessionAccountPicksOf(services, owner, fromId);
  for (const [harness, platforms] of Object.entries(picks) as [AccountPickHarness, Record<string, string>][])
    for (const [vendor, accountId] of Object.entries(platforms))
      await writePick(services, owner, toId, { harness, vendor: vendor as ModelVendor, accountId });
}
