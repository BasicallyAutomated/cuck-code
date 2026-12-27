/**
 * The batch's pure rules (A2b.12, DESIGN § Harness ideas 8): questions pile up in one `question_batch` part with the
 * assumption each was asked under; an answer closes one question, and an answer that overturns the assumption
 * (`overturns`, ./contract/questions.ts) is the one that makes a follow-up task. No clock, no store: the server's
 * attention module keeps the batch and calls these, and the tests call them directly.
 */
import { overturns, type BatchQuestion, type QuestionBatchPartShape } from '../contract/questions.ts';

/** What the model gives the tool for one question. */
export interface QuestionInput {
  readonly question: string;
  /** One line: what the agent does meanwhile ("Assumed: the staging database"). */
  readonly assumption: string;
  /** Short answers to pick from (empty: free text). `recommended` marks the agent's own pick, the assumption. */
  readonly options: readonly { readonly label: string; readonly recommended: boolean }[];
  readonly blocking: boolean;
}

export const MAX_QUESTIONS_PER_BATCH = 20;

/** A question as the batch holds it: open, with ids made from the batch's and its place in it. */
export function makeQuestion(batchId: string, position: number, input: QuestionInput): BatchQuestion {
  const id = `${batchId}-q${String(position + 1)}`;
  return {
    id,
    question: input.question.trim(),
    assumption: input.assumption.trim(),
    options: input.options.map((option, index) => ({
      id: `${id}-o${String(index + 1)}`,
      label: option.label.trim(),
      recommended: option.recommended,
    })),
    blocking: input.blocking,
    status: 'open',
    answer: null,
    overturned: null,
  };
}

/** A new batch holding its first question. */
export function startBatch(
  batchId: string,
  input: QuestionInput,
  askedBy: QuestionBatchPartShape['askedBy'],
): QuestionBatchPartShape {
  return {
    type: 'question_batch',
    id: batchId,
    questions: [makeQuestion(batchId, 0, input)],
    askedBy,
    attentionId: null,
  };
}

/** The batch with one more question; null when it is full (the caller starts another batch). */
export function appendQuestion(batch: QuestionBatchPartShape, input: QuestionInput): QuestionBatchPartShape | null {
  if (batch.questions.length >= MAX_QUESTIONS_PER_BATCH) return null;
  return { ...batch, questions: [...batch.questions, makeQuestion(batch.id, batch.questions.length, input)] };
}

export const openQuestions = (batch: QuestionBatchPartShape): readonly BatchQuestion[] =>
  batch.questions.filter((question) => question.status === 'open');

export interface Answered {
  readonly batch: QuestionBatchPartShape;
  readonly question: BatchQuestion;
  /** The answer overturned the assumption: the caller makes ONE follow-up task and `withFollowUp`s it. */
  readonly overturned: boolean;
}

/**
 * Answers one open question. Null when the question is not in the batch or is no longer open (a second answer never
 * counts: it cannot make a second follow-up). An option id the question does not offer is dropped.
 */
export function answerQuestion(
  batch: QuestionBatchPartShape,
  questionId: string,
  answer: { readonly optionIds: readonly string[]; readonly text: string | null },
): Answered | null {
  const found = batch.questions.find((question) => question.id === questionId);
  if (found?.status !== 'open') return null;
  const offered = new Set(found.options.map((option) => option.id));
  const given = {
    optionIds: answer.optionIds.filter((id) => offered.has(id)),
    text: answer.text === null || answer.text.trim() === '' ? null : answer.text.trim(),
  };
  const question: BatchQuestion = { ...found, status: 'answered', answer: given };
  return {
    batch: { ...batch, questions: batch.questions.map((entry) => (entry.id === questionId ? question : entry)) },
    question,
    overturned: overturns(found, given),
  };
}

/** Marks a question dismissed (the person chose not to answer: the assumption stands, no follow-up). */
export function dismissQuestion(batch: QuestionBatchPartShape, questionId: string): QuestionBatchPartShape | null {
  const found = batch.questions.find((question) => question.id === questionId);
  if (found?.status !== 'open') return null;
  return {
    ...batch,
    questions: batch.questions.map((entry) => (entry.id === questionId ? { ...entry, status: 'dismissed' } : entry)),
  };
}

/** The batch with the follow-up task an overturning answer made linked to its question. */
export function withFollowUp(
  batch: QuestionBatchPartShape,
  questionId: string,
  followUp: { readonly taskId: string; readonly title: string },
): QuestionBatchPartShape {
  return {
    ...batch,
    questions: batch.questions.map((entry) => (entry.id === questionId ? { ...entry, overturned: followUp } : entry)),
  };
}

/** One line for the follow-up task: what was assumed, and what the person said instead. */
export function followUpTitle(question: BatchQuestion): string {
  const answer = question.answer;
  const picked = (answer?.optionIds ?? [])
    .map((id) => question.options.find((option) => option.id === id)?.label)
    .filter((label): label is string => label !== undefined);
  const said = [...picked, ...(answer?.text === null || answer?.text === undefined ? [] : [answer.text])].join('; ');
  return `Redo with the answer: ${question.question} (assumed: ${question.assumption}; answer: ${said})`.slice(0, 300);
}
