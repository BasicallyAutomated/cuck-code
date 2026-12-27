/**
 * A Claude account a Claude Code subagent's parent names (`start_subagent`'s `claudeCode.account`). The owner relaxed
 * on 2026-12-07 (in chat) to: a parent may name one of the Claude accounts
 * the person ALREADY linked in Cuck Code, by its name (label) or id, any case. What it may name is exactly what the
 * person may pick for a chat in that project (./claude-chat.ts `chatAccountChoices`: their own subscriptions, not
 * revoked; their own Anthropic keys; never another person's account or an organisation's key). Anything else (unknown, not linked, not theirs to use here) is refused with the names they may
 * use, and nothing starts: never a silent fall back to the project's account. Named nothing: the project's account,
 * as before. The account is checked again at each of the subagent's turns (`namedEngineFor`).
 */
import type { NamedClaudeAccount } from '@cuckcode/agent-runtime/subagents';
import { chatClaudeAccounts } from './claude-chat.ts';
import type { sessionEngineFor } from './claude.ts';
import type { AccountRow } from './repo.ts';
import type { AccountsEnv, Actor } from './service.ts';

/** The account `asked` names among `choices` (its id, else its name; any case), or why not. */
export function accountNamed(choices: readonly AccountRow[], asked: string): NamedClaudeAccount {
  const wanted = asked.trim().toLowerCase();
  const byId = choices.find((row) => row.id.toLowerCase() === wanted);
  const byName = choices.filter((row) => row.label.trim().toLowerCase() === wanted);
  const row = byId ?? (byName.length === 1 ? byName[0] : undefined);
  if (row !== undefined) return { ok: true, id: row.id, label: row.label, billing: billingOf(row) };
  if (byName.length > 1)
    return {
      ok: false,
      message:
        `claudeCode.account: "${asked}" names ${String(byName.length)} of your Claude accounts; name it by its id: ` +
        `${byName.map((account) => `"${account.label}" (${account.id})`).join(', ')}. Nothing started.`,
    };
  return { ok: false, message: notNamedText(asked, choices) };
}

const billingOf = (row: AccountRow): 'subscription' | 'api' => (row.kind === 'api-key' ? 'api' : 'subscription');

/** The refusal for an account the person did not link or may not use here, with the ones they may name. */
export const notNamedText = (asked: string, choices: readonly AccountRow[]): string =>
  `claudeCode.account: "${asked}" is not a Claude account you linked and may use in this project. ` +
  (choices.length === 0
    ? 'You have none it may use here.'
    : `Yours: ${choices.map((row) => `"${row.label}"`).join(', ')}.`) +
  " Nothing started: name one of them, or leave account out to run on the project's account.";

/** The names of the linked Claude accounts the person may name in `projectId`, subscriptions first. */
export async function namableClaudeAccounts(
  env: AccountsEnv,
  actor: Actor,
  projectId: string,
): Promise<readonly AccountRow[]> {
  return (await chatClaudeAccounts(env, actor, projectId)).accounts;
}

/** `start_subagent`'s `claudeCode.account`, resolved for this person in `projectId` (see the header). */
export async function claudeAccountNamed(
  env: AccountsEnv,
  actor: Actor,
  projectId: string,
  asked: string,
): Promise<NamedClaudeAccount> {
  return accountNamed(await namableClaudeAccounts(env, actor, projectId), asked);
}

/**
 * What a subagent whose parent named `accountId` runs as at this turn: that account while the person may still use it
 * here, else a refusal saying so (never another account instead).
 */
export async function namedEngineFor(
  env: AccountsEnv,
  actor: Actor,
  projectId: string,
  accountId: string,
): ReturnType<typeof sessionEngineFor> {
  const choices = await namableClaudeAccounts(env, actor, projectId);
  const row = choices.find((account) => account.id === accountId);
  if (row === undefined)
    return {
      kind: 'refused',
      message:
        'The Claude account its parent named for this subagent cannot run Claude Code in this project now (it is not ' +
        `one of your Claude accounts this project may use${
          choices.length === 0 ? '' : `: ${choices.map((account) => `"${account.label}"`).join(', ')}`
        }). Nothing ran on another account instead.`,
    };
  return { kind: 'claude-code', accountId: row.id, label: row.label, billed: row.kind === 'api-key' };
}
