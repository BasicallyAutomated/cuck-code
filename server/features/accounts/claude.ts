/**
 * Claude accounts for Claude Code (A4e.5; design § AI accounts › Claude Code accounts; docs/w0/A0.7).
 *
 *  - A `claude-subscription` account is one person's own Claude Pro or Max sign-in. Pass-through only: no secret is
 *    stored, read or relayed here. The unmodified `claude` binary signs in under the account's own config folder.
 *  - A project is assigned ONE Claude account per person (a subscription is one human's). The person's Claude Code
 *    runs in that project run as that account ONLY: no borrowing, and a project with no assignment is REFUSED,
 *    never quietly given another account (`claudeAccountFor`).
 *  - The account may instead be one of the person's OWN Anthropic API-key accounts (2026-11-17). Claude Code then runs on that key only, in its own isolated config folder; the
 *    key leaves the vault for that one run's environment (the engine) or the person's own CLI (`openLaunchKey`).
 *  - The person's APP DEFAULT (2026-11-17): a Claude account
 *    they chose themselves for every project with no account of its own. Used ONLY when they set it, and never over a
 *    project's own assignment (`claudeDefaultRules`); a project with neither is still refused.
 *  - Rollover between subscriptions is not available (A4e.6, owner decision D12): `rolloverStatus` says so.
 */
import type {
  ClaudeAccountAssignment,
  ClaudeDefaultAccount,
  ClaudeRolloverStatus,
  ClaudeWhenOut,
  CreateAiAccountRequest,
} from '../../../src/api/contract/index.ts';
import { notFound, validation } from '../../core/errors.ts';
import { isUuid } from '../../core/ids.ts';
import type { ColumnType, Kysely } from 'kysely';
import type { CoreTables } from '../../core/db/database.ts';
import { accountsDb, statusOf, type AccountRow } from './repo.ts';
import type { AccountsEnv, Actor } from './service.ts';

export const SUBSCRIPTION_HOLDS_NO_SECRET =
  'A Claude subscription signs in through Claude Code itself; this server never holds its sign-in.';

/** The checks a new subscription account passes: Anthropic's, one person's, and nothing secret in it. */
export function checkSubscription(body: CreateAiAccountRequest): void {
  if (body.vendor !== 'anthropic') throw validation('A Claude subscription is an Anthropic account.');
  if (body.scope !== 'person') throw validation('A Claude subscription belongs to one person.');
  if (body.secret !== undefined) throw validation(SUBSCRIPTION_HOLDS_NO_SECRET);
  if (body.baseUrl !== undefined && body.baseUrl !== '') throw validation('A Claude subscription has no API base.');
}

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs T to be a Record
export type ClaudeTables = {
  ai_claude_assignments: {
    org_id: string;
    project_id: string;
    user_id: string;
    account_id: string;
    updated_at: Date;
  };
  ai_claude_defaults: {
    org_id: string;
    user_id: string;
    account_id: string;
    updated_at: Date;
  };
  ai_claude_session_engines: {
    org_id: string;
    project_id: string;
    user_id: string;
    /** SQLite answers a boolean column as 0 or 1. */
    use_claude: boolean | number;
    /** What happens when the account runs out (migration 0005; `stop` when not set). */
    when_out: ColumnType<ClaudeWhenOut, ClaudeWhenOut | undefined, ClaudeWhenOut>;
    updated_at: Date;
  };
};

const claudeDb = (db: Kysely<CoreTables>) => accountsDb(db).$extendTables<ClaudeTables>();

/** Whether the person can see the project (the projects module's own predicate; the route passes it in). */
export type ProjectVisible = (projectId: string) => Promise<boolean>;

/** Why Claude Code may not start in a project for this person. */
export class ClaudeAccountRefused extends Error {
  readonly reason: 'unassigned' | 'revoked';

  constructor(reason: 'unassigned' | 'revoked') {
    super(
      reason === 'unassigned' ? 'No Claude account is assigned to this project.' : 'The Claude account is revoked.',
    );
    this.name = 'ClaudeAccountRefused';
    this.reason = reason;
  }
}

/**
 * Whether `row` may be `actor`'s Claude Code account: their own Claude subscription, or their own Anthropic API key.
 * An organisation's key, another vendor's key and another person's account never are.
 */
export function isOwnClaudeAccount(row: AccountRow, actor: Pick<Actor, 'userId'>): boolean {
  if (row.scope !== 'person' || row.owner_user_id !== actor.userId) return false;
  return row.kind === 'claude-subscription' || row.vendor === 'anthropic';
}

/** One of the actor's own Claude accounts, or not found (another person's is invisible: row-level security). */
export async function ownClaudeAccount(env: AccountsEnv, actor: Actor, accountId: string): Promise<AccountRow> {
  if (!isUuid(accountId)) throw notFound('No such AI account.');
  const row = await accountsDb(env.db)
    .selectFrom('ai_accounts')
    .selectAll()
    .where('id', '=', accountId)
    .executeTakeFirst();
  if (row === undefined) throw notFound('No such AI account.');
  // Another person's account is not found; an account the person can see but that cannot run Claude Code (an
  // organisation's key, another vendor's) is refused as the wrong kind.
  if (row.scope === 'person' && row.owner_user_id !== actor.userId) throw notFound('No such AI account.');
  if (!isOwnClaudeAccount(row, actor))
    throw validation('Only a Claude subscription or your own Anthropic key can be a project’s Claude account.');
  return row;
}

async function defaultRow(env: AccountsEnv, actor: Actor): Promise<AccountRow | null> {
  const db = claudeDb(env.db);
  const chosen = await db
    .selectFrom('ai_claude_defaults')
    .select('account_id')
    .where('org_id', '=', actor.orgId)
    .where('user_id', '=', actor.userId)
    .executeTakeFirst();
  if (chosen === undefined) return null;
  const row = await db.selectFrom('ai_accounts').selectAll().where('id', '=', chosen.account_id).executeTakeFirst();
  return row ?? null;
}

type Source = NonNullable<ClaudeAccountAssignment['source']>;

/**
 * The one replaceable rule (the proof weakens it and shows its check catches it; the app never changes it): which of
 * the project's own account and the app default a project runs as. The project's own always wins; the default only
 * stands in for a project that has none, and only when the person set one.
 */
export interface ClaudeDefaultRules {
  pick(
    project: AccountRow | null,
    fallback: AccountRow | null,
  ): { readonly row: AccountRow; readonly source: Source } | null;
}

const realDefaultRules = (): ClaudeDefaultRules => ({
  pick: (project, fallback) =>
    project !== null
      ? { row: project, source: 'project' }
      : fallback !== null
        ? { row: fallback, source: 'default' }
        : null,
});

export const claudeDefaultRules: ClaudeDefaultRules = realDefaultRules();

/** Puts the real rule back (after a mutant run). */
export function resetClaudeDefaultRules(): void {
  Object.assign(claudeDefaultRules, realDefaultRules());
}

/** The account this person's Claude Code in the project runs as, and where it comes from; null: none. */
async function effectiveRow(
  env: AccountsEnv,
  actor: Actor,
  projectId: string,
): Promise<{ readonly row: AccountRow; readonly source: Source } | null> {
  const own = await assignedRow(env, actor, projectId);
  // The default is read only for a project with no account of its own (the rule decides; it is cheap either way).
  return claudeDefaultRules.pick(own, await defaultRow(env, actor));
}

/**
 * The account the project names for this person's Claude Code (its assignment, else their app default), revoked or
 * not; null when it names none, or one that is not theirs to run Claude Code as (./claude-chat.ts shows it).
 */
export async function projectClaudeRow(env: AccountsEnv, actor: Actor, projectId: string): Promise<AccountRow | null> {
  const effective = await effectiveRow(env, actor, projectId);
  return effective !== null && isOwnClaudeAccount(effective.row, actor) ? effective.row : null;
}

async function assignedRow(env: AccountsEnv, actor: Actor, projectId: string): Promise<AccountRow | null> {
  const db = claudeDb(env.db);
  const assignment = await db
    .selectFrom('ai_claude_assignments')
    .select('account_id')
    .where('org_id', '=', actor.orgId)
    .where('project_id', '=', projectId)
    .where('user_id', '=', actor.userId)
    .executeTakeFirst();
  if (assignment === undefined) return null;
  const row = await db.selectFrom('ai_accounts').selectAll().where('id', '=', assignment.account_id).executeTakeFirst();
  return row ?? null;
}

const refOf = (row: AccountRow | null): ClaudeAccountAssignment['account'] =>
  row === null ? null : { id: row.id, label: row.label, kind: row.kind };

/** The person's two choices for the project's sessions (no row: Claude Code when an account resolves, then stop). */
export interface ClaudeSessionPrefs {
  readonly useForSessions: boolean;
  readonly whenOut: ClaudeWhenOut;
}

const view = (
  projectId: string,
  effective: { readonly row: AccountRow; readonly source: Source } | null,
  prefs: ClaudeSessionPrefs,
): ClaudeAccountAssignment => ({
  projectId,
  account: refOf(effective?.row ?? null),
  source: effective?.source ?? null,
  useForSessions: prefs.useForSessions,
  whenOut: prefs.whenOut,
  sessions: effective !== null && prefs.useForSessions ? 'claude-code' : 'agent',
});

const isWhenOut = (value: unknown): value is ClaudeWhenOut =>
  value === 'stop' || value === 'extra-usage' || value === 'api';

/**
 * Whether the person runs the project's sessions on its Claude account (2026-11-20), and what happens when it
 * runs out. No row: no (a session runs on Claude Code only when the person made it one, 2026-11-24), and stop when it runs out; the person changes either per project
 * (`setSessions`). SQLite answers a boolean column as 0 or 1.
 */
export async function sessionPrefsOf(env: AccountsEnv, actor: Actor, projectId: string): Promise<ClaudeSessionPrefs> {
  const row = await claudeDb(env.db)
    .selectFrom('ai_claude_session_engines')
    .select(['use_claude', 'when_out'])
    .where('org_id', '=', actor.orgId)
    .where('project_id', '=', projectId)
    .where('user_id', '=', actor.userId)
    .executeTakeFirst();
  return row === undefined
    ? { useForSessions: false, whenOut: 'stop' }
    : { useForSessions: Boolean(row.use_claude), whenOut: isWhenOut(row.when_out) ? row.when_out : 'stop' };
}

export async function useForSessionsOf(env: AccountsEnv, actor: Actor, projectId: string): Promise<boolean> {
  return (await sessionPrefsOf(env, actor, projectId)).useForSessions;
}

/**
 * Sets whether the project's sessions run on its Claude account for the person, and what happens when it runs out
 * (either may be left out: it keeps what it was). The assignment stays as it is.
 */
export async function setSessions(
  env: AccountsEnv,
  actor: Actor,
  projectId: string,
  change: { readonly useForSessions?: boolean | undefined; readonly whenOut?: ClaudeWhenOut | undefined },
  visible: ProjectVisible,
): Promise<ClaudeAccountAssignment> {
  if (!(await visible(projectId))) throw notFound('No such project.');
  const before = await sessionPrefsOf(env, actor, projectId);
  const prefs: ClaudeSessionPrefs = {
    useForSessions: change.useForSessions ?? before.useForSessions,
    whenOut: change.whenOut ?? before.whenOut,
  };
  const row = {
    org_id: actor.orgId,
    project_id: projectId,
    user_id: actor.userId,
    use_claude: prefs.useForSessions,
    when_out: prefs.whenOut,
    updated_at: env.now(),
  };
  await claudeDb(env.db)
    .insertInto('ai_claude_session_engines')
    .values(row)
    .onConflict((conflict) =>
      conflict
        .columns(['org_id', 'project_id', 'user_id'])
        .doUpdateSet({ use_claude: row.use_claude, when_out: row.when_out, updated_at: row.updated_at }),
    )
    .execute();
  return view(projectId, await effectiveRow(env, actor, projectId), prefs);
}

/** How long an account that ran out without saying when it resets is treated as out (then Claude Code is tried again). */
export const UNKNOWN_RESET_MS = 60 * 60_000;

/**
 * Records that a Claude account ran out of usage (Claude Code said so), until it resets: the account's row is marked
 * `limited` like any account that hit a limit (the usage meter shows it), so the project's "when it runs out" setting
 * can be followed on the next turn. Never another account: this only marks THIS one.
 */
export async function markClaudeOut(
  env: AccountsEnv,
  accountId: string,
  resetsAt: string | null,
): Promise<{ readonly until: Date }> {
  const at = env.now();
  const parsed = resetsAt === null ? Number.NaN : Date.parse(resetsAt);
  const until =
    Number.isFinite(parsed) && parsed > at.getTime() ? new Date(parsed) : new Date(at.getTime() + UNKNOWN_RESET_MS);
  await claudeDb(env.db)
    .updateTable('ai_accounts')
    .set({
      status: 'limited',
      limited_until: until,
      limited_reason: 'usage-limit',
      last_limit_at: at,
      last_limit_reason: 'usage-limit',
      last_limit_until: until,
    })
    .where('id', '=', accountId)
    .where('status', '<>', 'revoked')
    .execute();
  return { until };
}

/** Until when a Claude account is out of usage (marked by `markClaudeOut`), or null when it is not out now. */
export async function claudeOutUntil(env: AccountsEnv, accountId: string): Promise<Date | null> {
  const row = await claudeDb(env.db)
    .selectFrom('ai_accounts')
    .selectAll()
    .where('id', '=', accountId)
    .executeTakeFirst();
  if (row === undefined) return null;
  const status = statusOf(row, env.now());
  return status.kind === 'limited' ? new Date(status.until) : null;
}

/**
 * What this person's session turns in the project run on (2026-11-20): Claude Code as the ONE account
 * `claudeAssignmentFor` names (strict), unless they chose this app's agent for the project; the agent when there is
 * no account at all. A revoked account is a refusal, said as such: it never quietly moves the session to the API.
 */
export async function sessionEngineFor(
  env: AccountsEnv,
  actor: Actor,
  projectId: string,
): Promise<
  | { readonly kind: 'agent' }
  | { readonly kind: 'claude-code'; readonly accountId: string; readonly label: string; readonly billed: boolean }
  | { readonly kind: 'refused'; readonly message: string }
> {
  try {
    const assignment = await claudeAssignmentFor(env, actor, projectId);
    return {
      kind: 'claude-code',
      accountId: assignment.accountId,
      label: assignment.label,
      billed: assignment.kind === 'api-key',
    };
  } catch (error) {
    if (!(error instanceof ClaudeAccountRefused)) throw error;
    return error.reason === 'unassigned' ? { kind: 'agent' } : { kind: 'refused', message: error.message };
  }
}

export async function getAssignment(
  env: AccountsEnv,
  actor: Actor,
  projectId: string,
  visible: ProjectVisible,
): Promise<ClaudeAccountAssignment> {
  if (!(await visible(projectId))) throw notFound('No such project.');
  return view(projectId, await effectiveRow(env, actor, projectId), await sessionPrefsOf(env, actor, projectId));
}

/** The person's app default Claude account, or none. */
export async function getDefault(env: AccountsEnv, actor: Actor): Promise<ClaudeDefaultAccount> {
  return { account: refOf(await defaultRow(env, actor)) };
}

/** Sets (one of the person's own Claude accounts, not revoked) or clears (null) the app default. */
export async function setDefault(
  env: AccountsEnv,
  actor: Actor,
  accountId: string | null,
): Promise<ClaudeDefaultAccount> {
  const db = claudeDb(env.db);
  if (accountId === null) {
    await db
      .deleteFrom('ai_claude_defaults')
      .where('org_id', '=', actor.orgId)
      .where('user_id', '=', actor.userId)
      .execute();
    return { account: null };
  }
  const account = await ownClaudeAccount(env, actor, accountId);
  if (account.status === 'revoked') throw validation('A revoked account cannot be the default.');
  const row = { org_id: actor.orgId, user_id: actor.userId, account_id: account.id, updated_at: env.now() };
  await db
    .insertInto('ai_claude_defaults')
    .values(row)
    .onConflict((conflict) =>
      conflict.columns(['org_id', 'user_id']).doUpdateSet({ account_id: row.account_id, updated_at: row.updated_at }),
    )
    .execute();
  return { account: refOf(account) };
}

export async function setAssignment(
  env: AccountsEnv,
  actor: Actor,
  projectId: string,
  accountId: string | null,
  visible: ProjectVisible,
): Promise<ClaudeAccountAssignment> {
  if (!(await visible(projectId))) throw notFound('No such project.');
  const db = claudeDb(env.db);
  if (accountId === null) {
    await db
      .deleteFrom('ai_claude_assignments')
      .where('org_id', '=', actor.orgId)
      .where('project_id', '=', projectId)
      .where('user_id', '=', actor.userId)
      .execute();
    // Cleared: the project now runs as the app default if the person set one, else it is refused.
    return view(projectId, await effectiveRow(env, actor, projectId), await sessionPrefsOf(env, actor, projectId));
  }
  const account = await ownClaudeAccount(env, actor, accountId);
  if (account.status === 'revoked') throw validation('A revoked account cannot be assigned.');
  const row = {
    org_id: actor.orgId,
    project_id: projectId,
    user_id: actor.userId,
    account_id: account.id,
    updated_at: env.now(),
  };
  await db
    .insertInto('ai_claude_assignments')
    .values(row)
    .onConflict((conflict) =>
      conflict
        .columns(['org_id', 'project_id', 'user_id'])
        .doUpdateSet({ account_id: row.account_id, updated_at: row.updated_at }),
    )
    .execute();
  return view(projectId, { row: account, source: 'project' }, await sessionPrefsOf(env, actor, projectId));
}

/**
 * The ONE account the actor's Claude Code runs in this project as, with its kind and where it comes from: the
 * project's own assignment, else the app default the person set. Strict: neither throws `unassigned` (nothing falls
 * back to another of the person's accounts, or to some other key), a revoked one throws `revoked` (a revoked project
 * account is never replaced by the default). Keyed by project AND person: another member's choice is never theirs.
 */
export async function claudeAssignmentFor(
  env: AccountsEnv,
  actor: Actor,
  projectId: string,
): Promise<{
  readonly accountId: string;
  readonly label: string;
  readonly kind: AccountRow['kind'];
  readonly source: Source;
}> {
  const effective = await effectiveRow(env, actor, projectId);
  if (effective === null || !isOwnClaudeAccount(effective.row, actor)) throw new ClaudeAccountRefused('unassigned');
  const { row, source } = effective;
  if (statusOf(row, env.now()).kind === 'revoked') throw new ClaudeAccountRefused('revoked');
  return { accountId: row.id, label: row.label, kind: row.kind, source };
}

/** As `claudeAssignmentFor`, without the kind (the engines' and the routes' reader; its shape is relied on). */
export async function claudeAccountFor(
  env: AccountsEnv,
  actor: Actor,
  projectId: string,
): Promise<{ readonly accountId: string; readonly label: string }> {
  const { accountId, label } = await claudeAssignmentFor(env, actor, projectId);
  return { accountId, label };
}

/** A4e.6: subscription rollover is a stub that is never available (D12; A0.7 says the terms may forbid it). */
export function rolloverStatus(): ClaudeRolloverStatus {
  return { state: 'not_available', reason: 'terms' };
}
