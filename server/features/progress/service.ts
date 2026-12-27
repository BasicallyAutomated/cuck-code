/**
 * What the board does over a `ProgressSource` (A2b.18): read the project's ledger-style plan files, compute the board
 * (./board.ts), and answer a question — the answer goes to the inbox's batch AND into the plan, which moves the line
 * it blocked. The source is every effect the board needs (files, lanes, activity, questions, fleet, queue), so the
 * real wiring (./source.ts) and a test's in-memory one run the same code.
 */
import type { AnswerProgressQuestionRequest, ProgressPlanRef, ProgressView } from '../../../src/api/contract/index.ts';
import { conflict, notFound, validation } from '../../core/errors.ts';
import {
  buildBoard,
  boardLines,
  PROGRESS_RULES,
  type BoardFacts,
  type LaneFact,
  type ProgressRules,
  type QuestionFact,
} from './board.ts';
import { parseLedger } from './ledger.ts';
import { writeAnswer } from './writeback.ts';

export interface PlanFile {
  readonly text: string;
  /** Changes whenever the file does (an etag). */
  readonly tag: string | null;
}

export interface ProgressSource {
  /** Root-relative paths of the project's ledger-style plan files, in the order to show them. */
  planFiles(): Promise<readonly string[]>;
  read(path: string): Promise<PlanFile | null>;
  /** Writes the file unless its tag moved since `expected` (then it throws a conflict). */
  write(path: string, text: string, expected: string | null): Promise<void>;
  /** The project's lanes, or null when they cannot be read here (no git): unknown, never "none". */
  lanes(): Promise<readonly LaneFact[] | null>;
  /** The open questions of the project's batches. */
  questions(): Promise<readonly QuestionFact[]>;
  /** A question already answered, with what was answered; null when it is still open or unknown. */
  answered(batchId: string, questionId: string): Promise<{ readonly answer: string } | null>;
  /** Answers one question through the inbox's batch (a conflict when it was answered already). */
  answer(
    batchId: string,
    questionId: string,
    answer: { readonly optionIds: readonly string[]; readonly text: string | null },
  ): Promise<void>;
  machines(): Promise<readonly { readonly name: string; readonly online: boolean }[]>;
  queue(): Promise<{ readonly queued: number; readonly running: number } | null>;
  now(): number;
}

const refOf = (path: string, title: string): ProgressPlanRef => ({ path, title: title === '' ? path : title });

async function factsFor(source: ProgressSource, path: string, file: PlanFile): Promise<BoardFacts> {
  const ledger = parseLedger(file.text);
  const [lanes, questions, machines, queue] = await Promise.all([
    source.lanes(),
    source.questions(),
    source.machines(),
    source.queue(),
  ]);
  return { plan: refOf(path, ledger.title), ledger, lanes, questions, machines, queue, now: source.now() };
}

/** The plan list and the chosen plan's board (the first plan when none is named). */
export async function progressView(
  source: ProgressSource,
  plan?: string,
  rules: ProgressRules = PROGRESS_RULES,
): Promise<ProgressView> {
  const paths = await source.planFiles();
  const refs: ProgressPlanRef[] = [];
  let board: ProgressView['board'] = null;
  let chosen: { path: string; file: PlanFile } | null = null;
  for (const path of paths) {
    const file = await source.read(path);
    if (file === null) continue;
    refs.push(refOf(path, parseLedger(file.text).title));
    if ((plan === undefined && chosen === null) || plan === path) chosen = { path, file };
  }
  if (plan !== undefined && chosen === null) throw notFound('That plan');
  if (chosen !== null) board = buildBoard(await factsFor(source, chosen.path, chosen.file), rules);
  return { plans: refs, board };
}

const dayOf = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

/**
 * Answers a question and writes the answer into the plan. Idempotent for a retry: a question already answered with
 * its line not yet marked only gets the plan write (so a failed write never needs a second, refused, answer).
 */
export async function answerProgressQuestion(
  source: ProgressSource,
  request: AnswerProgressQuestionRequest,
  rules: ProgressRules = PROGRESS_RULES,
): Promise<ProgressView> {
  if (!(await source.planFiles()).includes(request.plan)) throw notFound('That plan');
  const file = await source.read(request.plan);
  if (file === null) throw notFound('That plan');
  const facts = await factsFor(source, request.plan, file);
  const open = facts.questions.find(
    (question) => question.batchId === request.batchId && question.questionId === request.questionId,
  );
  let answerText: string;
  if (open !== undefined) {
    const labels = request.optionIds.map((optionId) => {
      const option = open.options.find((candidate) => candidate.id === optionId);
      if (option === undefined) throw validation('That question offers no such answer.');
      return option.label;
    });
    const typed = request.text?.trim() ?? '';
    answerText = [...labels, ...(typed === '' ? [] : [typed])].join('; ');
    if (answerText === '') throw validation('Choose an answer or type one.');
  } else {
    const done = await source.answered(request.batchId, request.questionId);
    if (done === null) throw notFound('That question');
    answerText = done.answer;
  }
  const lines = boardLines(facts);
  const question: QuestionFact = open ?? {
    batchId: request.batchId,
    questionId: request.questionId,
    sessionId: '',
    question: '',
    assumption: '',
    options: [],
    blocking: false,
  };
  const targets = rules.unblocks(question, lines).map((line) => line.source);
  if (open !== undefined) {
    await source.answer(request.batchId, request.questionId, { optionIds: request.optionIds, text: request.text });
  }
  if (targets.length > 0) {
    const next = writeAnswer(file.text, targets, {
      questionId: request.questionId,
      answer: answerText,
      date: dayOf(source.now()),
    });
    if (next !== file.text) {
      try {
        await source.write(request.plan, next, file.tag);
      } catch (error) {
        if (error instanceof Error && 'code' in error && error.code === 'conflict') throw error;
        throw conflict(
          'The answer was recorded, but the plan could not be written. Answer again to write it into the plan.',
        );
      }
    }
  } else if (open === undefined) {
    throw conflict('That question was already answered.');
  }
  return progressView(source, request.plan, rules);
}
