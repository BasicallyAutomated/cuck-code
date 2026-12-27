/**
 * A chat's own Claude account (2026-11-29). A session on Claude Code runs as the ONE account the project names for the
 * person (./claude.ts `claudeAssignmentFor`), unless the person picked another for that chat
 * (`agent_sessions.claude_account_id`, ../sessions/choice.ts). What they may pick (`chatAccountChoices`):
 *
 *  - their own Claude subscriptions, not revoked (the same rule as a project's assignment, `isOwnClaudeAccount`): a
 *    subscription is a flat price, so picking one never bills anything;
 *  - their own Anthropic API keys, not revoked (2026-12-09): picked,
 *    the chat's Claude Code runs on that key, billed to it, in its environment only (../engines/sign-in.ts). Until
 *    then a key was offered only where the project already billed it for Claude Code.
 *
 * Never another person's account or an organisation's key. A pick is checked when it is made (../sessions/
 * claude-account-pick.ts) and again at every turn (`chatEngineFor`): one that is no longer allowed is refused, naming
 * the account, and never quietly replaced by the project's.
 */
import type { ClaudeWhenOut } from '../../../src/api/contract/index.ts';
import { isOwnClaudeAccount, projectClaudeRow, sessionEngineFor } from './claude.ts';
import { accountsDb, statusOf, type AccountRow } from './repo.ts';
import type { AccountsEnv, Actor } from './service.ts';

/** What a chat may run as: the project's own account (null: none) and the accounts the person may pick. */
export interface ChatClaudeAccounts {
  readonly project: AccountRow | null;
  readonly accounts: readonly AccountRow[];
}

/** The rule's inputs, as read from the database (`chatClaudeAccounts`), so the proof can call it directly. */
export interface ChatAccountFacts {
  /** The person's own accounts, oldest first. */
  readonly own: readonly AccountRow[];
  /** The project's Claude account for the person (its assignment, else their app default), or null. */
  readonly project: AccountRow | null;
  /**
   * What the project does when its account runs out, and the accounts its pools name: they narrowed the keys a chat
   * could pick until 2026-12-09 and decide nothing now (not read; a caller may still pass them).
   */
  readonly whenOut?: ClaudeWhenOut;
  readonly pooled?: ReadonlySet<string>;
  readonly now: Date;
}

/** The accounts a chat may pick (see the header): subscriptions first, then the person's own Anthropic keys. */
export function chatAccountChoices(facts: ChatAccountFacts, actor: Pick<Actor, 'userId'>): AccountRow[] {
  const usable = facts.own.filter(
    (row) => isOwnClaudeAccount(row, actor) && statusOf(row, facts.now).kind !== 'revoked',
  );
  const subscriptions = usable.filter((row) => row.kind === 'claude-subscription');
  const keys = usable.filter((row) => row.kind === 'api-key');
  return [...subscriptions, ...keys];
}

/** What `chatAccountChoices` reads, for this person in this project. */
export async function chatAccountFacts(env: AccountsEnv, actor: Actor, projectId: string): Promise<ChatAccountFacts> {
  const own = await accountsDb(env.db)
    .selectFrom('ai_accounts')
    .selectAll()
    .where('scope', '=', 'person')
    .where('owner_user_id', '=', actor.userId)
    .orderBy('created_at')
    .orderBy('id')
    .execute();
  return { own, project: await projectClaudeRow(env, actor, projectId), now: env.now() };
}

export async function chatClaudeAccounts(
  env: AccountsEnv,
  actor: Actor,
  projectId: string,
): Promise<ChatClaudeAccounts> {
  const facts = await chatAccountFacts(env, actor, projectId);
  return { project: facts.project, accounts: chatAccountChoices(facts, actor) };
}

/** What the person sees named when a pick cannot run: its label if it is one of theirs, else nothing. */
async function pickedLabel(env: AccountsEnv, actor: Actor, accountId: string): Promise<string | null> {
  const row = await accountsDb(env.db)
    .selectFrom('ai_accounts')
    .select(['label', 'scope', 'owner_user_id'])
    .where('id', '=', accountId)
    .executeTakeFirst();
  return row !== undefined && (row.scope !== 'person' || row.owner_user_id === actor.userId) ? row.label : null;
}

/** Why a picked account cannot run the chat's turns (said in the refused turn). */
export const pickRefusedText = (label: string | null): string =>
  `The Claude account picked for this chat${label === null ? '' : ` (${label})`} cannot run Claude Code in this project now (it is not one of your Claude accounts this project may use). Pick another one in the chat's account menu, or go back to the project's account. Nothing ran on another account instead.`;

/**
 * What this chat's Claude Code turns run as: its pick, when it made one and may (else a refusal naming it), or what
 * the project names (./claude.ts `sessionEngineFor`, unchanged).
 */
export async function chatEngineFor(
  env: AccountsEnv,
  actor: Actor,
  projectId: string,
  picked: string | null,
): ReturnType<typeof sessionEngineFor> {
  if (picked === null) return sessionEngineFor(env, actor, projectId);
  const { accounts } = await chatClaudeAccounts(env, actor, projectId);
  const row = accounts.find((account) => account.id === picked);
  if (row === undefined) return { kind: 'refused', message: pickRefusedText(await pickedLabel(env, actor, picked)) };
  return { kind: 'claude-code', accountId: row.id, label: row.label, billed: row.kind === 'api-key' };
}
