/**
 * Batched questions (A2b.12): the host side of the `ask_later` tool. A non-blocking question is added to the
 * session's open batch (one `question_batch` part, one inbox item) and the agent carries on; the person answers each
 * question from the inbox or the transcript; an answer that overturns the assumption makes ONE follow-up task, once,
 * and links it on the question. The pure rules are the runtime's (`@cuckcode/agent-runtime` › questions).
 */
import { randomUUID } from 'node:crypto';
import {
  answerQuestion,
  appendQuestion,
  followUpTitle,
  openQuestions,
  startBatch,
  withFollowUp,
  overturns,
  type BatchQuestion,
  type QuestionBatchPartShape,
  type QuestionInput,
  type QuestionReceipt,
  type QuestionSink,
} from '@cuckcode/agent-runtime';
import type { Kysely } from 'kysely';
import type { CoreTables } from '../../core/db/database.ts';
import { withTenant } from '../../core/db/tenancy.ts';
import { conflict, notFound } from '../../core/errors.ts';
import type { AppServices } from '../../core/module.ts';
import { isAskBatch } from './ask-human.ts';
import { attentionDb } from './repo.ts';
import { fileItem, type Owner } from './service.ts';

/** The rules a mutant can break (A2b.12's proof). */
export interface QuestionServerRules {
  /** Whether an answer overturns the assumption (the runtime's rule: another option than the assumed one, or text). */
  readonly overturns: (question: BatchQuestion, answer: NonNullable<BatchQuestion['answer']>) => boolean;
  /** An overturning answer makes its follow-up task. */
  readonly makesFollowUp: boolean;
}

export const QUESTION_SERVER_RULES: QuestionServerRules = { overturns, makesFollowUp: true };

/** A session may hold this many batches with open questions: past it the agent is told to carry on without asking. */
export const MAX_OPEN_BATCHES = 5;

export interface SessionRef {
  readonly sessionId: string;
  readonly projectId: string;
  readonly askedBy?: QuestionBatchPartShape['askedBy'];
}

const countOpen = (part: QuestionBatchPartShape): number => openQuestions(part).length;

/** Adds a question to the session's open batch (or starts one) and puts the batch in the inbox. */
export async function recordQuestion(
  db: Kysely<CoreTables>,
  services: AppServices,
  owner: Owner,
  session: SessionRef,
  input: QuestionInput,
): Promise<QuestionReceipt> {
  const handle = attentionDb(db);
  const open = handle
    .selectFrom('attention_batches')
    .selectAll()
    .where('session_id', '=', session.sessionId)
    .orderBy('updated_at', 'desc');
  // The old hosted database locks the session's batches; on SQLite the transaction already holds the one writer (L.6).
  const batches = await open.execute();
  const withOpen = batches.filter((row) => countOpen(row.part) > 0);
  const now = services.now();
  const current = withOpen[0];
  if (current !== undefined) {
    const next = appendQuestion(current.part, input);
    if (next !== null) {
      await handle
        .updateTable('attention_batches')
        .set({ part: JSON.stringify(next), updated_at: now })
        .where('id', '=', current.id)
        .execute();
      return { recorded: true, batch: next };
    }
  }
  if (withOpen.length >= MAX_OPEN_BATCHES) return { recorded: false, why: 'limit' };
  const id = randomUUID();
  const created = startBatch(id, input, session.askedBy ?? null);
  const filed = await fileItem(db, services, owner, {
    kind: 'question_batch',
    dedupeKey: `batch:${id}`,
    projectId: session.projectId,
    source: { kind: 'session', sessionId: session.sessionId },
    title: 'The agent has questions for you',
    partId: id,
    urgency: 'normal',
    push: true,
  });
  const part: QuestionBatchPartShape = { ...created, attentionId: filed.id };
  await handle
    .insertInto('attention_batches')
    .values({
      id,
      user_id: owner.userId,
      org_id: owner.orgId,
      project_id: session.projectId,
      session_id: session.sessionId,
      part: JSON.stringify(part),
      attention_id: filed.id,
      created_at: now,
      updated_at: now,
    })
    .execute();
  return { recorded: true, batch: part };
}

/** The host side of `ask_later` for one person: each call runs in their own tenant transaction. */
export function questionSink(services: AppServices, owner: Owner): QuestionSink {
  return {
    record: (input, options) =>
      withTenant(services.db, owner, (trx) =>
        recordQuestion(trx, services, owner, { sessionId: options.sessionId, projectId: options.projectId }, input),
      ),
  };
}

/** Answers one question of a batch. A question already answered is a conflict (a second answer is never a second task). */
export async function answerBatchQuestion(
  db: Kysely<CoreTables>,
  services: AppServices,
  owner: Owner,
  batchId: string,
  questionId: string,
  answer: { readonly optionIds: readonly string[]; readonly text: string | null },
  rules: QuestionServerRules = QUESTION_SERVER_RULES,
): Promise<QuestionBatchPartShape> {
  const handle = attentionDb(db);
  const one = handle.selectFrom('attention_batches').selectAll().where('id', '=', batchId);
  const row = await one.executeTakeFirst();
  if (row === undefined) throw notFound('That batch');
  const answered = answerQuestion(row.part, questionId, answer);
  if (answered === null) {
    if (!row.part.questions.some((question) => question.id === questionId)) throw notFound('That question');
    throw conflict('That question was already answered.');
  }
  let part = answered.batch;
  const now = services.now();
  // An `ask_human` batch (./ask-human.ts) makes no follow-up: its caller waited for the answer and reads it.
  if (
    rules.makesFollowUp &&
    !isAskBatch(row.session_id) &&
    rules.overturns(answered.question, answered.question.answer ?? answer)
  ) {
    const title = followUpTitle(answered.question);
    const followUpId = randomUUID();
    const made = await handle
      .insertInto('question_follow_ups')
      .values({
        id: followUpId,
        user_id: owner.userId,
        org_id: owner.orgId,
        project_id: row.project_id,
        session_id: row.session_id,
        batch_id: batchId,
        question_id: questionId,
        title,
        status: 'open',
        created_at: now,
      })
      .onConflict((conflictOn) => conflictOn.columns(['batch_id', 'question_id']).doNothing())
      .returning('id')
      .executeTakeFirst();
    if (made !== undefined) part = withFollowUp(part, questionId, { taskId: made.id, title });
  }
  await handle
    .updateTable('attention_batches')
    .set({ part: JSON.stringify(part), updated_at: now })
    .where('id', '=', batchId)
    .execute();
  if (row.attention_id !== null) {
    await handle
      .updateTable('attention_items')
      .set(countOpen(part) === 0 ? { status: 'done', resolved_at: now, read_at: now } : { read_at: now })
      .where('id', '=', row.attention_id)
      .where('status', '=', 'open')
      .execute();
  }
  return part;
}

/** The follow-up tasks the person's answers made (what the queue picks up; the batch part links each by id). */
export async function listFollowUps(
  db: Kysely<CoreTables>,
): Promise<
  readonly { readonly id: string; readonly title: string; readonly sessionId: string; readonly status: string }[]
> {
  const rows = await attentionDb(db)
    .selectFrom('question_follow_ups')
    .select(['id', 'title', 'session_id', 'status'])
    .orderBy('created_at', 'desc')
    .limit(100)
    .execute();
  return rows.map((row) => ({ id: row.id, title: row.title, sessionId: row.session_id, status: row.status }));
}
