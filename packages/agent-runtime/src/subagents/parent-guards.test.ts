/**
 * Parent by request: the guards around the parent's choices, through a REAL crew (./fixture.test-support.ts).
 *  - Only the session directing the crew names a worker's model, escalates or sends follow-ups: a worker cannot
 *    start a stronger worker of its own (it would escalate itself with no reason, no chart and no record).
 *  - A fresh worker on a named model passes the escalation chart too: above the tier the task routes to needs the
 *    parent's written reason (recorded on its card); Frontier only when the person's own message asked for it, and
 *    within the session's cap.
 *  - A follow-up is refused after a person's Stop (also on a worker that had already finished), after its steps are
 *    spent, and an escalation is refused while the worker it takes over from still runs.
 */
import type { Tier } from '@cuckcode/model-routing';
import { describe, expect, it } from 'vitest';
import type { ModelEvent, ModelRequest } from '../ports.ts';
import { defineTool, defineToolSet, type StandardSchemaV1 } from '../tools/types.ts';
import { callTool, fixture, lastResult, say } from './fixture.test-support.ts';
import type { WorkerTools } from './tools.ts';
import { matchWorkerModel, personAskedFor, type WorkerCatalogueModel } from './worker-match.ts';
import { PERSON_PICKED_REASON } from './worker.ts';

const CATALOGUE: readonly WorkerCatalogueModel[] = [
  { modelId: 'fireworks/qwen3p8-coder', displayName: 'Qwen 3.8 Coder (Fireworks)', tier: 'fast', reachable: true },
  { modelId: 'anthropic/claude-sonnet-5-5', displayName: 'Claude Sonnet 5.5', tier: 'standard', reachable: true },
  { modelId: 'anthropic/claude-opus-5-5', displayName: 'Claude Opus 5.5', tier: 'strong', reachable: true },
  { modelId: 'fireworks/kimi-k3p1-pro', displayName: 'Kimi K3.1 Pro (Fireworks)', tier: 'frontier', reachable: true },
];

/** The server's resolver, with Frontier's `person` way in read from what the person wrote (`personText`). */
const workersFor = (personText: string | null): WorkerTools => ({
  resolve: (asked) => Promise.resolve(matchWorkerModel(asked, CATALOGUE)),
  personFrontier: ({ asked }) => personAskedFor(personText, asked),
});

const resultText = (request: ModelRequest): string => {
  const result = lastResult(request) as { readonly message?: unknown } | null;
  return typeof result?.message === 'string' ? result.message : '';
};
const idOf = (request: ModelRequest): string => (lastResult(request) as { subagentId: string }).subagentId;

describe('only the crew’s root directs workers', () => {
  /** A subagent titled `title` tries all three ways to direct a worker; the root starts it with `start`. */
  async function directsFromBelow(title: string, start: Readonly<Record<string, unknown>>) {
    const workerSaw: string[] = [];
    const models: string[] = [];
    const f = await fixture({
      limit: null,
      workers: workersFor('have kimi k3.1 pro and qwen do it'),
      behaviour: (call, request, session) => {
        if (request.modelId !== null) models.push(request.modelId);
        if (session.title === title) {
          if (call > 1) workerSaw.push(resultText(request));
          if (call === 1)
            return callTool('start_subagent', {
              role: 'coder',
              title: 'grandchild',
              task: 'do it better',
              model: 'kimi k3.1 pro',
              reason: 'I am stuck',
            });
          if (call === 2)
            return callTool('start_subagent', {
              role: 'coder',
              title: 'grandchild',
              task: 'do it better',
              model: 'sonnet',
              escalate: { fromSubagentId: session.id, reason: 'I am stuck' },
            });
          if (call === 3) return callTool('message_subagent', { subagentId: session.id, message: 'go on' });
          return say('could not finish: I need a stronger model');
        }
        if (session.title !== 'root') return say('should not run');
        if (call === 1) return callTool('start_subagent', { role: 'coder', title, task: 'go', ...start });
        if (call === 2) return callTool('wait_for_subagent', { subagentId: idOf(request) });
        return say('it needs help');
      },
    });
    await f.runRoot('have kimi k3.1 pro and qwen do it');
    return { workerSaw, models, members: f.crew.snapshot().members };
  }

  it('a named worker is offered none of the tools that direct workers, and nothing reaches kimi', async () => {
    const { workerSaw, models, members } = await directsFromBelow('qwen', { model: 'qwen' });
    expect(workerSaw).toHaveLength(3);
    for (const message of workerSaw) expect(message).toMatch(/^no tool named (start|message)_subagent is offered here/);
    expect(members).toHaveLength(1);
    expect(models).not.toContain('fireworks/kimi-k3p1-pro');
  });

  it('any other subagent may start helpers, but never names a model, escalates or messages', async () => {
    const { workerSaw, models, members } = await directsFromBelow('helper', {});
    expect(workerSaw).toHaveLength(3);
    for (const message of workerSaw) expect(message).toContain('only the session directing this crew');
    expect(members).toHaveLength(1);
    expect(models).not.toContain('fireworks/kimi-k3p1-pro');
  });
});

describe('a named model passes the chart', () => {
  /** The root starts one worker with `input`, then reports what start_subagent answered. */
  async function startNamed(input: Record<string, unknown>, personText: string, rootTier: Tier | null = null) {
    // With a Frontier parent, its first three calls run in Frontier (each a no-op tool call) before the start.
    const before = rootTier === null ? 0 : 3;
    let answered: unknown = null;
    const f = await fixture({
      limit: null,
      workers: workersFor(personText),
      toolSets: [noopTool()],
      behaviour: (call, request, session) => {
        if (session.title !== 'root') return say('worked');
        const tiered = (events: readonly ModelEvent[]): readonly ModelEvent[] =>
          events.map((event) => (event.type === 'done' ? { ...event, tier: rootTier } : event));
        if (call <= before) return tiered(callTool('noop_for_test', {}, `n${String(call)}`));
        if (call === before + 1)
          return tiered(callTool('start_subagent', { role: 'coder', title: 'w', task: 'go', ...input }));
        if (call === before + 2) answered = lastResult(request);
        return say('ok');
      },
    });
    await f.runRoot(personText);
    return { answered, members: f.crew.snapshot().members };
  }

  it('a model above the task’s tier needs a reason, recorded on its card', async () => {
    // The parent's own pick above the task's tier: refused without its written reason.
    const bare = await startNamed({ model: 'opus' }, 'fix the parser');
    expect(bare.answered).toMatchObject({ message: expect.stringContaining('needs a reason') as unknown });
    expect(bare.members).toHaveLength(0);
    const reasoned = await startNamed({ model: 'opus', reason: 'a schema migration' }, 'fix the parser');
    expect(reasoned.answered).toMatchObject({ model: { id: 'anthropic/claude-opus-5-5', tier: 'strong' } });
    expect(reasoned.members[0]?.modelReason).toContain('a schema migration');
    // At or below the task's tier (a coder routes to standard), the parent picks freely.
    const cheaper = await startNamed({ model: 'qwen' }, 'have qwen do it');
    expect(cheaper.answered).toMatchObject({ model: { id: 'fireworks/qwen3p8-coder' } });
    // The person named it themselves: their pick is the reason, and the card says so.
    const picked = await startNamed({ model: 'opus' }, 'have opus do it');
    expect(picked.answered).toMatchObject({ model: { id: 'anthropic/claude-opus-5-5', tier: 'strong' } });
    expect(picked.members[0]?.modelReason).toContain(PERSON_PICKED_REASON);
  });

  it('Frontier opens to the person’s own request only, and within the session cap', async () => {
    const kimi = { model: 'kimi k3.1 pro', reason: 'the hardest part' };
    const unasked = await startNamed(kimi, 'make the parser work');
    expect(unasked.answered).toMatchObject({
      message: expect.stringContaining('frontier is not started outright') as unknown,
    });
    expect(unasked.members).toHaveLength(0);
    const asked = await startNamed(kimi, 'have kimi k3.1 pro do the parser');
    expect(asked.answered).toMatchObject({ model: { id: 'fireworks/kimi-k3p1-pro', tier: 'frontier' } });
    // Three Frontier calls of the parent's own first: the cap (3) holds even when the person asked.
    const capped = await startNamed(kimi, 'have kimi k3.1 pro do the parser', 'frontier');
    expect(capped.answered).toMatchObject({ message: expect.stringContaining('3 frontier') as unknown });
    expect(capped.members).toHaveLength(0);
  });
});

/** A tool that answers at once (the root's Frontier calls before a start). */
function noopTool() {
  const anyInput: StandardSchemaV1<Record<string, unknown>> = {
    '~standard': { version: 1, vendor: 'test', validate: () => ({ value: {} }) },
  };
  return defineToolSet('tests', () => [
    defineTool<StandardSchemaV1<Record<string, unknown>>, string>({
      name: 'noop_for_test',
      description: 'answers',
      input: anyInput,
      inputJsonSchema: {},
      readOnly: true,
      effect: 'execute',
      tier: 1,
      target: () => '',
      execute: () => Promise.resolve({ ok: true, value: 'ok' }),
    }),
  ]);
}

/** A tool that blocks until the test releases it. */
function blockingTool() {
  let release: () => void = () => undefined;
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  const anyInput: StandardSchemaV1<Record<string, unknown>> = {
    '~standard': { version: 1, vendor: 'test', validate: () => ({ value: {} }) },
  };
  const set = defineToolSet('blocking', () => [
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

describe('a stopped or spent worker takes no more rounds', () => {
  const signal = () => new AbortController().signal;

  it('a person’s Stop, while it runs or after it finished, ends its rounds', async () => {
    const block = blockingTool();
    let running = '';
    let finished = '';
    const f = await fixture({
      limit: null,
      workers: workersFor(null),
      toolSets: [block.set],
      behaviour: (call, request, session) => {
        if (session.title === 'slow') return call === 1 ? callTool('block_for_test', {}) : say('slow done');
        if (session.title === 'quick') return say('quick done');
        if (call === 1) return callTool('start_subagent', { role: 'coder', title: 'slow', task: 'go', model: 'qwen' });
        if (call === 2) {
          running = idOf(request);
          return callTool('start_subagent', { role: 'coder', title: 'quick', task: 'go', model: 'qwen' });
        }
        if (call === 3) {
          finished = idOf(request);
          return callTool('wait_for_subagent', { subagentId: finished });
        }
        return say('started both');
      },
    });
    await f.runRoot('have qwen do both');
    f.crew.stop(running);
    block.release();
    expect(await f.crew.wait(f.root.id, running, signal())).toMatchObject({ status: 'stopped' });
    await expect(f.crew.message({ callerSessionId: f.root.id, subagentId: running, message: 'x' })).rejects.toThrow(
      'was stopped (stopped)',
    );
    f.crew.stop(finished);
    await expect(f.crew.message({ callerSessionId: f.root.id, subagentId: finished, message: 'x' })).rejects.toThrow(
      'was stopped (stopped)',
    );
  });

  it('a spent step budget ends its rounds', async () => {
    let worker = '';
    const f = await fixture({
      limit: null,
      workers: workersFor(null),
      behaviour: (call, request, session) => {
        if (session.title === 'w') return callTool('noop_for_test', {}, `n${String(call)}`);
        if (call === 1)
          return callTool('start_subagent', { role: 'coder', title: 'w', task: 'go', model: 'qwen', maxSteps: 2 });
        if (call === 2) {
          worker = idOf(request);
          return callTool('wait_for_subagent', { subagentId: worker });
        }
        return say('it ran out');
      },
      toolSets: [noopTool()],
    });
    await f.runRoot('have qwen do it');
    expect(await f.crew.wait(f.root.id, worker, signal())).toMatchObject({ stopCause: 'budget.steps' });
    await expect(f.crew.message({ callerSessionId: f.root.id, subagentId: worker, message: 'x' })).rejects.toThrow(
      'was stopped (budget.steps)',
    );
  });

  it('an escalation from a worker still running is refused', async () => {
    const block = blockingTool();
    let refused = '';
    const f = await fixture({
      limit: null,
      workers: workersFor(null),
      toolSets: [block.set],
      behaviour: (call, request, session) => {
        if (session.title !== 'root') return call === 1 ? callTool('block_for_test', {}) : say('done');
        if (call === 1) return callTool('start_subagent', { role: 'coder', title: 'q', task: 'go', model: 'qwen' });
        if (call === 2)
          return callTool('start_subagent', {
            role: 'coder',
            title: 's',
            task: 'go',
            model: 'sonnet',
            escalate: { fromSubagentId: idOf(request), reason: 'too slow' },
          });
        refused = resultText(request);
        return say('waiting');
      },
    });
    await f.runRoot('have qwen do it');
    block.release();
    expect(refused).toContain('still running: wait for it before handing its task on');
    expect(f.crew.snapshot().members).toHaveLength(1);
  });
});
