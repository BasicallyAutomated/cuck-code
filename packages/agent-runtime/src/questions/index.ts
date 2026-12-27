/**
 * The `questions` folder (A2b.12, DESIGN § Harness ideas 8: batched questions with labelled assumptions).
 * `ask_later` puts a question to the person WITHOUT stopping the turn: it records "assumed X", the agent carries on
 * with X, and the questions are presented together (one `question_batch` part, one attention item). A question the
 * agent truly cannot go on without is `blocking`, and that one parks the turn like `ask_user`. An answer that
 * overturns the assumption makes a follow-up task (the host's side, `./batch.ts` holds the rule).
 *
 * Like `capability-gaps`, the tool exists only where a host supplies the sink (`createQuestionToolSet`, passed in
 * `extraToolSets`): the server's attention module keeps the batch. The registered `toolset` is the empty default.
 */
import type { QuestionBatchPartShape } from '../contract/questions.ts';
import { f, object } from '../tools/shared/schema.ts';
import { defineTool, defineToolSet, type AgentToolResult, type ToolSet } from '../tools/types.ts';
import type { QuestionInput } from './batch.ts';

export * from './batch.ts';

export const ASK_LATER = 'ask_later';
export const QUESTIONS_FOLDER = 'questions';

/** What the host answers: the batch as it now stands, or why the question was not kept. */
export type QuestionReceipt =
  | { readonly recorded: true; readonly batch: QuestionBatchPartShape }
  | { readonly recorded: false; readonly why: 'limit' | 'unavailable' };

/** What a host gives the tool: it keeps the batch and the inbox item; the tool only asks. */
export interface QuestionSink {
  record(
    question: QuestionInput,
    options: { readonly sessionId: string; readonly projectId: string; readonly signal: AbortSignal },
  ): Promise<QuestionReceipt>;
}

/** The one rule a mutant can break: whether a question parks the turn. Only a blocking one does. */
export interface QuestionRules {
  parks(blocking: boolean): boolean;
}
export const QUESTION_RULES: QuestionRules = { parks: (blocking) => blocking };

const input = object({
  question: f.string('The question, one or two sentences.', { min: 1, max: 1000 }),
  assumption: f.string(
    'What you will assume and do meanwhile, in one line ("Assumed: the staging database"). Required: a question ' +
      'without an assumption is a blocking question.',
    { min: 1, max: 300 },
  ),
  options: f.strings('Two to six short answers the person can pick (they may also type their own).', 6).optional(),
  recommended: f
    .string('The one option you are assuming, spelled exactly as in `options`.', { min: 1, max: 200 })
    .optional(),
  blocking: f
    .boolean('True only when you cannot go on at all without the answer: the turn then stops, like ask_user.')
    .optional(),
});

export const ASK_LATER_DESCRIPTION =
  'Asks the person a question WITHOUT stopping: you say what you assume, then carry on with that assumption. Their ' +
  'questions are shown together, and an answer that differs from your assumption makes a follow-up task, so state ' +
  'the assumption honestly and keep the work easy to redo. Prefer this to ask_user whenever a reasonable default ' +
  'exists. Set blocking only when no default is safe: then the turn ends here and their answer is your next message. ' +
  'It does NOT wait, and it does not change anything by itself.';

export function createQuestionToolSet(sink: QuestionSink, rules: QuestionRules = QUESTION_RULES): ToolSet {
  return defineToolSet(QUESTIONS_FOLDER, () => [
    defineTool({
      name: ASK_LATER,
      description: ASK_LATER_DESCRIPTION,
      input: input.schema,
      inputJsonSchema: input.json,
      // It writes one batch row the person answers later and changes nothing else, so it never asks, in any mode.
      readOnly: true,
      effect: 'memory',
      tier: 1,
      target: (args) => args.question,
      async execute(context, args): Promise<AgentToolResult<unknown>> {
        const options = (args.options ?? []).map((label) => ({ label, recommended: label === args.recommended }));
        const blocking = args.blocking === true;
        let receipt: QuestionReceipt;
        try {
          receipt = await sink.record(
            { question: args.question, assumption: args.assumption, options, blocking },
            { sessionId: context.session.id, projectId: context.session.projectId, signal: context.signal },
          );
        } catch {
          return {
            ok: false,
            reason: 'failed',
            message: 'The question could not be recorded (recorded: false). Ask the person in your reply.',
          };
        }
        if (!receipt.recorded) {
          return {
            ok: false,
            reason: receipt.why === 'limit' ? 'refused' : 'failed',
            message:
              'recorded: false. The question was NOT kept; say it in your reply and carry on with your assumption.',
          };
        }
        context.emitPart(receipt.batch);
        const parked = rules.parks(blocking);
        return {
          ok: true,
          value: parked
            ? {
                parked: true,
                note: 'The turn is waiting for the person; their answer will be your next message.',
              }
            : {
                recorded: true,
                parked: false,
                note: `Recorded; the person sees it with the others. Carry on now, assuming: ${args.assumption}`,
              },
        };
      },
    }),
  ]);
}

export const toolset: ToolSet = defineToolSet(QUESTIONS_FOLDER, () => []);
