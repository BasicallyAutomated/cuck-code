/**
 * A chat's own API account per platform (2026-12-09; src/api/contract/code.ts › GetCodeSessionAccountPicksResult; migration 0024).
 *
 *  - What a chat may pick, per harness (`pickableRows`): on this app's agent, the API keys the person may use (their
 *    own, their organisation's open to them; never a subscription, which no call of this app may use), offered for a
 *    platform with more than one; on OpenCode, the accounts it runs on (../chat-harnesses/opencode/runtime.ts); on
 *    Codex, its ChatGPT plans and OpenAI keys, one platform (../chat-harnesses/codex/runtime.ts).
 *  - A pick is checked when it is made (`setAccountPick`: one of that platform's accounts for this person, else
 *    refused with the names they may pick) and kept per harness and platform (./account-pick-store.ts).
 *  - What uses it: this app's agent's calls in the chat (./reply-ledger.ts puts the picks on the reply's ledger scope,
 *    ./hosting.ts › `pinnedRequest` hands them to the billing router: ../accounts/session-picks.ts); OpenCode's turn
 *    and model list (./on-harness.ts). No pick: as before.
 */
import type {
  AccountPickHarness,
  ChatHarnessId,
  CodeSessionAccountPick,
  CodeSessionPlatformAccounts,
  GetCodeSessionAccountPicksResult,
  ModelVendor,
} from '../../../src/api/contract/index.ts';
import { validation } from '../../core/errors.ts';
import type { AppServices } from '../../core/module.ts';
import { modulesRun } from '../../core/running-modules.ts';
import { sealingKey } from '../accounts/context.ts';
import { statusOf, type AccountRow } from '../accounts/repo.ts';
import { usableAccounts, type Actor } from '../accounts/service.ts';
import { chatHarnessRuntime } from '../chat-harnesses/registry.ts';
import { chatAccountOf } from './claude-account-pick.ts';
import { harnessIdOf } from './on-harness.ts';
import type { SessionOwner } from './store.ts';
import { sessionAccountPicksOf, writePick } from './account-pick-store.ts';

/** How many accounts a platform needs before this harness offers a choice of them. */
const OFFERED_FROM: Readonly<Record<AccountPickHarness, number>> = { 'cuck-code': 2, opencode: 1, codex: 2 };

const pickHarnessOf = (harness: ChatHarnessId): AccountPickHarness | null =>
  harness === 'cuck-code' || harness === 'opencode' || harness === 'codex' ? harness : null;

/** The actor of a session's owner (as ./claude-account-pick.ts reads it). */
const actorOfOwner = (owner: SessionOwner): Actor | null =>
  owner.orgId === null ? null : { userId: owner.userId, orgId: owner.orgId, manager: false, roleId: 'member' };

/** The accounts a chat on `harness` may pick from, for its owner (revoked ones left out), oldest first. */
export async function pickableRows(
  services: AppServices,
  owner: SessionOwner,
  harness: AccountPickHarness,
): Promise<readonly AccountRow[]> {
  const actor = actorOfOwner(owner);
  if (actor === null || !modulesRun(services, ['accounts'])) return [];
  const env = { db: services.db, key: sealingKey(services), now: services.now };
  const now = env.now();
  // A registered harness says which of the person's accounts it runs on (OpenCode: its key and local-model accounts).
  if (harness !== 'cuck-code')
    return (await chatHarnessRuntime(harness)?.pickableAccounts?.({ services, env, actor })) ?? [];
  return (await usableAccounts(env, actor)).filter(
    (row) => row.kind === 'api-key' && statusOf(row, now).kind !== 'revoked',
  );
}

/** The rows by platform, in the order each platform first appears. */
function byPlatform(rows: readonly AccountRow[]): Map<string, AccountRow[]> {
  const platforms = new Map<string, AccountRow[]>();
  for (const row of rows) platforms.set(row.vendor, [...(platforms.get(row.vendor) ?? []), row]);
  return platforms;
}

/** `getCodeSessionAccountPicks`: what the chat may pick on the harness it runs on now, and its picks. */
export async function accountPicksView(
  services: AppServices,
  owner: SessionOwner,
  sessionId: string,
): Promise<GetCodeSessionAccountPicksResult> {
  const harness = pickHarnessOf(await harnessIdOf(services, owner, sessionId));
  if (harness === null) return { sessionId, harness, platforms: [] };
  const picked = (await sessionAccountPicksOf(services, owner, sessionId))[harness] ?? {};
  const now = services.now();
  const platforms: CodeSessionPlatformAccounts[] = [];
  for (const [vendor, rows] of byPlatform(await pickableRows(services, owner, harness))) {
    if (rows.length < OFFERED_FROM[harness]) continue;
    const pick = picked[vendor] ?? null;
    platforms.push({
      vendor: vendor as ModelVendor,
      accounts: rows.map((row) => chatAccountOf(row, now)),
      picked: rows.some((row) => row.id === pick) ? pick : null,
    });
  }
  return { sessionId, harness, platforms };
}

/** Keeps `pick` on the chat, refused (with the names it may pick) when it is not one of that platform's accounts. */
export async function setAccountPick(
  services: AppServices,
  owner: SessionOwner,
  sessionId: string,
  pick: CodeSessionAccountPick,
): Promise<void> {
  if (pick.accountId !== null) {
    const rows = byPlatform(await pickableRows(services, owner, pick.harness)).get(pick.vendor) ?? [];
    if (!rows.some((row) => row.id === pick.accountId))
      throw validation(
        `That account cannot be picked for ${pick.vendor} in this chat: ` +
          (rows.length === 0
            ? `you have no ${pick.vendor} account it may use.`
            : `pick one of yours, ${rows.map((row) => `"${row.label}"`).join(', ')}.`),
      );
  }
  await writePick(services, owner, sessionId, pick);
}
