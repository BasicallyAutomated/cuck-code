/**
 * Parent by request, end to end through a REAL crew (createRuntime over fake ports, a ladder that would route and
 * climb): a parent names a worker model in its own words, checks the worker's first round, sends it one correction
 * with `message_subagent` (the same session, its context kept, round 2), then escalates the task to a stronger model
 * of its choosing with a written reason, recorded on the new worker's card. Around it, each rule a mutant would break:
 * a worker's failure goes back to the parent and the ladder never climbs it; an unknown model is refused with the
 * reachable near matches; an escalation without a reason, or past the Frontier cap, is refused; a follow-up comes only
 * from the worker's starter, never while it runs.
 */
import { catalogueOf, DEFAULT_LADDER, type Tier } from '@cuckcode/model-routing';
import { describe, expect, it } from 'vitest';
import type { ModelEvent, ModelRequest } from '../ports.ts';
import { done } from '../testing/index.ts';
import { defineTool, defineToolSet, type StandardSchemaV1 } from '../tools/types.ts';
import { callTool, fixture, lastResult, say } from './fixture.test-support.ts';
import { createLadderRouting, LADDER_REVIEW_REASON, LADDER_ROUTER_REASON } from './ladder.ts';
import type { WorkerTools } from './tools.ts';
import { matchWorkerModel, type WorkerCatalogueModel } from './worker-match.ts';

const CATALOGUE: readonly WorkerCatalogueModel[] = [
  { modelId: 'fireworks/qwen3p8-coder', displayName: 'Qwen 3.8 Coder (Fireworks)', tier: 'fast', reachable: true },
  { modelId: 'anthropic/claude-sonnet-5-5', displayName: 'Claude Sonnet 5.5', tier: 'standard', reachable: true },
  { modelId: 'anthropic/claude-opus-5-5', displayName: 'Claude Opus 5.5', tier: 'strong', reachable: true },
  { modelId: 'fireworks/kimi-k3p1-pro', displayName: 'Kimi K3.1 Pro (Fireworks)', tier: 'frontier', reachable: true },
  { modelId: 'openai/gpt-5-mini', displayName: 'GPT-5 mini', tier: 'fast', reachable: false },
];

/** The host's resolver as the server builds it: the matcher over the catalogue with each model's reachability. */
const workers: WorkerTools = { resolve: (asked) => Promise.resolve(matchWorkerModel(asked, CATALOGUE)) };

/** The ladder's own model: it would route every task and fail its first review (a climb), so any use of it shows. */
function ladderModel() {
  const requests: ModelRequest[] = [];
  return {
    requests,
    async *stream(request: ModelRequest) {
      requests.push(request);
      await Promise.resolve();
      const reply =
        request.tier?.reason === LADDER_ROUTER_REASON
          ? { entry: 'haiku-low', reason: 'small' }
          : request.tier?.reason === LADDER_REVIEW_REASON
            ? { verdict: 'fail', reason: 'checked' }
            : null;
      if (reply === null) throw new Error('unexpected ladder call');
      yield { type: 'text.delta', text: JSON.stringify(reply) } satisfies ModelEvent;
      yield done('end_turn', 'fast');
    },
  };
}

const ladderOf = (model: ReturnType<typeof ladderModel>) =>
  createLadderRouting({ config: { ladder: DEFAULT_LADDER, mode: 'on', catalogue: catalogueOf() }, model });

/** A tool result's message (a refusal's), or '' when it has none. */
const resultText = (request: ModelRequest): string => {
  const result = lastResult(request) as { readonly message?: unknown } | null;
  return typeof result?.message === 'string' ? result.message : '';
};

const textOf = (request: ModelRequest): string =>
  request.messages
    .flatMap((message) => message.content)
    .map((content) => ('text' in content ? content.text : content.type === 'tool_result' ? content.content : ''))
    .join('\n');

/** A model step that ran in `tier` (the meter counts Frontier calls from what the billed port reports). */
const sayIn = (text: string, tier: Tier | null): readonly ModelEvent[] => [
  { type: 'text.delta', text },
  { ...done('end_turn', 'test-model'), tier } as ModelEvent,
];

describe('parent by request: name, check, correct, escalate', () => {
  it('a named worker is corrected once in its own context, then its task is escalated with a reason', async () => {
    const ladder = ladderModel();
    const workerCalls = new Map<string, ModelRequest[]>();
    const root: { request: ModelRequest; result: unknown }[] = [];
    let qwen = '';
    const f = await fixture({
      limit: null,
      workers,
      ladder: ladderOf(ladder),
      behaviour: (call, request, session) => {
        if (session.title !== 'root') {
          workerCalls.set(session.title, [...(workerCalls.get(session.title) ?? []), request]);
          if (session.title === 'fix midnight')
            return say(call === 1 ? 'fixed it' : 'fixed the midnight edge, the date test passes');
          return say('rewrote the parser; the date test passes');
        }
        root.push({ request, result: lastResult(request) });
        if (call === 1)
          return callTool('start_subagent', {
            role: 'coder',
            title: 'fix midnight',
            task: 'Goal: the date test passes at midnight. Check: pnpm test date.',
            model: 'qwen 3.8',
          });
        if (call === 2) {
          qwen = (lastResult(request) as { subagentId: string }).subagentId;
          return callTool('wait_for_subagent', { subagentId: qwen }, 'w1');
        }
        if (call === 3)
          return callTool('message_subagent', {
            subagentId: qwen,
            message: 'The midnight case still fails: parseDay drops the offset. Fix it; pnpm test date must pass.',
          });
        if (call === 4) return callTool('wait_for_subagent', { subagentId: qwen }, 'w2');
        if (call === 5)
          return callTool('start_subagent', {
            role: 'coder',
            title: 'take over',
            task: 'The date parser: make the date test pass at midnight and across DST.',
            model: 'sonnet',
            escalate: { fromSubagentId: qwen, reason: 'qwen fixed midnight but broke DST after two rounds' },
          });
        if (call === 6)
          return callTool(
            'wait_for_subagent',
            { subagentId: (lastResult(request) as { subagentId: string }).subagentId },
            'w3',
          );
        return say('complete: pnpm test date is green (ran it myself)');
      },
    });
    const turn = await f.runRoot('have qwen 3.8 do it and check its work');
    expect(turn.status).toBe('done');

    // The start said the resolved model back: the nearest real one to "qwen 3.8", not a silent pick.
    expect(root[1]?.result).toMatchObject({
      model: { id: 'fireworks/qwen3p8-coder', asked: 'qwen 3.8', tier: 'fast' },
    });
    expect(root[2]?.result).toMatchObject({ status: 'done', round: 1, summary: 'fixed it' });
    expect(root[3]?.result).toEqual({ subagentId: qwen, round: 2 });
    expect(root[4]?.result).toMatchObject({ round: 2, summary: 'fixed the midnight edge, the date test passes' });
    expect(root[5]?.result).toMatchObject({
      model: { id: 'anthropic/claude-sonnet-5-5', asked: 'sonnet', exact: false },
      escalatedFrom: { subagentId: qwen, reason: 'qwen fixed midnight but broke DST after two rounds' },
    });

    // Both of qwen's rounds ran on qwen, in ONE session: the correction saw the first round and its own words.
    const rounds = workerCalls.get('fix midnight') ?? [];
    expect(rounds.map((request) => request.modelId)).toEqual(['fireworks/qwen3p8-coder', 'fireworks/qwen3p8-coder']);
    expect(textOf(rounds[1] as ModelRequest)).toContain('Goal: the date test passes at midnight.');
    expect(textOf(rounds[1] as ModelRequest)).toContain('fixed it');
    expect(textOf(rounds[1] as ModelRequest)).toContain('parseDay drops the offset');
    expect((workerCalls.get('take over') ?? []).map((request) => request.modelId)).toEqual([
      'anthropic/claude-sonnet-5-5',
    ]);

    // The ladder never assigned, reviewed or climbed either worker.
    expect(ladder.requests).toHaveLength(0);
    const state = f.crew.snapshot();
    const [first, second] = state.members;
    expect(first).toMatchObject({ id: qwen, rounds: 2, status: 'done', escalation: null });
    expect(second).toMatchObject({
      rounds: 1,
      worker: { modelId: 'anthropic/claude-sonnet-5-5', tier: 'standard', asked: 'sonnet' },
      escalation: {
        fromSubagentId: qwen,
        fromModelId: 'fireworks/qwen3p8-coder',
        fromTier: 'fast',
        toModelId: 'anthropic/claude-sonnet-5-5',
        toTier: 'standard',
        reason: 'qwen fixed midnight but broke DST after two rounds',
        frontierEntry: null,
      },
    });
    expect(second?.modelReason).toContain('named by the parent');
    expect(state.workerSpend).toMatchObject({ workers: 2 });
    expect(state.workerSpend?.workerCostUsd).toBeCloseTo(0.03);
  });

  it('a named worker that fails goes back to the parent: the ladder neither assigns nor climbs it', async () => {
    const ladder = ladderModel();
    let workerCalls = 0;
    let outcome: unknown = null;
    const f = await fixture({
      limit: null,
      workers,
      ladder: ladderOf(ladder),
      behaviour: (call, request, session) => {
        if (session.title !== 'root') {
          workerCalls += 1;
          throw new Error('the worker’s vendor failed');
        }
        if (call === 1) return callTool('start_subagent', { role: 'coder', title: 'w', task: 'go', model: 'qwen 3.8' });
        if (call === 2)
          return callTool('wait_for_subagent', {
            subagentId: (lastResult(request) as { subagentId: string }).subagentId,
          });
        outcome = lastResult(request);
        return say('it failed; I will fix it myself');
      },
    });
    await f.runRoot('have qwen do it');
    expect(outcome).toMatchObject({ status: 'failed', round: 1, worker: { modelId: 'fireworks/qwen3p8-coder' } });
    expect(workerCalls).toBe(1);
    expect(ladder.requests).toHaveLength(0);
  });

  it('an unknown or unreachable model is refused with the reachable near matches; nothing starts', async () => {
    const seen: string[] = [];
    const f = await fixture({
      limit: null,
      workers,
      behaviour: (call, request, session) => {
        if (session.title !== 'root') return say('should not run');
        if (call > 1) seen.push(resultText(request));
        if (call === 1) return callTool('start_subagent', { role: 'coder', title: 'w', task: 'go', model: 'gpt 9' });
        if (call === 2)
          return callTool('start_subagent', { role: 'coder', title: 'w', task: 'go', model: 'gpt-5 mini' });
        return say('picked again');
      },
    });
    await f.runRoot('have gpt 9 do it');
    expect(seen[0]).toContain('no model is called "gpt 9"');
    expect(seen[0]).toContain('reachable near matches:');
    expect(seen[0]).toContain('Qwen 3.8 Coder (Fireworks) (fireworks/qwen3p8-coder, fast)');
    expect(seen[0]).not.toContain('openai/gpt-5-mini');
    expect(seen[1]).toContain('none of your accounts or pools reaches "gpt-5 mini"');
    expect(f.crew.snapshot().members).toHaveLength(0);
  });
});

describe('the escalation chart, through the tool', () => {
  /** A strong worker with `rounds` rounds, then an escalation to Frontier; the root's own calls ran in `rootTier`. */
  async function frontierAfter(rounds: number, rootTier: Tier | null, reason = 'opus failed both rounds') {
    const seen: unknown[] = [];
    let opus = '';
    const script: ((request: ModelRequest) => readonly ModelEvent[])[] = [
      () =>
        callTool('start_subagent', {
          role: 'coder',
          title: 'opus',
          task: 'go',
          model: 'opus',
          reason: 'a parser rewrite across the date module',
        }),
      (request) => {
        opus = (lastResult(request) as { subagentId: string }).subagentId;
        return callTool('wait_for_subagent', { subagentId: opus }, 'w1');
      },
      ...(rounds >= 2
        ? [
            () => callTool('message_subagent', { subagentId: opus, message: 'still wrong: fix the parser' }),
            () => callTool('wait_for_subagent', { subagentId: opus }, 'w2'),
          ]
        : []),
      () =>
        callTool('start_subagent', {
          role: 'coder',
          title: 'kimi',
          task: 'go',
          model: 'kimi k3.1 pro',
          escalate: { fromSubagentId: opus, reason },
        }),
    ];
    const f = await fixture({
      limit: null,
      workers,
      behaviour: (call, request, session) => {
        if (session.title !== 'root') return say('tried');
        const step = script[call - 1];
        if (step === undefined) {
          seen.push(lastResult(request));
          return sayIn('done', rootTier);
        }
        // The root's calls report the tier they ran in: a Frontier parent's count against the session cap.
        return step(request).map((event) => (event.type === 'done' ? { ...event, tier: rootTier } : event));
      },
    });
    await f.runRoot('go');
    return { result: seen[0], members: f.crew.snapshot().members };
  }

  it('opens Frontier after a strong worker failed two rounds, and records the way in', async () => {
    const { result, members } = await frontierAfter(2, null);
    expect(result).toMatchObject({ escalatedFrom: { reason: 'opus failed both rounds' } });
    expect(members[1]?.escalation).toMatchObject({ toTier: 'frontier', frontierEntry: 'strong-failed-twice' });
  });

  it('refuses Frontier after one round, past the session cap, and without a reason', async () => {
    const once = await frontierAfter(1, null);
    expect(once.result).toMatchObject({
      message: expect.stringContaining('escalation refused: frontier opens') as unknown,
    });
    expect(once.members).toHaveLength(1);
    // Five Frontier calls of the parent's own before the escalation: the session cap (3) holds.
    const capped = await frontierAfter(2, 'frontier');
    expect(capped.result).toMatchObject({ message: expect.stringContaining('3 frontier') as unknown });
    expect(capped.members).toHaveLength(1);
    const unreasoned = await frontierAfter(2, null, '   ');
    expect(unreasoned.result).toMatchObject({ message: expect.stringContaining('a written reason') as unknown });
    expect(unreasoned.members).toHaveLength(1);
  });
});

/** A tool that blocks until the test releases it: a worker calling it is running for as long as the test says. */
function blockingTool() {
  let release: () => void = () => undefined;
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  const anyInput: StandardSchemaV1<Record<string, unknown>> = {
    '~standard': { version: 1, vendor: 'test', validate: () => ({ value: {} }) },
  };
  const set = defineToolSet('tests', () => [
    defineTool<StandardSchemaV1<Record<string, unknown>>, string>({
      name: 'block_for_test',
      description: 'blocks',
      input: anyInput,
      inputJsonSchema: {},
      readOnly: true,
      effect: 'execute',
      tier: 1,
      target: () => '',
      execute: async () => {
        await released;
        return { ok: true, value: 'released' };
      },
    }),
  ]);
  return {
    set,
    release: () => {
      release();
    },
  };
}

describe('message_subagent: only the starter, never while it runs', () => {
  it('refuses a running worker and someone else’s; a finished one gets its next round', async () => {
    const seen: string[] = [];
    const block = blockingTool();
    let worker = '';
    const f = await fixture({
      limit: null,
      workers,
      toolSets: [block.set],
      behaviour: (call, request, session) => {
        if (session.title !== 'root') return call === 1 ? callTool('block_for_test', {}) : say(`round ${String(call)}`);
        if (call > 2) seen.push(resultText(request));
        if (call === 1) return callTool('start_subagent', { role: 'coder', title: 'slow', task: 'go', model: 'qwen' });
        if (call === 2) {
          worker = (lastResult(request) as { subagentId: string }).subagentId;
          return callTool('message_subagent', { subagentId: worker, message: 'and also this' });
        }
        return say('it is still running');
      },
    });
    await f.runRoot('go');
    expect(seen[0]).toContain('still running: wait for it first');
    expect(f.crew.snapshot().members[0]?.rounds).toBe(1);
    block.release();
    expect(await f.crew.wait(f.root.id, worker, new AbortController().signal)).toMatchObject({ round: 1 });
    await expect(f.crew.message({ callerSessionId: 'someone-else', subagentId: worker, message: 'x' })).rejects.toThrow(
      'only the session that started it',
    );
    const next = await f.crew.message({ callerSessionId: f.root.id, subagentId: worker, message: 'one more' });
    expect(await f.crew.wait(f.root.id, next.subagentId, new AbortController().signal)).toMatchObject({
      round: 2,
      summary: 'round 3',
    });
  });
});

describe('Frontier is never stepped around: named outright, and at every call', () => {
  const kimi = { role: 'coder', title: 'kimi', task: 'go', model: 'kimi k3.1 pro' } as const;

  it('naming a Frontier model outright is refused unless the person named it; then its calls are capped', async () => {
    // The parent named Frontier on its own: refused, nothing starts, no Frontier call is made.
    const seen: string[] = [];
    const refused = await fixture({
      limit: null,
      workers,
      behaviour: (call, request, session) => {
        if (session.title !== 'root') return sayIn('should not run', 'frontier');
        if (call === 1) return callTool('start_subagent', kimi);
        seen.push(resultText(request));
        return say('picked again');
      },
    });
    await refused.runRoot('make it pass');
    expect(seen[0]).toContain('frontier is not started outright');
    expect(refused.crew.snapshot().members).toHaveLength(0);

    // The person named it themselves: admitted by the `person` way in, and held to the session cap (3) per call.
    let worker = '';
    const results: unknown[] = [];
    const admitted = await fixture({
      limit: null,
      workers: { ...workers, personFrontier: ({ asked }) => asked === 'kimi k3.1 pro' },
      behaviour: (call, request, session) => {
        // Six Frontier calls if nothing stops it: the cap (3) must stop it at its fourth.
        if (session.title !== 'root')
          return (call <= 5 ? callTool('block_never', {}, `k${String(call)}`) : say('done')).map(frontierDone);
        if (call === 1) return callTool('start_subagent', kimi);
        if (call === 2) {
          worker = (lastResult(request) as { subagentId: string }).subagentId;
          return callTool('wait_for_subagent', { subagentId: worker }, 'w1');
        }
        if (call === 3) {
          results.push(lastResult(request));
          return callTool('message_subagent', { subagentId: worker, message: 'once more' });
        }
        results.push(lastResult(request));
        return say('stopped there');
      },
    });
    await admitted.runRoot('have kimi k3.1 pro do it');
    expect(results[0]).toMatchObject({ status: 'stopped', worker: { modelId: 'fireworks/kimi-k3p1-pro' } });
    const [member] = admitted.crew.snapshot().members;
    expect(member).toMatchObject({ stopCause: 'budget.frontier' });
    expect(admitted.crew.snapshot().frontierCalls).toBe(3);
    // Stopped at the cap: no further round is sent.
    expect(results[1]).toMatchObject({ message: expect.stringContaining('budget.frontier') as unknown });
  });

  it('a worker a parent named is offered none of the tools that direct workers, and refused if it calls them', async () => {
    const rootOffered: string[][] = [];
    const workerOffered: string[][] = [];
    let refusal = '';
    const f = await fixture({
      limit: null,
      workers,
      behaviour: (call, request, session) => {
        if (session.title !== 'root') {
          workerOffered.push(request.tools.map((tool) => tool.name));
          if (call === 1) return callTool('start_subagent', { ...kimi, title: 'my own' });
          refusal = rawResult(request);
          return say('did it myself');
        }
        rootOffered.push(request.tools.map((tool) => tool.name));
        if (call === 1) return callTool('start_subagent', { role: 'coder', title: 'qwen', task: 'go', model: 'qwen' });
        if (call === 2)
          return callTool('wait_for_subagent', {
            subagentId: (lastResult(request) as { subagentId: string }).subagentId,
          });
        return say('checked');
      },
    });
    await f.runRoot('have qwen do it');
    const [rootTools] = rootOffered;
    const [workerTools] = workerOffered;
    expect(workerTools?.length ?? 0).toBeGreaterThan(0);
    expect(rootTools).toEqual(expect.arrayContaining(['start_subagent', 'wait_for_subagent', 'message_subagent']));
    for (const name of ['start_subagent', 'wait_for_subagent', 'message_subagent'])
      expect(workerTools).not.toContain(name);
    // The worker's call to a tool it was not offered starts nothing.
    expect(refusal).not.toBe('');
    expect(f.crew.snapshot().members).toHaveLength(1);
  });
});

/** The last tool result's raw text (an unknown tool's answer need not be JSON). */
function rawResult(request: ModelRequest): string {
  const results = request.messages.flatMap((message) =>
    message.content.flatMap((content) => (content.type === 'tool_result' ? [content.content] : [])),
  );
  return results.at(-1) ?? '';
}

/** A model step's `done` reported as a Frontier call (what the billed port says for a Frontier model). */
function frontierDone(event: ModelEvent): ModelEvent {
  return event.type === 'done' ? { ...event, tier: 'frontier' } : event;
}
