/**
 * A chat's own conversation in a registered harness (migration 0022, `engine_harness_sessions`): its id per harness
 * and account, so the next turn resumes it there (as `engine_claude_sessions` keeps Claude Code's), and the model the
 * harness ran on last (the model menu's "last ran on"). Ids only.
 */
import type { AppServices } from '../../core/module.ts';
import { asOwner, type SessionOwner } from './store.ts';

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs T to be a Record
type HarnessSessionTables = {
  engine_harness_sessions: {
    session_id: string;
    harness: string;
    account_id: string;
    engine_session_id: string;
    model_id: string | null;
    updated_at: Date;
  };
};

export async function harnessResumeIdOf(
  services: AppServices,
  owner: SessionOwner,
  sessionId: string,
  harness: string,
  accountId: string,
): Promise<string | null> {
  const row = await asOwner(services, owner, (db) =>
    db
      .$extendTables<HarnessSessionTables>()
      .selectFrom('engine_harness_sessions')
      .select('engine_session_id')
      .where('session_id', '=', sessionId)
      .where('harness', '=', harness)
      .where('account_id', '=', accountId)
      .executeTakeFirst(),
  );
  return row?.engine_session_id ?? null;
}

export async function saveHarnessResumeId(
  services: AppServices,
  owner: SessionOwner,
  sessionId: string,
  harness: string,
  accountId: string,
  engineSessionId: string,
  modelId: string | null,
): Promise<void> {
  const row = {
    session_id: sessionId,
    harness,
    account_id: accountId,
    engine_session_id: engineSessionId.slice(0, 200),
    model_id: modelId === null ? null : modelId.slice(0, 300),
    updated_at: services.now(),
  };
  await asOwner(services, owner, (db) =>
    db
      .$extendTables<HarnessSessionTables>()
      .insertInto('engine_harness_sessions')
      .values(row)
      .onConflict((conflict) =>
        conflict.columns(['session_id', 'harness', 'account_id']).doUpdateSet({
          engine_session_id: row.engine_session_id,
          updated_at: row.updated_at,
          ...(row.model_id === null ? {} : { model_id: row.model_id }),
        }),
      )
      .execute(),
  );
}

/** The model OpenCode reported in the chat's newest run, or null. */
export async function harnessReportedModelOf(
  services: AppServices,
  owner: SessionOwner,
  sessionId: string,
  harness: string,
): Promise<string | null> {
  const row = await asOwner(services, owner, (db) =>
    db
      .$extendTables<HarnessSessionTables>()
      .selectFrom('engine_harness_sessions')
      .select('model_id')
      .where('session_id', '=', sessionId)
      .where('harness', '=', harness)
      .where('model_id', 'is not', null)
      .orderBy('updated_at', 'desc')
      .executeTakeFirst(),
  );
  return row?.model_id ?? null;
}

/**
 * A rewind (./rewind.ts): the chat's conversations in every registered harness are let go, so its next turn there
 * starts fresh with the summary handoff of the turns it keeps (Codex and OpenCode cannot cut their own conversation
 * here yet). True when there was one.
 */
export async function forgetHarnessConversations(
  services: AppServices,
  owner: SessionOwner,
  sessionId: string,
): Promise<boolean> {
  const deleted = await asOwner(services, owner, (db) =>
    db
      .$extendTables<HarnessSessionTables>()
      .deleteFrom('engine_harness_sessions')
      .where('session_id', '=', sessionId)
      .executeTakeFirst(),
  );
  return Number(deleted.numDeletedRows) > 0;
}
