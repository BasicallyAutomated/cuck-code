/**
 * The chat's Claude account picker (2026-11-29; src/api/contract/code.ts › GetCodeSessionClaudeAccountsResult).
 *
 * `getCodeSessionClaudeAccounts` lists what the chat may run as (../accounts/claude-chat.ts `chatClaudeAccounts`: the
 * person's own subscriptions, then their own Anthropic API keys), with the project's
 * account and the chat's pick. `updateCodeSession { claudeAccountId }` keeps the pick on the session (./choice.ts),
 * refused when it is not in that list. A turn reads it when it starts (./on-claude-code.ts `claudeEngineOf`), so a
 * pick made while a reply runs applies from the next one, and that turn carries the Claude Code conversation to the
 * new account (./claude-account-carry.ts).
 */
import type { CodeSessionClaudeAccount, GetCodeSessionClaudeAccountsResult } from '../../../src/api/contract/index.ts';
import { validation } from '../../core/errors.ts';
import type { AppServices } from '../../core/module.ts';
import { modulesRun } from '../../core/running-modules.ts';
import { chatClaudeAccounts } from '../accounts/claude-chat.ts';
import { sealingKey } from '../accounts/context.ts';
import { statusOf, type AccountRow } from '../accounts/repo.ts';
import type { AccountsEnv, Actor } from '../accounts/service.ts';
import { sessionChoiceOf } from './choice.ts';
import { asOwner, type SessionOwner } from './store.ts';

const accountsEnv = (services: AppServices): AccountsEnv => ({
  db: services.db,
  key: sealingKey(services),
  now: services.now,
});

/** The actor the accounts read for a session's owner (as ./on-claude-code.ts reads them for its turns). */
const actorOfOwner = (owner: SessionOwner): Actor | null =>
  owner.orgId === null ? null : { userId: owner.userId, orgId: owner.orgId, manager: false, roleId: 'member' };

/** An account as the picker shows it: its label, its kind and whether it can answer now. */
export function chatAccountOf(row: AccountRow, now: Date): CodeSessionClaudeAccount {
  const status = statusOf(row, now);
  return {
    id: row.id,
    label: row.label,
    kind: row.kind,
    ...(status.kind === 'active'
      ? { state: 'active' as const, until: null }
      : status.kind === 'revoked'
        ? { state: 'revoked' as const, until: null }
        : { state: 'out' as const, until: status.until }),
  };
}

/** What the chat `sessionId` (in `projectId`) may run as, for its owner. */
export async function claudeAccountsView(
  services: AppServices,
  owner: SessionOwner,
  sessionId: string,
  projectId: string,
): Promise<GetCodeSessionClaudeAccountsResult> {
  const picked = (await asOwner(services, owner, (db) => sessionChoiceOf(db, sessionId))).claudeAccountId;
  const actor = actorOfOwner(owner);
  if (actor === null || !modulesRun(services, ['accounts', 'engines']))
    return { sessionId, project: null, picked, accounts: [] };
  const now = services.now();
  const { project, accounts } = await chatClaudeAccounts(accountsEnv(services), actor, projectId);
  return {
    sessionId,
    project: project === null ? null : chatAccountOf(project, now),
    picked,
    accounts: accounts.map((row) => chatAccountOf(row, now)),
  };
}

/** A pick the chat may not make is refused (null, the project's account, always may be). */
export async function checkClaudePick(
  services: AppServices,
  owner: SessionOwner,
  sessionId: string,
  projectId: string,
  accountId: string | null,
): Promise<void> {
  if (accountId === null) return;
  const { accounts } = await claudeAccountsView(services, owner, sessionId, projectId);
  if (!accounts.some((account) => account.id === accountId))
    throw validation(
      'That Claude account cannot run this chat: pick one of your Claude accounts this project may use.',
    );
}
