/**
 * Workers that go on in the background (backlog killed-background-work, parent-agent-free-while-subagents-run,
 * force-task-to-background-after-the-fact):
 *  - the crew says whether a wait was handed a worker's outcome (`collected`: the host reports back one nobody read);
 *  - wait_for_subagent returns early with the worker's progress at its timeout, at once with `peek`, and as soon as
 *    the person writes to the session; the worker goes on and a later wait gets its outcome;
 *  - message_subagent with `steer` reaches a RUNNING worker at its next step, in the same round.
 * Before: a wait blocked until the worker ended (nobody could talk to the parent meanwhile), no tool showed what a
 * worker was doing, and a running worker could not be told anything.
 */
import { describe, expect, it } from 'vitest';
import { manualClock } from '../testing/index.ts';
import { defineTool, defineToolSet, type StandardSchemaV1 } from '../tools/types.ts';
import { callTool, fixture, lastResult, say, spec } from './fixture.test-support.ts';
import type { ModelRequest } from '../ports.ts';
import type { SubagentProgress } from './types.ts';

/** A tool that blocks until the test releases it: a worker calling it runs for as long as the test says. */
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
  return { set, release };
}

const sentText = (request: ModelRequest): string => JSON.stringify(request.messages);

/** Resolves once `ready()` holds, checked at each turn of the event loop (a condition, not a fixed wait). */
async function until(ready: () => boolean): Promise<void> {
  for (let tries = 0; tries < 2_000 && !ready(); tries += 1) await new Promise((resolve) => setTimeout(resolve, 0));
  if (!ready()) throw new Error('never became ready');
}

describe('a worker’s outcome', () => {
  it('is collected once a wait was handed it, and not before', async () => {
    const f = await fixture({ behaviour: () => say('done it'), limit: null });
    const waited = await f.crew.start({ parentSessionId: f.root.id, spec: spec({ title: 'waited' }) });
    const alone = await f.crew.start({ parentSessionId: f.root.id, spec: spec({ title: 'alone' }) });
    await alone.outcome;
    expect(f.crew.collected(alone.subagentId)).toBe(false);
    const outcome = await f.crew.wait(f.root.id, waited.subagentId, new AbortController().signal);
    expect(outcome.status).toBe('done');
    expect(f.crew.collected(waited.subagentId)).toBe(true);
    expect(f.crew.collected(alone.subagentId)).toBe(false);
  });
});

describe('a parent free while its worker runs', () => {
  it('peeks, times out, is steered mid-run, and still gets the outcome by waiting again', async () => {
    const block = blockingTool();
    const clock = manualClock();
    const f = await fixture({
      limit: null,
      clock,
      toolSets: [block.set],
      parentMessages: true,
      workers: { resolve: () => Promise.reject(new Error('no models here')) },
      behaviour: (call, request, session) => {
        if (session.title === 'root') return say('root');
        if (call === 1) return callTool('block_for_test', {});
        return say(sentText(request).includes('only the header') ? 'did only the header' : 'did it all');
      },
    });
    const started = await f.crew.start({ parentSessionId: f.root.id, spec: spec({ title: 'build the page' }) });
    const id = started.subagentId;
    await until(() => f.crew.progress(id)?.doingNow !== null);

    // Peek: what it does now, at once.
    const peeked = f.crew.progress(id) as SubagentProgress;
    expect(peeked).toMatchObject({ subagentId: id, status: 'working', doingNow: 'block_for_test' });
    expect(peeked.recent).toEqual([]);

    // A wait with a timeout gives the parent back; the worker goes on.
    const waiting = f.crew.waitFor(f.root.id, id, new AbortController().signal, { timeoutMs: 30_000 });
    clock.advance(30_000);
    expect(await waiting).toBeNull();
    expect(f.crew.progress(id)?.status).toBe('working');

    // So does the person writing meanwhile.
    const wrote = new AbortController();
    const interrupted = f.crew.waitFor(f.root.id, id, new AbortController().signal, { until: wrote.signal });
    wrote.abort();
    expect(await interrupted).toBeNull();

    // A follow-up without steer is still refused while it runs; with steer it lands at its next step.
    await expect(f.crew.message({ callerSessionId: f.root.id, subagentId: id, message: 'x' })).rejects.toThrow(
      'still running: wait for it first',
    );
    await f.crew.message({ callerSessionId: f.root.id, subagentId: id, message: 'only the header', steer: true });
    expect(f.crew.progress(id)?.waitingMessages).toBe(1);
    block.release();
    const outcome = await f.crew.waitFor(f.root.id, id, new AbortController().signal, {});
    expect(outcome).toMatchObject({ status: 'done', round: 1, summary: 'did only the header' });
    expect(f.crew.collected(id)).toBe(true);
    expect(f.crew.progress(id)?.recent).toEqual(['ran: block_for_test', 'said: did only the header']);
  });

  it('wait_for_subagent answers running with the progress, and returns when the person writes', async () => {
    const block = blockingTool();
    let wrote: () => void = () => undefined;
    const seen: unknown[] = [];
    const f = await fixture({
      limit: null,
      toolSets: [block.set],
      behaviour: (call, request, session) => {
        if (session.title !== 'root') return call === 1 ? callTool('block_for_test', {}) : say('built');
        if (call === 1) return callTool('start_subagent', { role: 'coder', title: 'slow', task: 'go' });
        seen.push(lastResult(request));
        const id = (seen[0] as { subagentId?: string }).subagentId ?? '';
        if (call === 2) return callTool('wait_for_subagent', { subagentId: id, peek: true }, 'peek');
        if (call === 3) {
          setTimeout(() => {
            wrote();
          }, 0);
          return callTool('wait_for_subagent', { subagentId: id }, 'wait');
        }
        return say('answered the person');
      },
      personWrote: () =>
        new Promise<void>((resolve) => {
          wrote = resolve;
        }),
    });
    const turn = await f.runRoot('go');
    expect(turn.status).toBe('done');
    expect(seen[1]).toMatchObject({ status: 'running', why: 'peek', progress: { title: 'slow' } });
    expect(seen[2]).toMatchObject({ status: 'running', why: 'person_message' });
    expect(f.crew.snapshot().members[0]?.endedAt).toBeNull();
    block.release();
  });
});
