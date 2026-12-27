/**
 * The turn loop's loop breaker (packages/agent-runtime/src/loop/loop-breaker.ts), from the case that asked for it
 * (2026-12-01, "SlingShot Example": a Plan-mode qwen3.8-27b rewrote its to-do list twenty times across two turns,
 * reasoning up to 60,000 characters before each call, and never submitted the plan):
 *
 *  - a repeated call (the same or nearly the same input) gets a note in the next request naming the next action; if
 *    it goes on, a Plan-mode turn is held to submit_plan for one step where the port can force a tool, and ends with a
 *    note to the person where it cannot (or when even that step does not submit the plan);
 *  - long reasoning that changes nothing lowers the effort one level for a step or two; the person's effort is back
 *    as soon as a call changes something, and each change is a note on the turn. The saved choice is never touched.
 *
 * Controls: reading on through a file (a different offset each call) is no loop; without the breaker's settings the
 * same turn runs as before.
 */
import { describe, expect, it } from 'vitest';
import {
  CODE_PROFILE,
  createRuntime,
  DEFAULT_LOOP_BREAKER,
  loopBreaker,
  PLAN_LOOP_ACTION,
  stepDown,
  WORK_LOOP_ACTION,
  type ModelEvent,
  type ModelRequest,
  type RoundCall,
} from '@cuckcode/agent-runtime';
import { defineTool, defineToolSet } from '@cuckcode/agent-runtime/tools';
import { done, fakePorts, scriptedModel } from '@cuckcode/agent-runtime/testing';
import { jsonSchemaOf, noteTools, strings, type Effects } from './support.ts';

const todo = (items: string): RoundCall => ({
  name: 'todo_write',
  input: { todos: `1. read the game [done] 2. ${items} 3. write the curve multiplier 4. test it in the browser` },
  error: null,
  progress: false,
  readOnly: true,
});
const read = (offset: number): RoundCall => ({
  name: 'read_file',
  input: { path: 'examples/slingshot.html', offset },
  error: null,
  progress: false,
  readOnly: true,
});
const round = (mode: 'plan' | 'acceptEdits', calls: readonly RoundCall[], canForce = true, thinkingChars = 0) => ({
  mode,
  chosen: 'high' as const,
  thinkingChars,
  calls,
  canForce: () => canForce,
});

describe('the loop breaker, by itself', () => {
  it('Plan mode: a note naming submit_plan, then one step held to it, then the end', () => {
    const breaker = loopBreaker(DEFAULT_LOOP_BREAKER);
    expect(breaker.afterRound(round('plan', [todo('plan the camera [in progress]')])).modelNote).toBeNull();
    expect(breaker.afterRound(round('plan', [todo('plan the camera [in_progress]')])).modelNote).toBeNull();
    const noted = breaker.afterRound(round('plan', [todo('plan the camera [in progress] ')]));
    expect(noted.modelNote).toContain('todo_write was called 3 times in a row');
    expect(noted.modelNote).toContain(PLAN_LOOP_ACTION);
    expect(noted.end).toBeNull();
    expect(breaker.forcedTool()).toBeNull();
    const held = breaker.afterRound(round('plan', [todo('plan the camera [in progress]')]));
    expect(breaker.forcedTool()).toBe('submit_plan');
    expect(held.personNotes.join(' ')).toContain('held to submit_plan');
    const ended = breaker.afterRound(round('plan', [todo('plan the camera [in progress]')]));
    expect(ended.end).toContain('still did not submit a plan');
    expect(breaker.forcedTool()).toBeNull();
  });

  it('a port that cannot force a tool: the second time ends the turn with a note; outside Plan mode it names the step', () => {
    const plan = loopBreaker(DEFAULT_LOOP_BREAKER);
    for (let n = 0; n < 3; n += 1) plan.afterRound(round('plan', [todo('x')], false));
    expect(plan.afterRound(round('plan', [todo('x')], false)).end).toContain('submit_plan');
    const work = loopBreaker(DEFAULT_LOOP_BREAKER);
    const calls = [todo('x'), todo('x'), todo('x')];
    expect(work.afterRound(round('acceptEdits', calls)).modelNote).toContain(WORK_LOOP_ACTION);
    expect(work.afterRound(round('acceptEdits', [todo('x')])).end).toContain('Stopped a loop');
  });

  it('control: reading on through a file is no loop; a different call clears it', () => {
    const breaker = loopBreaker(DEFAULT_LOOP_BREAKER);
    for (let n = 0; n < 8; n += 1) expect(breaker.afterRound(round('plan', [read(n * 200)])).modelNote).toBeNull();
    // The same read three times is.
    for (let n = 0; n < 2; n += 1) breaker.afterRound(round('plan', [read(0)]));
    expect(breaker.afterRound(round('plan', [read(0)])).modelNote).toContain('read_file was called 3 times');
  });

  it('long reasoning that changes nothing lowers the effort one level until a call changes something', () => {
    const breaker = loopBreaker(DEFAULT_LOOP_BREAKER);
    expect(stepDown('high')).toBe('medium');
    expect(stepDown(null)).toBe('medium');
    expect(stepDown('low')).toBeNull();
    breaker.afterRound(round('acceptEdits', [read(0)], true, 30_000));
    expect(breaker.effort('high')).toBe('high');
    const lowered = breaker.afterRound(round('acceptEdits', [read(200)], true, 30_000));
    expect(lowered.personNotes).toEqual([
      'Effort lowered from High to Medium for up to 2 steps to break a loop (long reasoning, nothing changed).',
    ]);
    expect(breaker.effort('high')).toBe('medium');
    const back = breaker.afterRound(
      round('acceptEdits', [{ ...read(0), name: 'edit_file', readOnly: false, progress: true }], true, 500),
    );
    expect(back.personNotes).toEqual(['Effort lowered for 1 step to break a loop; back to High now.']);
    expect(breaker.effort('high')).toBe('high');
  });
});

/** A folder with a bookkeeping tool (a to-do list), named so in the breaker's settings (`JOT_BREAKER`). */
function jotTools() {
  return defineToolSet('jot', () => [
    defineTool({
      name: 'jot',
      description: 'Writes your to-do list.',
      input: strings('todos'),
      inputJsonSchema: { type: 'object' },
      readOnly: true,
      effect: 'memory',
      tier: 1,
      target: () => 'todos',
      execute: () => Promise.resolve({ ok: true, value: { saved: true } }),
    }),
  ]);
}

const JOT_BREAKER = { ...DEFAULT_LOOP_BREAKER, bookkeepingTools: ['jot'] };
const jot = (id: string, todos: string): ModelEvent[] => [
  { type: 'tool_use', id, name: 'jot', input: { todos } },
  done('tool_use'),
];
const LIST = '1. read the game [done] 2. plan the curve multiplier [in progress] 3. plan the camera 4. test it';
const lastUserText = (request: ModelRequest | undefined): string =>
  (request?.messages.at(-1)?.content ?? []).flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('\n');

async function planTurn(toolChoice: boolean) {
  // What each request carried when it was sent (the loop keeps adding to one messages list).
  const sent: { readonly text: string; readonly tools: readonly string[]; readonly choice: unknown }[] = [];
  const seen =
    (events: ModelEvent[]) =>
    (request: ModelRequest): ModelEvent[] => {
      sent.push({
        text: lastUserText(request),
        tools: request.tools.map((tool) => tool.name),
        choice: request.toolChoice,
      });
      return events;
    };
  const model = scriptedModel([
    seen(jot('c1', LIST)),
    seen(jot('c2', `${LIST} `)),
    seen(jot('c3', LIST.replace('in progress', 'in_progress'))),
    seen(jot('c4', LIST.replace('plan the camera', 'plan the camera move'))),
    seen(jot('c5', LIST)),
    seen([done('end_turn')]),
  ]);
  const port = toolChoice ? Object.assign(model, { toolChoice: true }) : model;
  const runtime = createRuntime(
    fakePorts({ model: port }),
    { ...CODE_PROFILE, toolFolders: ['planning', 'jot'], maxStepsPerTurn: 12 },
    { jsonSchemaOf, extraToolSets: [jotTools()], loopBreaker: JOT_BREAKER },
  );
  const session = await runtime.createSession({
    projectId: 'p1',
    title: 'SlingShot Example',
    mode: 'plan',
    ceiling: { max: 'bypass', reason: 'keys' },
  });
  const turn = await runtime.runTurn(
    session.id,
    'Make the curve add to the multiplier.',
    { emit: () => undefined, askPerson: () => Promise.resolve('allow_once') },
    new AbortController().signal,
  );
  return { turn, requests: model.requests, sent };
}

describe('the loop breaker in a Plan-mode turn', () => {
  it('notes the loop to the model, holds one step to submit_plan, then ends the turn with a note', async () => {
    const { turn, requests, sent } = await planTurn(true);
    expect(sent[2]?.text).not.toContain('[Cuck Code loop check]');
    expect(sent[3]?.text).toContain('[Cuck Code loop check] jot was called 3 times in a row');
    expect(sent[3]?.text).toContain(PLAN_LOOP_ACTION);
    // The held step: submit_plan offered alone, the tool choice named.
    expect(sent[4]?.tools).toEqual(['submit_plan']);
    expect(sent[4]?.choice).toEqual({ tool: 'submit_plan' });
    expect(sent[3]?.choice).toBeUndefined();
    expect(sent[3]?.tools).toContain('jot');
    expect(turn.status).toBe('interrupted');
    expect(turn.error).toContain('still did not submit a plan');
    expect(turn.notes?.map((note) => note.text).join(' ')).toContain('held to submit_plan');
    expect(requests).toHaveLength(5);
  });

  it('a port that cannot force a tool: the turn ends at the second sight of the loop', async () => {
    const { turn, requests } = await planTurn(false);
    expect(requests).toHaveLength(4);
    expect(turn.status).toBe('interrupted');
    expect(turn.error).toContain('Stopped a loop: jot was called 4 times in a row');
  });
});

describe('the effort override in a turn', () => {
  it('two long reasonings that change nothing lower the next call one level; a change gives it back', async () => {
    const effects: Effects = { writes: [], hangNext: false };
    const think = (id: string, name: string, path: string): ModelEvent[] => [
      { type: 'thinking.delta', text: 'x'.repeat(25_000) },
      { type: 'tool_use', id, name, input: { path } },
      done('tool_use'),
    ];
    const model = scriptedModel([
      think('c1', 'read_note', 'a.md'),
      think('c2', 'read_note', 'b.md'),
      think('c3', 'write_note', 'a.md'),
      [done('end_turn')],
    ]);
    const runtime = createRuntime(
      fakePorts({ model }),
      { ...CODE_PROFILE, toolFolders: ['local'], maxStepsPerTurn: 8 },
      {
        jsonSchemaOf,
        extraToolSets: [noteTools(effects)],
        loopBreaker: DEFAULT_LOOP_BREAKER,
        modelChoice: () => ({ modelId: null, effort: 'high' }),
      },
    );
    const session = await runtime.createSession({
      projectId: 'p1',
      title: 'effort',
      mode: 'bypass',
      ceiling: { max: 'bypass', reason: 'keys' },
    });
    const turn = await runtime.runTurn(
      session.id,
      'Fix a.md.',
      { emit: () => undefined, askPerson: () => Promise.resolve('allow_once') },
      new AbortController().signal,
    );
    const efforts = model.requests.map((request) => (request as ModelRequest & { effort?: string }).effort);
    expect(efforts).toEqual(['high', 'high', 'medium', 'high']);
    expect(turn.status).toBe('done');
    expect(turn.notes?.map((note) => note.text)).toEqual([
      'Effort lowered from High to Medium for up to 2 steps to break a loop (long reasoning, nothing changed).',
      'Effort lowered for 1 step to break a loop; back to High now.',
    ]);
    expect(effects.writes).toEqual(['a.md']);
  });

  it('control: without the breaker the same turn keeps the person’s effort', async () => {
    const model = scriptedModel([
      [{ type: 'thinking.delta', text: 'x'.repeat(25_000) }, ...jot('c1', LIST)],
      [{ type: 'thinking.delta', text: 'x'.repeat(25_000) }, ...jot('c2', LIST)],
      [{ type: 'thinking.delta', text: 'x'.repeat(25_000) }, ...jot('c3', LIST)],
      [{ type: 'thinking.delta', text: 'x'.repeat(25_000) }, ...jot('c4', LIST)],
      [done('end_turn')],
    ]);
    const runtime = createRuntime(
      fakePorts({ model }),
      { ...CODE_PROFILE, toolFolders: ['jot'], maxStepsPerTurn: 8 },
      { jsonSchemaOf, extraToolSets: [jotTools()], modelChoice: () => ({ modelId: null, effort: 'high' }) },
    );
    const session = await runtime.createSession({
      projectId: 'p1',
      title: 'off',
      mode: 'bypass',
      ceiling: { max: 'bypass', reason: 'keys' },
    });
    const turn = await runtime.runTurn(
      session.id,
      'go',
      { emit: () => undefined, askPerson: () => Promise.resolve('allow_once') },
      new AbortController().signal,
    );
    expect(turn.status).toBe('done');
    expect(turn.notes).toBeUndefined();
    expect(model.requests.map((request) => (request as ModelRequest & { effort?: string }).effort)).toEqual(
      Array.from({ length: 5 }, () => 'high'),
    );
  });
});
