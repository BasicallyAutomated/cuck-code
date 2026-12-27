/**
 * `ask_human` through the attention inbox (A4e.2, DESIGN § Claude Code and this app talking to each other › 1b): an
 * outside MCP client that cannot elicit (Claude Code without elicitation, any other client) asks the person, and the
 * question lands in their inbox (and on their phone) as a one-question, blocking batch. The person answers it there
 * (the batch card, `answerAttentionQuestion`) and the waiting call reads the answer; a dismissed item answers null.
 *
 * It reuses the batch machinery on purpose: the inbox, its push, its card and its answer route already exist. Two
 * things differ from `ask_later`: the batch is the ask's own (never appended to), and an answer makes no follow-up
 * task (the caller is waiting for it; nothing went on under an assumption).
 */
import { randomUUID } from 'node:crypto';
import { dismissQuestion, startBatch, type QuestionBatchPartShape } from '@cuckcode/agent-runtime';
import type { Kysely } from 'kysely';
import type { CoreTables } from '../../core/db/database.ts';
import type { AppServices } from '../../core/module.ts';
import { attentionDb } from './repo.ts';
import { fileItem, type Owner } from './service.ts';

/** An ask's batch names its connection where a session id would be: `mcp:<connectionId>`. */
export const ASK_SESSION_PREFIX = 'mcp:';

export const isAskBatch = (sessionId: string): boolean => sessionId.startsWith(ASK_SESSION_PREFIX);

export interface AskSpec {
  readonly connectionId: string;
  /** The connection's name, as the person gave it (shown on the item). */
  readonly connectionLabel: string;
  /** The project the ask is about; an ask that names none is filed under its connection. */
  readonly projectId: string;
  readonly question: string;
  /** Answers to pick from; empty: a free answer. */
  readonly choices: readonly string[];
}

/** Files the ask: its own batch and inbox item, pushed to the person. Answers the ask's id (the batch's). */
export async function fileAsk(
  db: Kysely<CoreTables>,
  services: AppServices,
  owner: Owner,
  spec: AskSpec,
): Promise<{ readonly askId: string; readonly attentionId: string }> {
  const id = randomUUID();
  const created = startBatch(
    id,
    {
      question: spec.question,
      // The batch card shows the assumption beside the question: here, that nothing goes on until the answer.
      assumption: `nothing yet: ${spec.connectionLabel} waits for your answer`,
      options: spec.choices.map((label) => ({ label, recommended: false })),
      blocking: true,
    },
    null,
  );
  const filed = await fileItem(db, services, owner, {
    kind: 'question_batch',
    dedupeKey: `ask:${id}`,
    projectId: spec.projectId,
    source: { kind: 'connection', connectionId: spec.connectionId, label: spec.connectionLabel },
    title: `${spec.connectionLabel} asks: ${spec.question}`,
    partId: id,
    urgency: 'high',
    push: true,
  });
  const part: QuestionBatchPartShape = { ...created, attentionId: filed.id };
  const now = services.now();
  await attentionDb(db)
    .insertInto('attention_batches')
    .values({
      id,
      user_id: owner.userId,
      org_id: owner.orgId,
      project_id: spec.projectId,
      session_id: `${ASK_SESSION_PREFIX}${spec.connectionId}`,
      part: JSON.stringify(part),
      attention_id: filed.id,
      created_at: now,
      updated_at: now,
    })
    .execute();
  return { askId: id, attentionId: filed.id };
}

export type AskState =
  | { readonly state: 'waiting' }
  | { readonly state: 'answered'; readonly answer: string | null }
  | { readonly state: 'dismissed' }
  | { readonly state: 'unknown' };

/**
 * Where an ask stands, read as the person (row-level security: only their own asks, in their organisation, and only
 * this connection's). A dismissed item is a dismissed ask: its question is marked so, and it answers null.
 */
export async function askState(
  db: Kysely<CoreTables>,
  services: AppServices,
  askId: string,
  connectionId: string,
): Promise<AskState> {
  const handle = attentionDb(db);
  const row = await handle
    .selectFrom('attention_batches')
    .select(['id', 'part', 'attention_id', 'session_id'])
    .where('id', '=', askId)
    .where('session_id', '=', `${ASK_SESSION_PREFIX}${connectionId}`)
    .executeTakeFirst();
  if (row === undefined) return { state: 'unknown' };
  const question = row.part.questions[0];
  if (question === undefined) return { state: 'unknown' };
  if (question.status === 'answered') return { state: 'answered', answer: answerText(question) };
  if (question.status === 'dismissed') return { state: 'dismissed' };
  if (row.attention_id === null) return { state: 'waiting' };
  const item = await handle
    .selectFrom('attention_items')
    .select('status')
    .where('id', '=', row.attention_id)
    .executeTakeFirst();
  if (item?.status !== 'dismissed') return { state: 'waiting' };
  const dismissed = dismissQuestion(row.part, question.id);
  if (dismissed !== null) {
    await handle
      .updateTable('attention_batches')
      .set({ part: JSON.stringify(dismissed), updated_at: services.now() })
      .where('id', '=', row.id)
      .execute();
  }
  return { state: 'dismissed' };
}

/** The answer as the caller reads it: the picked choice's words, else the free text. */
function answerText(question: QuestionBatchPartShape['questions'][number]): string | null {
  const picked = question.answer?.optionIds[0];
  const option = question.options.find((candidate) => candidate.id === picked);
  return option?.label ?? question.answer?.text ?? null;
}
