/**
 * Parent by request, the contract (./worker.ts): through a REAL crew (createRuntime over fake ports, the ladder
 * routing that would climb), a worker whose model the parent named runs its round on that model and is never assigned
 * or climbed by the ladder; the same task without a name climbs as before (the control). Then the pure decisions:
 * the escalation chart and the worker-spend estimate, and the tools offered only with a resolver.
 */
import { catalogueOf, DEFAULT_LADDER } from '@cuckcode/model-routing';
import { describe, expect, it } from 'vitest';
import type { ModelEvent, ModelRequest } from '../ports.ts';
import { done } from '../testing/index.ts';
import type { WorkerModel } from '../types.ts';
import { callTool, fixture, lastResult, say, spec } from './fixture.test-support.ts';
import { createLadderRouting, LADDER_REVIEW_REASON, LADDER_ROUTER_REASON } from './ladder.ts';
import { subagentToolSet, type WorkerTools } from './tools.ts';
import { decideEscalation, DEFAULT_ESCALATION_FRONTIER, workerSpendOf, type EscalationInput } from './worker.ts';

const QWEN: WorkerModel = {
  modelId: 'fireworks/qwen3p8-coder',
  displayName: 'Qwen 3.8 Coder',
  tier: 'fast',
  asked: 'qwen 3.8',
  effort: null,
};

const answer = (text: string): readonly ModelEvent[] => [{ type: 'text.delta', text }, done('end_turn', 'fast')];

/** The ladder's router and reviewer: it routes to haiku-low and rejects the first review (a climb), then passes. */
function ladderModel() {
  const requests: ModelRequest[] = [];
  let reviews = 0;
  return {
    requests,
    async *stream(request: ModelRequest) {
      requests.push(request);
      await Promise.resolve();
      if (request.tier?.reason === LADDER_ROUTER_REASON) {
        for (const event of answer(JSON.stringify({ entry: 'haiku-low', reason: 'small' }))) yield event;
        return;
      }
      if (request.tier?.reason === LADDER_REVIEW_REASON) {
        const verdict = reviews === 0 ? 'fail' : 'pass';
        reviews += 1;
        for (const event of answer(JSON.stringify({ verdict, reason: 'checked' }))) yield event;
        return;
      }
      throw new Error(`unexpected ladder call: ${request.tier?.reason ?? 'none'}`);
    },
  };
}

/** One coder subagent through a crew whose ladder would climb it; `worker` names its model or not. */
async function runOne(worker: WorkerModel | null) {
  const model = ladderModel();
  const routing = createLadderRouting({
    config: { ladder: DEFAULT_LADDER, mode: 'on', catalogue: catalogueOf() },
    model,
  });
  const calls: ModelRequest[] = [];
  const f = await fixture({
    limit: null,
    ladder: routing,
    behaviour: (_call, request) => {
      calls.push(request);
      return say('finished the task');
    },
  });
  const handle = await f.crew.start({
    parentSessionId: f.root.id,
    spec: spec({
      title: 'fix the date test',
      task: 'The date test fails at midnight.',
      ...(worker === null ? {} : { worker }),
    }),
  });
  const outcome = await handle.outcome;
  const member = f.crew.snapshot().members.find((value) => value.id === handle.subagentId);
  return { calls, ladder: model.requests, outcome, member, state: f.crew.snapshot() };
}

describe('parent by request: the parent decides, the ladder does not', () => {
  it('a named worker runs one round on its model; the ladder neither assigns nor climbs it', async () => {
    const named = await runOne(QWEN);
    expect(named.calls.map((request) => request.modelId)).toEqual([QWEN.modelId]);
    expect(named.calls[0]?.tier).toEqual({
      tier: 'fast',
      reason: 'Qwen 3.8 Coder (asked as "qwen 3.8"): named by the parent',
    });
    expect(named.ladder).toHaveLength(0);
    expect(named.outcome).toMatchObject({ status: 'done', worker: QWEN, round: 1 });
    expect(named.member).toMatchObject({ worker: QWEN, rounds: 1, escalation: null });
    expect(named.member?.modelReason).toContain('named by the parent');
    expect(named.state.workerSpend).toMatchObject({ workers: 1 });
  });

  it('the control: the same task without a named model is routed and climbed by the ladder, as before', async () => {
    const routed = await runOne(null);
    expect(routed.calls).toHaveLength(2);
    expect(routed.ladder.some((request) => request.tier?.reason === LADDER_ROUTER_REASON)).toBe(true);
    expect(routed.outcome).toMatchObject({ status: 'done', worker: null, round: 1 });
    expect(routed.member).toMatchObject({ worker: null, rounds: 1, escalation: null });
    expect(routed.state.workerSpend).toBeNull();
  });
});

/** The last tool result's message (a refusal's `message`), or '' when it has none. */
function lastResultText(request: ModelRequest): string {
  const result = lastResult(request) as { readonly message?: unknown } | null;
  return typeof result?.message === 'string' ? result.message : '';
}

/** A tool set's tools (none of these read the context). */
const toolsOf = (set: ReturnType<typeof subagentToolSet>) => set.create({} as Parameters<typeof set.create>[0]);

const resolver = (): WorkerTools => ({
  resolve: (asked) =>
    Promise.resolve(
      /qwen/i.test(asked)
        ? { ok: true, model: { ...QWEN, asked }, exact: false }
        : {
            ok: false,
            reason: 'unknown',
            near: [{ modelId: QWEN.modelId, displayName: QWEN.displayName, tier: 'fast' }],
          },
    ),
});

describe('start_subagent and message_subagent', () => {
  it('without a resolver the tools are as before: no model or escalate field, no message_subagent', () => {
    const plain = toolsOf(subagentToolSet(() => null));
    expect(plain.map((tool) => tool.name)).toEqual(['start_subagent', 'wait_for_subagent']);
    const start = plain[0]?.inputJsonSchema as { readonly properties: Readonly<Record<string, unknown>> };
    expect(Object.keys(start.properties)).not.toContain('model');
    expect(Object.keys(start.properties)).not.toContain('escalate');
    const offered = toolsOf(subagentToolSet(() => null, null, resolver()));
    expect(offered.map((tool) => tool.name)).toEqual(['start_subagent', 'wait_for_subagent', 'message_subagent']);
    const named = offered[0]?.inputJsonSchema as { readonly properties: Readonly<Record<string, unknown>> };
    expect(Object.keys(named.properties)).toEqual(expect.arrayContaining(['model', 'escalate']));
  });

  it('a named model resolves onto the worker; an unknown one is refused with the reachable near matches', async () => {
    const seen: string[] = [];
    const f = await fixture({
      limit: null,
      workers: resolver(),
      behaviour: (call, request, session) => {
        if (session.title !== 'root') return say(`worked on ${request.modelId ?? 'none'}`);
        if (call === 1) return callTool('start_subagent', { role: 'coder', title: 'w', task: 'go', model: 'gpt nine' });
        seen.push(lastResultText(request));
        if (call === 2) return callTool('start_subagent', { role: 'coder', title: 'w', task: 'go', model: 'qwen 3.8' });
        if (call === 3) {
          const started = lastResult(request) as { subagentId: string };
          return callTool('wait_for_subagent', { subagentId: started.subagentId }, 'wait');
        }
        return say('checked');
      },
    });
    await f.runRoot('have qwen do it');
    expect(seen[0]).toContain('no model is called "gpt nine"');
    expect(seen[0]).toContain('Qwen 3.8 Coder (fireworks/qwen3p8-coder, fast)');
    const [worker] = f.crew.snapshot().members;
    expect(worker?.worker).toEqual({ ...QWEN, asked: 'qwen 3.8', effort: 'medium' });
    // Its calls asked for the named model (the fake port echoes the request's model in its words).
    expect(worker?.summary).toBe(`worked on ${QWEN.modelId}`);
  });
});

const base: EscalationInput = {
  from: { subagentId: 'w1', modelId: QWEN.modelId, tier: 'fast', rounds: 3 },
  to: { modelId: 'anthropic/claude-sonnet-5-5', tier: 'standard' },
  reason: 'qwen missed the timezone edge case twice',
  personFrontier: false,
  frontier: { use: { sessionCalls: 0, periodCostUsd: 0, periodCalls: 0 }, budget: DEFAULT_ESCALATION_FRONTIER },
};

describe('decideEscalation: Cuck Code’s escalation chart', () => {
  it('records a reasoned escalation up the chart', () => {
    expect(decideEscalation(base)).toEqual({
      ok: true,
      record: {
        fromSubagentId: 'w1',
        fromModelId: QWEN.modelId,
        fromTier: 'fast',
        toModelId: 'anthropic/claude-sonnet-5-5',
        toTier: 'standard',
        reason: 'qwen missed the timezone edge case twice',
        frontierEntry: null,
      },
    });
    expect(decideEscalation({ ...base, to: { modelId: 'x', tier: 'fast' } }).ok).toBe(true);
  });

  it('refuses no reason, and a step down', () => {
    expect(decideEscalation({ ...base, reason: '  ' })).toMatchObject({ ok: false });
    expect(
      decideEscalation({ ...base, from: { ...base.from, tier: 'strong' }, to: { modelId: null, tier: 'standard' } }),
    ).toMatchObject({ ok: false, reason: expect.stringContaining('goes up') as unknown });
  });

  it('opens Frontier only to a person or after a strong worker failed two rounds, within the session cap', () => {
    const frontier = { ...base, to: { modelId: null, tier: 'frontier' as const } };
    expect(decideEscalation(frontier)).toMatchObject({ ok: false });
    const strongOnce = { ...frontier, from: { ...base.from, tier: 'strong' as const, rounds: 1 } };
    expect(decideEscalation(strongOnce)).toMatchObject({ ok: false });
    const strongTwice = { ...frontier, from: { ...base.from, tier: 'strong' as const, rounds: 2 } };
    expect(decideEscalation(strongTwice)).toMatchObject({ ok: true, record: { frontierEntry: 'strong-failed-twice' } });
    expect(decideEscalation({ ...frontier, personFrontier: true })).toMatchObject({
      ok: true,
      record: { frontierEntry: 'person' },
    });
    const capped = {
      ...strongTwice,
      frontier: { ...strongTwice.frontier, use: { sessionCalls: 3, periodCostUsd: 0, periodCalls: 0 } },
    };
    expect(decideEscalation(capped)).toMatchObject({
      ok: false,
      reason: expect.stringContaining('3 frontier') as unknown,
    });
  });
});

describe('workerSpendOf: workers against the parent alone', () => {
  const usage = { inputTokens: 1000, outputTokens: 200, cacheReadTokens: 0, cacheWriteTokens: 0 };
  it('is null with no parent-decided worker, and prices the workers’ tokens on the parent’s model', () => {
    expect(workerSpendOf([{ decided: false, ownCostUsd: 1, unpricedOwn: 0, usage }], 'opus', () => 9)).toBeNull();
    const spend = workerSpendOf(
      [
        { decided: true, ownCostUsd: 0.02, unpricedOwn: 1, usage },
        { decided: false, ownCostUsd: 5, unpricedOwn: 0, usage },
      ],
      'opus',
      (modelId, used) => (modelId === 'opus' ? used.inputTokens / 1000 + used.outputTokens / 100 : null),
    );
    expect(spend).toEqual({
      workers: 1,
      workerCostUsd: 0.02,
      unpricedCalls: 1,
      parentModelId: 'opus',
      parentAloneUsd: 3,
    });
    expect(
      workerSpendOf([{ decided: true, ownCostUsd: 0.02, unpricedOwn: 0, usage }], null, () => 1)?.parentAloneUsd,
    ).toBeNull();
  });
});
