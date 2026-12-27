/**
 * `ask_later` (A2b.12, DESIGN § Harness ideas 8) through a REAL turn of the runtime over a scripted model: a
 * non-blocking question does not stop the turn, the assumption is recorded on the part, the questions are presented
 * together in one batch, and an answer that overturns an assumption is the only one that makes a follow-up. Each
 * check runs against the real rules and against a mutant that must fail it: a question that blocks.
 */
import {
  answerQuestion,
  appendQuestion,
  createQuestionToolSet,
  followUpTitle,
  QUESTION_RULES,
  startBatch,
  withFollowUp,
  type QuestionBatchPartShape,
  type QuestionRules,
  type QuestionSink,
  type RuntimeEvent,
} from '@cuckcode/agent-runtime';
import { done } from '@cuckcode/agent-runtime/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { rig, type Rig } from './tools/harness.ts';

const live: Rig[] = [];
afterEach(async () => {
  await Promise.all(live.splice(0).map((r) => r.cleanup()));
});

/** A sink that keeps the batch the way the server does: one open batch, questions appended in order. */
function memorySink(): { readonly sink: QuestionSink; readonly batches: QuestionBatchPartShape[] } {
  const batches: QuestionBatchPartShape[] = [];
  return {
    batches,
    sink: {
      record(question) {
        const open = batches.at(-1);
        if (open === undefined) {
          const first = startBatch('b1', question, null);
          batches.push(first);
          return Promise.resolve({ recorded: true, batch: first });
        }
        const next = appendQuestion(open, question);
        if (next === null) return Promise.resolve({ recorded: false, why: 'limit' });
        batches[batches.length - 1] = next;
        return Promise.resolve({ recorded: true, batch: next });
      },
    },
  };
}

const ASK = (id: string, question: string, extra: Record<string, unknown> = {}) => ({
  type: 'tool_use' as const,
  id,
  name: 'ask_later',
  input: {
    question,
    assumption: `Assumed: ${question} (default)`,
    options: ['Staging', 'Production'],
    recommended: 'Staging',
    ...extra,
  },
});

async function turn(rules: QuestionRules, blocking: boolean) {
  const { sink, batches } = memorySink();
  const r = await rig({
    runtime: { extraToolSets: [createQuestionToolSet(sink, rules)] },
    replies: [
      [ASK('a', 'Which database?', blocking ? { blocking: true } : {}), done('tool_use')],
      [ASK('b', 'Keep the old endpoint?'), done('tool_use')],
      [{ type: 'text.delta', text: 'Finished with my assumptions.' }, done('end_turn')],
    ],
  });
  live.push(r);
  const s = await r.session();
  await r.runtime.runTurn(s.id, 'migrate the data', r.io, new AbortController().signal);
  const parts = r.events.filter((event): event is Extract<RuntimeEvent, { type: 'part' }> => event.type === 'part');
  const ended = r.events.find((event) => event.type === 'turn.ended');
  return { r, batches, parts, ended };
}

describe('ask_later: a non-blocking question does not stop the turn', () => {
  it('the turn carries on to its end, and the assumption is recorded on the part', async () => {
    const { r, batches, parts, ended } = await turn(QUESTION_RULES, false);
    // Three model calls: the question, the next question and the closing text: the turn was never parked.
    expect(r.model.requests).toHaveLength(3);
    expect(ended).toMatchObject({ type: 'turn.ended', turn: { status: 'done' } });
    // The questions are presented together: ONE batch part, which grew from one question to two.
    expect(parts.map((p) => (p.part as QuestionBatchPartShape).questions.length)).toEqual([1, 2]);
    expect(batches).toHaveLength(1);
    const first = batches[0]?.questions[0];
    expect(first).toMatchObject({
      status: 'open',
      blocking: false,
      assumption: 'Assumed: Which database? (default)',
      options: [
        { label: 'Staging', recommended: true },
        { label: 'Production', recommended: false },
      ],
    });
  });

  it('a blocking question parks the turn like ask_user, and nothing after it runs', async () => {
    const { r, ended } = await turn(QUESTION_RULES, true);
    expect(r.model.requests).toHaveLength(1);
    expect(ended).toMatchObject({ turn: { status: 'done' } });
  });

  it('MUTANT a question that blocks: the non-blocking turn stops after one model call, and the check catches it', async () => {
    const blocks: QuestionRules = { parks: () => true };
    const { r } = await turn(blocks, false);
    // The real rules make three calls; the mutant makes one, so "the turn carried on" fails for it.
    expect(r.model.requests.length).not.toBe(3);
    expect(r.model.requests).toHaveLength(1);
  });
});

describe('an answer that overturns the assumption', () => {
  const batchOf = () => {
    const base = startBatch(
      'b9',
      {
        question: 'Which database?',
        assumption: 'Assumed: staging',
        options: [
          { label: 'Staging', recommended: true },
          { label: 'Production', recommended: false },
        ],
        blocking: false,
      },
      null,
    );
    return appendQuestion(base, {
      question: 'Keep the old endpoint?',
      assumption: 'Assumed: yes',
      options: [],
      blocking: false,
    }) as QuestionBatchPartShape;
  };

  it('is the only answer that asks for a follow-up; the assumed option and a repeat do not', () => {
    const batch = batchOf();
    const q1 = batch.questions[0]?.id ?? '';
    const q2 = batch.questions[1]?.id ?? '';
    const matches = answerQuestion(batch, q1, { optionIds: [`${q1}-o1`], text: null });
    expect(matches?.overturned).toBe(false);
    const other = answerQuestion(batch, q1, { optionIds: [`${q1}-o2`], text: null });
    expect(other?.overturned).toBe(true);
    const text = answerQuestion(batch, q2, { optionIds: [], text: 'Remove it now' });
    expect(text?.overturned).toBe(true);
    // A question answered once is closed: a second answer finds nothing to answer.
    expect(answerQuestion(other?.batch ?? batch, q1, { optionIds: [`${q1}-o1`], text: null })).toBeNull();
    // An option the question never offered is dropped, never counted as an overturn.
    expect(answerQuestion(batch, q1, { optionIds: ['x'], text: null })?.overturned).toBe(false);
    // The follow-up's title says what was assumed and what the person said, and is linked on the question.
    if (other === null) throw new Error('the other answer was refused');
    const title = followUpTitle(other.question);
    expect(title).toContain('Which database?');
    expect(title).toContain('Assumed: staging');
    expect(title).toContain('Production');
    const linked = withFollowUp(other.batch, q1, { taskId: 't1', title });
    expect(linked.questions[0]?.overturned).toEqual({ taskId: 't1', title });
  });
});
