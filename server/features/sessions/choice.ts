/**
 * The model and effort a person picked for a session (migration 0011; src/api/contract/code.ts › CodeSession.modelId
 * and effort): set through `updateCodeSession`, returned on the session's reads, copied to a fork. Null is no pick
 * (the person's defaults). The client keeps the same choice on the device too, for a server older than the field.
 *
 * A turn runs with it (`savedChoiceOver`, read by ./service.ts › replyEvents): what the message names wins, field by
 * field; a field it leaves out is the session's saved one; with neither, the session's routing (./main-route.ts) or
 * the host's default model decides, as before. A client that sends no model (local mode did not, 2026-11-25) still
 * runs on the person's pick.
 *
 * The chat's Claude account (migration 0021, `claudeAccountId`) is kept here too: the account its Claude Code turns run
 * as instead of the project's (./claude-account-pick.ts checks a pick when it is made, ../accounts/claude.ts at every
 * turn). A turn reads it when it starts, so a pick made while one runs applies from the next.
 */
import type { Kysely } from 'kysely';
import type { CodeEffort } from '../../../src/api/contract/index.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { sessionsDb } from './store.ts';

export interface SessionChoice {
  readonly modelId: string | null;
  readonly effort: CodeEffort | null;
  /** The Claude account its Claude Code turns run as; null: the project's. */
  readonly claudeAccountId: string | null;
}

const NO_CHOICE: SessionChoice = { modelId: null, effort: null, claudeAccountId: null };

/** The effort a session row holds: "none" is stored as low with thinking_off (migration 0039). */
export const savedEffortOf = (row: {
  readonly effort_level: CodeEffort | null;
  readonly thinking_off?: boolean | number | null;
}): CodeEffort | null => (row.thinking_off === true || row.thinking_off === 1 ? 'none' : row.effort_level);

/** The columns that store `effort` (the inverse of savedEffortOf). */
const storedEffort = (effort: CodeEffort | null) =>
  effort === 'none'
    ? { effort_level: 'low' as const, thinking_off: true }
    : { effort_level: effort, thinking_off: false };

export async function sessionChoiceOf(db: Kysely<CoreTables>, sessionId: string): Promise<SessionChoice> {
  const row = await sessionsDb(db)
    .selectFrom('agent_sessions')
    .select(['model_id', 'effort_level', 'thinking_off', 'claude_account_id'])
    .where('id', '=', sessionId)
    .executeTakeFirst();
  return row === undefined
    ? NO_CHOICE
    : { modelId: row.model_id, effort: savedEffortOf(row), claudeAccountId: row.claude_account_id };
}

/** Sets what the patch names (absent: unchanged). */
export async function setSessionChoice(
  db: Kysely<CoreTables>,
  sessionId: string,
  patch: {
    readonly modelId?: string | null;
    readonly effort?: CodeEffort | null;
    readonly claudeAccountId?: string | null;
  },
): Promise<void> {
  if (patch.modelId === undefined && patch.effort === undefined && patch.claudeAccountId === undefined) return;
  await sessionsDb(db)
    .updateTable('agent_sessions')
    .set({
      ...(patch.modelId === undefined ? {} : { model_id: patch.modelId }),
      ...(patch.effort === undefined ? {} : storedEffort(patch.effort)),
      ...(patch.claudeAccountId === undefined ? {} : { claude_account_id: patch.claudeAccountId }),
    })
    .where('id', '=', sessionId)
    .execute();
}

/** A fork answers with the model, effort and Claude account its source was set to. */
export async function copySessionChoice(db: Kysely<CoreTables>, fromId: string, toId: string): Promise<void> {
  await setSessionChoice(db, toId, await sessionChoiceOf(db, fromId));
}

/** A message's model and effort over the session's saved ones: the message's win, field by field. */
export function savedChoiceOver(
  message: { readonly modelId?: string; readonly effort?: CodeEffort },
  saved: SessionChoice,
): { readonly modelId?: string; readonly effort?: CodeEffort } {
  const modelId = message.modelId ?? saved.modelId ?? undefined;
  const effort = message.effort ?? saved.effort ?? undefined;
  return { ...(modelId === undefined ? {} : { modelId }), ...(effort === undefined ? {} : { effort }) };
}
