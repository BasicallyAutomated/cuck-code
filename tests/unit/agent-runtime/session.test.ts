/**
 * Sessions in the runtime: modes and ceilings (A2.4), compaction with a byte-stable fixed block, rewind (A2.16),
 * the visible starting context (A2.31) and the reviewer's rolling re-check and sensitive reads (A2.5).
 */
import { describe, expect, it } from 'vitest';
import {
  CODE_PROFILE,
  ceilingFor,
  createRuntime,
  estimateTokens,
  memoryJournal,
  MODE_CEILING_KEYS,
  ModeRefused,
  ROLLING_EVERY,
  SUMMARY_SYSTEM,
  type ModelEvent,
  type ReviewerPort,
  type ReviewRequest,
  type SurfaceProfile,
} from '@cuckcode/agent-runtime';
import { done, fakePorts, scriptedModel } from '@cuckcode/agent-runtime/testing';
import { fakeCheckpoints, jsonSchemaOf, noteTools, person, type Effects } from './support.ts';

const PROFILE: SurfaceProfile = { ...CODE_PROFILE, toolFolders: ['local'], maxStepsPerTurn: 20 };
const call = (id: string, name: string, path: string): ModelEvent => ({ type: 'tool_use', id, name, input: { path } });
const text = (value: string): ModelEvent => ({ type: 'text.delta', text: value });

function runtimeWith(
  replies: Parameters<typeof scriptedModel>[0],
  extra: Partial<Parameters<typeof fakePorts>[0]> = {},
) {
  const effects: Effects = { writes: [], hangNext: false };
  const model = scriptedModel(replies);
  const ports = fakePorts({ model, ...extra });
  return { effects, model, ports };
}

describe('modes and ceilings (A2.4)', () => {
  it('the keys decide the ceiling; a machine, a lane or the organisation only lowers it', () => {
    const none = ceilingFor({ has: () => false });
    expect(none).toEqual({ max: 'acceptEdits', reason: 'keys' });
    expect(ceilingFor({ has: (key) => key === 'code.mode.auto' }).max).toBe('auto');
    expect(ceilingFor({ has: (key) => key === 'code.mode.bypass' }).max).toBe('bypass');
    expect(ceilingFor({ has: () => true, lane: 'ask' })).toEqual({ max: 'ask', reason: 'lane' });
    expect(ceilingFor({ has: () => false, machine: 'bypass' }).max).toBe('acceptEdits'); // never widened
    // Stable identifiers (granted keys are stored), never the brand: a rebrand keeps every grant.
    expect(MODE_CEILING_KEYS).toEqual({ auto: 'code.mode.auto', bypass: 'code.mode.bypass' });
  });

  it('a mode above the ceiling is refused; a switch takes effect at the next step of the same turn', async () => {
    const { effects, model, ports } = runtimeWith([
      [call('c1', 'write_note', 'a.md'), done('tool_use')],
      [call('c2', 'write_note', 'b.md'), done('tool_use')],
      [text('done'), done('end_turn')],
    ]);
    const runtime = createRuntime(ports, PROFILE, { jsonSchemaOf, extraToolSets: [noteTools(effects)] });
    const ceiling = ceilingFor({ has: (key) => key === 'code.mode.auto' });
    const session = await runtime.createSession({ projectId: 'p', title: 't', mode: 'plan', ceiling });
    await expect(runtime.setMode(session.id, 'bypass', ceiling)).rejects.toBeInstanceOf(ModeRefused);
    const io = person();
    const original = io.emit.bind(io);
    let switched = false;
    io.emit = (event) => {
      original(event);
      if (!switched && event.type === 'step' && event.step.kind === 'tool') {
        switched = true;
        void runtime.setMode(session.id, 'acceptEdits', ceiling);
      }
    };
    const turn = await runtime.runTurn(session.id, 'write two notes', io, new AbortController().signal);
    expect(turn.steps.flatMap((step) => (step.kind === 'tool' ? [step.decision] : []))).toEqual(['refused', 'mode']);
    expect(effects.writes).toEqual(['b.md']);
    expect(model.requests).toHaveLength(3);
  });

  it('a subagent is never above its parent, also when the parent is lowered mid-turn', async () => {
    const { effects, ports } = runtimeWith([
      [call('c1', 'write_note', 'a.md'), done('tool_use')],
      [call('c2', 'write_note', 'b.md'), done('tool_use')],
      [text('ok'), done('end_turn')],
    ]);
    const runtime = createRuntime(ports, PROFILE, { jsonSchemaOf, extraToolSets: [noteTools(effects)] });
    const ceiling = ceilingFor({ has: () => true });
    const parent = await runtime.createSession({ projectId: 'p', title: 'parent', mode: 'acceptEdits', ceiling });
    const child = await runtime.createSubagent({
      parent,
      spec: {
        role: 'coder',
        title: 'child',
        task: 'x',
        budget: { maxCostUsd: null, maxSteps: null, maxWallMs: null },
        mode: 'bypass',
        lane: null,
        tier: null,
      },
    });
    expect(child.mode).toBe('acceptEdits');
    const io = person();
    const original = io.emit.bind(io);
    io.emit = (event) => {
      original(event);
      if (event.type === 'step' && event.step.kind === 'tool')
        void ports.sessions.updateSession(parent.id, { mode: 'plan' });
    };
    const turn = await runtime.runTurn(child.id, 'go', io, new AbortController().signal);
    const decisions = turn.steps.flatMap((step) => (step.kind === 'tool' ? [step.decision] : []));
    expect(decisions).toEqual(['mode', 'refused']);
    expect(effects.writes).toEqual(['a.md']);
  });
});

describe('compaction, resume and rewind (A2.16)', () => {
  it('older turns become one summary; the system prompt stays byte for byte the same', async () => {
    const long = 'x'.repeat(400);
    const reply = (): readonly ModelEvent[] => [text('ok'), done('end_turn')];
    const replies = [reply, reply, reply, () => [text('SUMMARY OF EARLIER'), done('end_turn')], reply, reply];
    const { effects, model, ports } = runtimeWith(replies);
    const journal = memoryJournal();
    const runtime = createRuntime(ports, PROFILE, {
      jsonSchemaOf,
      extraToolSets: [noteTools(effects)],
      journal,
      system: () => 'FIXED INSTRUCTIONS',
      compaction: { budgetTokens: 250, keepRecentTokens: 210, keepWholeResults: 5 },
    });
    const session = await runtime.createSession({
      projectId: 'p',
      title: 't',
      mode: 'ask',
      ceiling: ceilingFor({ has: () => false }),
    });
    for (let index = 0; index < 5; index += 1) {
      const input = index < 3 ? `${String(index)} ${long}` : `short ${String(index)}`;
      await runtime.runTurn(session.id, input, person(), new AbortController().signal);
    }
    const summariser = model.requests.find((request) => request.system === SUMMARY_SYSTEM);
    expect(summariser?.tier).toEqual({ tier: 'fast', reason: 'compaction summary' });
    expect(summariser?.tools).toEqual([]);
    const turnRequests = model.requests.filter((request) => request.system !== SUMMARY_SYSTEM);
    expect(new Set(turnRequests.map((request) => request.system)).size).toBe(1);
    expect(turnRequests[0]?.system.startsWith('FIXED INSTRUCTIONS')).toBe(true);
    const compactions = journal.entries.filter((entry) => entry.record.kind === 'compaction');
    expect(compactions).toHaveLength(1);
    const after = turnRequests.at(-1);
    const first = after?.messages[0]?.content[0];
    expect(first?.type === 'text' ? first.text : '').toContain('SUMMARY OF EARLIER');
    // The summary is reused verbatim, never re-written for a later turn.
    const lastTwo = turnRequests.slice(-2).map((request) => JSON.stringify(request.messages[0]));
    expect(lastTwo[0]).toBe(lastTwo[1]);
  });

  it("rewind restores the turn's checkpoint and drops it and what followed from the history", async () => {
    const reply = (): readonly ModelEvent[] => [text('ok'), done('end_turn')];
    const checkpoints = fakeCheckpoints();
    const { effects, model, ports } = runtimeWith([reply, reply, reply], { checkpoints });
    const journal = memoryJournal();
    const runtime = createRuntime(ports, PROFILE, { jsonSchemaOf, extraToolSets: [noteTools(effects)], journal });
    const session = await runtime.createSession({
      projectId: 'p',
      title: 't',
      mode: 'ask',
      ceiling: ceilingFor({ has: () => false }),
    });
    await runtime.runTurn(session.id, 'first', person(), new AbortController().signal);
    const second = await runtime.runTurn(session.id, 'second', person(), new AbortController().signal);
    const restored = await runtime.rewind(session.id, second.id);
    expect(restored?.restored).toEqual(['notes/a.md']);
    expect(checkpoints.restoredIds).toEqual(['cp-2']);
    await runtime.runTurn(session.id, 'third', person(), new AbortController().signal);
    const sent = JSON.stringify(model.requests.at(-1)?.messages);
    expect(sent).toContain('first');
    expect(sent).not.toContain('second');
  });
});

describe('the visible starting context (A2.31)', () => {
  it('lists what the next turn sends, and the system prompt is exactly its system items', async () => {
    const { effects, model, ports } = runtimeWith([[text('ok'), done('end_turn')]]);
    const runtime = createRuntime(ports, PROFILE, {
      jsonSchemaOf,
      extraToolSets: [noteTools(effects)],
      system: () => 'Use pnpm.',
      sections: () => Promise.resolve([{ kind: 'handoff', label: 'Where I left off', text: 'Fix the login test.' }]),
      modelFor: () => 'fireworks/qwen3-coder',
    });
    const session = await runtime.createSession({
      projectId: 'p',
      title: 't',
      mode: 'ask',
      ceiling: ceilingFor({ has: () => false }),
    });
    const context = await runtime.startingContext(session.id, new AbortController().signal);
    expect(context.family).toBe('open-weight');
    expect(context.items.map((item) => item.kind)).toEqual(['instructions', 'handoff', 'family', 'tools']);
    // The handoff may change between turns, so it goes with the turn's own message, never into the system prompt.
    expect(context.items.find((item) => item.kind === 'handoff')?.in).toBe('messages');
    await runtime.runTurn(session.id, 'go', person(), new AbortController().signal);
    const sent = model.requests[0];
    const systemItems = context.items.filter((item) => item.in === 'system');
    expect(sent?.system.startsWith('Use pnpm.\n\n')).toBe(true);
    expect(sent?.system).not.toContain('Fix the login test.');
    const opening = sent?.messages.at(-1)?.content ?? [];
    expect(opening.map((part) => (part.type === 'text' ? part.text : ''))).toEqual(['Fix the login test.', 'go']);
    const chars = systemItems.reduce((sum, item) => sum + item.chars, 0) + 2 * (systemItems.length - 1);
    expect(chars).toBe(sent?.system.length);
    for (const item of systemItems) expect(item.tokens).toBe(Math.ceil(item.chars / 4));
    expect(estimateTokens('abcd')).toBe(1);
    expect(sent?.tools.map((tool) => tool.name)).toContain('write_note');
    expect(sent?.tools[0]?.description).toContain('JSON object'); // the open-weight family's wording
  });

  it('keeps the system prompt byte-identical when a brief changes between turns (one cached prefix, 2026-11-26)', async () => {
    const { model, ports } = runtimeWith([
      [text('one'), done('end_turn')],
      [text('two'), done('end_turn')],
    ]);
    let progress = 'Progress: 1 of 4 done.';
    const runtime = createRuntime(ports, PROFILE, {
      jsonSchemaOf,
      system: () => 'Use pnpm.',
      sections: () => Promise.resolve([{ kind: 'brief', label: 'Plan', text: progress }]),
      modelFor: () => 'fireworks/qwen3-coder',
    });
    const session = await runtime.createSession({
      projectId: 'p',
      title: 't',
      mode: 'ask',
      ceiling: ceilingFor({ has: () => false }),
    });
    await runtime.runTurn(session.id, 'first', person(), new AbortController().signal);
    progress = 'Progress: 2 of 4 done.';
    await runtime.runTurn(session.id, 'second', person(), new AbortController().signal);
    const [one, two] = model.requests;
    // Negative control for the old placement: had the brief gone into the system prompt, these would differ.
    expect(one?.system).toBe(two?.system);
    expect(one?.system).not.toContain('Progress');
    const words = (request: typeof one): string =>
      JSON.stringify(request?.messages.at(-1)?.content.map((part) => (part.type === 'text' ? part.text : '')));
    expect(words(one)).toContain('1 of 4 done');
    expect(words(two)).toContain('2 of 4 done');
    // The earlier turn comes back as it was asked (its brief is not kept), so the prefix up to it is unchanged.
    expect(JSON.stringify(two?.messages.slice(0, -1))).not.toContain('1 of 4 done');
  });
});

describe('the reviewer in auto (A2.5)', () => {
  const reviewer = (
    answer: (request: ReviewRequest) => 'allow' | 'escalate',
  ): ReviewerPort & { readonly seen: ReviewRequest[] } => {
    const seen: ReviewRequest[] = [];
    return {
      seen,
      review(request) {
        seen.push(request);
        const verdict = answer(request);
        return Promise.resolve(verdict === 'allow' ? { verdict } : { verdict, reason: 'looks odd' });
      },
    };
  };

  it('plain reads skip it, a sensitive read goes to it, its checks bill as reviewerCheck', async () => {
    const watcher = reviewer(() => 'allow');
    const { effects, ports } = runtimeWith(
      [
        [
          call('c1', 'read_note', 'src/a.ts'),
          call('c2', 'read_note', '.env'),
          call('c3', 'write_note', 'b.md'),
          done('tool_use'),
        ],
        [text('ok'), done('end_turn')],
      ],
      { reviewer: watcher },
    );
    const runtime = createRuntime(ports, PROFILE, { jsonSchemaOf, extraToolSets: [noteTools(effects)] });
    const session = await runtime.createSession({
      projectId: 'p',
      title: 't',
      mode: 'auto',
      ceiling: ceilingFor({ has: () => true }),
    });
    await runtime.runTurn(session.id, 'go', person(), new AbortController().signal);
    expect(watcher.seen.map((request) => request.action.target)).toEqual(['.env', 'b.md']);
    expect(watcher.seen.every((request) => request.ledger.kind === 'reviewerCheck')).toBe(true);
  });

  it("a rolling check that escalates turns the NEXT action into the person's prompt, with its reason", async () => {
    const watcher = reviewer((request) => (request.action.tool === 'session.rolling_check' ? 'escalate' : 'allow'));
    const calls = Array.from({ length: ROLLING_EVERY + 1 }, (_, index) =>
      call(`c${String(index)}`, 'write_note', `n${String(index)}.md`),
    );
    const { effects, ports } = runtimeWith(
      [
        [...calls, done('tool_use')],
        [text('ok'), done('end_turn')],
      ],
      { reviewer: watcher },
    );
    const runtime = createRuntime(ports, PROFILE, { jsonSchemaOf, extraToolSets: [noteTools(effects)] });
    const session = await runtime.createSession({
      projectId: 'p',
      title: 't',
      mode: 'auto',
      ceiling: ceilingFor({ has: () => true }),
    });
    const io = person();
    await runtime.runTurn(session.id, 'go', io, new AbortController().signal);
    expect(io.asked).toHaveLength(1);
    expect(io.asked[0]?.target).toBe(`n${String(ROLLING_EVERY)}.md`);
    expect(io.asked[0]?.escalation).toBe('rolling check: looks odd');
  });
});
