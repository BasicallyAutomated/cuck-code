/**
 * `ask_human` (A4e.2): the agent asks the person a question and gets the answer back; the model never answers for
 * them. Two legs (DESIGN § Claude Code and this app talking to each other › 1b):
 *
 *  1. inside the MCP client, through elicitation, when the client offers it (Claude Code shows the question there);
 *  2. otherwise in the person's attention inbox (and on their phone): the question is filed as a one-question batch
 *     (server/features/attention/ask-human.ts) and the call waits for the answer. A dismissed ask answers null. A
 *     call that outwaits its time answers `waiting` with the ask's id: calling again with `askId` waits on, and never
 *     asks twice.
 */
import { setTimeout as sleep } from 'node:timers/promises';
import * as z from 'zod';
import { askState, fileAsk, type AskState } from '../../attention/ask-human.ts';
import { forbidden, validation } from '../../../core/errors.ts';
import type { McpTool, ToolContext } from '../registry.ts';

/** How long one call waits on the inbox before it answers `waiting` (under the usual client and proxy timeouts). */
export const ASK_WAIT_MS = 50_000;
export const ASK_POLL_MS = 1_000;

const askArg = z
  .object({
    question: z.string().trim().min(1).max(2_000).optional().describe('The question; leave it out with askId.'),
    choices: z
      .array(z.string().trim().min(1).max(200))
      .min(2)
      .max(10)
      .optional()
      .describe('Offer these answers to pick from; absent: a free answer.'),
    projectId: z.string().min(1).max(200).optional().describe('The project the question is about, when there is one.'),
    askId: z
      .uuid()
      .optional()
      .describe('Keep waiting on an earlier ask that answered `waiting` (it is not asked again).'),
  })
  .refine((value) => value.question !== undefined || value.askId !== undefined, {
    message: 'Give the question, or the askId of an earlier ask.',
  });

type AskArgs = z.output<typeof askArg>;

export const askHumanTool: McpTool<typeof askArg> = {
  name: 'ask_human',
  title: 'Ask the person',
  description:
    'Asks the person a question and waits for their answer. Use it when only they can decide; it changes nothing. ' +
    'Without elicitation the question goes to their inbox; if the answer is `waiting`, call again with its askId.',
  input: askArg,
  kind: 'ask',
  async run(ctx, args) {
    if (args.askId === undefined && ctx.elicit !== null && args.question !== undefined) {
      const answer =
        args.choices === undefined
          ? { type: 'string', title: 'Your answer', maxLength: 4_000 }
          : { type: 'string', title: 'Your answer', enum: args.choices };
      const result = await ctx.elicit({
        message: args.question,
        requestedSchema: { type: 'object', properties: { answer }, required: ['answer'] },
      });
      if (result.action !== 'accept') return { asked: true, answer: null, declined: true };
      const given = result.content?.['answer'];
      return { asked: true, answer: typeof given === 'string' ? given : null, declined: false };
    }
    // MUTANT: a resume files the question again instead of waiting on the first item.
    if (ctx.seams.mutant === 'ask-files-twice' && args.askId !== undefined && args.question !== undefined) {
      await fileInInbox(ctx, args);
    }
    const askId = args.askId ?? (await fileInInbox(ctx, args));
    return waitForAnswer(ctx, askId);
  },
};

async function fileInInbox(ctx: ToolContext, args: AskArgs): Promise<string> {
  const { connection } = ctx;
  const projectId = args.projectId ?? connection.projectIds[0] ?? connection.id;
  if (args.projectId !== undefined && connection.projectIds.length > 0 && !connection.projectIds.includes(projectId)) {
    throw forbidden('This connection does not reach that project.');
  }
  if (args.question === undefined) throw validation('Give the question.');
  const question = args.question;
  const filed = await ctx.as(null, (db, principal) =>
    fileAsk(
      db,
      ctx.services,
      { userId: principal.userId, orgId: principal.org?.id ?? null },
      {
        connectionId: connection.id,
        connectionLabel: connection.label,
        projectId,
        question,
        choices: args.choices ?? [],
      },
    ),
  );
  return filed.askId;
}

async function stateOf(ctx: ToolContext, askId: string): Promise<AskState> {
  const state = await ctx.as(null, (db) => askState(db, ctx.services, askId, ctx.connection.id));
  // MUTANT: a dismissed ask is not noticed, so the call waits out its time instead of answering null.
  if (ctx.seams.mutant === 'ask-ignores-dismissal' && state.state === 'dismissed') return { state: 'waiting' };
  // MUTANT: an answer given in the inbox never reaches the waiting call.
  if (ctx.seams.mutant === 'ask-answer-unrouted' && state.state === 'answered') return { state: 'waiting' };
  return state;
}

async function waitForAnswer(ctx: ToolContext, askId: string): Promise<unknown> {
  const waitMs = ctx.seams.askWaitMs ?? ASK_WAIT_MS;
  const pollMs = ctx.seams.askPollMs ?? ASK_POLL_MS;
  const deadline = Date.now() + waitMs;
  for (;;) {
    const state = await stateOf(ctx, askId);
    switch (state.state) {
      case 'answered':
        return { asked: true, answer: state.answer, declined: false, via: 'inbox', askId };
      case 'dismissed':
        return { asked: true, answer: null, declined: true, via: 'inbox', askId };
      case 'unknown':
        throw validation('No such ask on this connection.');
      case 'waiting':
        break;
    }
    if (Date.now() >= deadline) {
      return {
        asked: true,
        answer: null,
        waiting: true,
        via: 'inbox',
        askId,
        message: 'The person has not answered yet. Call ask_human again with this askId to keep waiting.',
      };
    }
    await sleep(pollMs);
  }
}
