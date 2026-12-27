/**
 * Codex accounts (the Codex harness): which account a run of the unmodified `codex` binary is for, strictly.
 *
 *  - A `chatgpt-subscription` account is one person's own ChatGPT plan. Pass-through only, like a Claude subscription:
 *    no secret is stored; Codex's own `codex login` signs it in under the account's own `CODEX_HOME`
 *    (../engines/sign-in.ts), and this server never opens, copies or relays what Codex writes there.
 *  - An OpenAI key account (`api-key`, vendor `openai-compatible`) is billed per call: Codex reads it from its run's
 *    environment, through a model provider the run defines (../engines/codex.ts).
 *
 * Which one runs (`codexAccountFor`): the account the caller picked for the run (a chat's own pick; the harness menu
 * names it), when it is one the person may use (`codexAccountChoices`): their own ChatGPT plans, their own OpenAI keys,
 * and the OpenAI key the project's pool bills. With no pick, the key the pool bills; with neither, the run is refused.
 * Never another person's plan, never an organisation key the pool does not name, never a quiet fallback.
 */
import type { CreateAiAccountRequest } from '../../../src/api/contract/index.ts';
import { validation } from '../../core/errors.ts';
import { markClaudeOut } from './claude.ts';
import { accountsDb, statusOf, type AccountRow } from './repo.ts';
import { billedTo, type AccountsEnv, type Actor } from './service.ts';

export const CHATGPT_HOLDS_NO_SECRET =
  'A ChatGPT plan signs in through Codex itself; this server never holds its sign-in.';

/** The checks a new ChatGPT plan account passes: OpenAI's, one person's, and nothing secret in it. */
export function checkChatgptSubscription(body: CreateAiAccountRequest): void {
  if (body.vendor !== 'openai-compatible') throw validation('A ChatGPT plan is an OpenAI account.');
  if (body.scope !== 'person') throw validation('A ChatGPT plan belongs to one person.');
  if (body.secret !== undefined) throw validation(CHATGPT_HOLDS_NO_SECRET);
  if (body.baseUrl !== undefined && body.baseUrl !== '') throw validation('A ChatGPT plan has no API base.');
}

/** Why a Codex run has no account. */
export type CodexRefusal = 'none' | 'not-allowed' | 'revoked';

export class CodexAccountRefused extends Error {
  readonly reason: CodexRefusal;

  constructor(reason: CodexRefusal) {
    super(
      reason === 'none'
        ? 'This project has no Codex account: pick a ChatGPT plan or an OpenAI key for Codex.'
        : reason === 'revoked'
          ? 'The Codex account was revoked.'
          : 'That account cannot run Codex for you here.',
    );
    this.name = 'CodexAccountRefused';
    this.reason = reason;
  }
}

/** Whether `row` is an account Codex can run as (a ChatGPT plan, or an OpenAI key). */
export const isCodexAccount = (row: Pick<AccountRow, 'kind' | 'vendor'>): boolean =>
  row.kind === 'chatgpt-subscription' || (row.kind === 'api-key' && row.vendor === 'openai-compatible');

/** The rule's inputs, as read from the database (`codexAccountFacts`), so its proof can call it directly. */
export interface CodexAccountFacts {
  /** The person's own accounts, oldest first. */
  readonly own: readonly AccountRow[];
  /** The account the project's pool bills for an API call now (null: none), with its row. */
  readonly billed: AccountRow | null;
  readonly now: Date;
}

/** The accounts a Codex run may be for: the person's own ChatGPT plans, then OpenAI keys (their own, the pool's). */
export function codexAccountChoices(facts: CodexAccountFacts, actor: Pick<Actor, 'userId'>): AccountRow[] {
  const live = (row: AccountRow): boolean => statusOf(row, facts.now).kind !== 'revoked';
  const own = facts.own.filter(
    (row) => row.scope === 'person' && row.owner_user_id === actor.userId && isCodexAccount(row) && live(row),
  );
  const plans = own.filter((row) => row.kind === 'chatgpt-subscription');
  const keys = own.filter((row) => row.kind === 'api-key');
  const billed =
    facts.billed !== null &&
    isCodexAccount(facts.billed) &&
    live(facts.billed) &&
    !keys.some((k) => k.id === facts.billed?.id)
      ? [facts.billed]
      : [];
  return [...plans, ...keys, ...billed];
}

/** What `codexAccountChoices` reads, for this person (in `projectId`; null: their own default pool). */
export async function codexAccountFacts(
  env: AccountsEnv,
  actor: Actor,
  projectId: string | null,
): Promise<CodexAccountFacts> {
  const db = accountsDb(env.db);
  const own = await db
    .selectFrom('ai_accounts')
    .selectAll()
    .where('scope', '=', 'person')
    .where('owner_user_id', '=', actor.userId)
    .orderBy('created_at')
    .orderBy('id')
    .execute();
  const billing = await billedTo(env, actor, projectId === null ? {} : { projectId }, { apiCallsOnly: true });
  const billed =
    billing.state === 'billing' && billing.account !== null
      ? ((await db.selectFrom('ai_accounts').selectAll().where('id', '=', billing.account.id).executeTakeFirst()) ??
        null)
      : null;
  return { own, billed, now: env.now() };
}

/**
 * The account a Codex run in `projectId` is for (see the header): `picked` when the person may use it for Codex, else
 * the OpenAI key the project's pool bills. Throws `CodexAccountRefused`: never a fallback to another account.
 */
export async function codexAccountFor(
  env: AccountsEnv,
  actor: Actor,
  projectId: string,
  picked: string | null = null,
): Promise<AccountRow> {
  const facts = await codexAccountFacts(env, actor, projectId);
  const choices = codexAccountChoices(facts, actor);
  if (picked !== null) {
    const found = choices.find((row) => row.id === picked);
    if (found !== undefined) return found;
    const row = facts.own.find((own) => own.id === picked);
    throw new CodexAccountRefused(
      row !== undefined && statusOf(row, facts.now).kind === 'revoked' ? 'revoked' : 'not-allowed',
    );
  }
  const billed = facts.billed;
  if (billed !== null && choices.some((row) => row.id === billed.id)) return billed;
  throw new CodexAccountRefused('none');
}

/**
 * Marks a Codex account out of usage until `resetsAt` (when Codex said; an hour otherwise), as a Claude account is
 * (./claude.ts `markClaudeOut`, the same columns): the account's status says it, and nothing moves its work elsewhere.
 */
export function markCodexOut(
  env: AccountsEnv,
  accountId: string,
  resetsAt: string | null,
): Promise<{ readonly until: Date }> {
  return markClaudeOut(env, accountId, resetsAt);
}
