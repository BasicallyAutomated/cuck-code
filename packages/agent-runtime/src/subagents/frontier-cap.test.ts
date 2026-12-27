/**
 * The session's Frontier-call cap is a setting the host passes (B-models-03), read live, and a worker stopped on it
 * (budget.frontier) goes on in the same session once the cap has room (A-lifecycle-11).
 */
import { describe, expect, it } from 'vitest';
import type { ModelEvent } from '../ports.ts';
import { callTool, fixture, lastResult, say } from './fixture.test-support.ts';
import type { WorkerTools } from './tools.ts';
import { matchWorkerModel, type WorkerCatalogueModel } from './worker-match.ts';

const CATALOGUE: readonly WorkerCatalogueModel[] = [
  { modelId: 'fireworks/kimi-k3p1-pro', displayName: 'Kimi K3.1 Pro (Fireworks)', tier: 'frontier', reachable: true },
];
const workers: WorkerTools = {
  resolve: (asked) => Promise.resolve(matchWorkerModel(asked, CATALOGUE)),
  personFrontier: () => true,
};
const kimi = { role: 'coder', title: 'kimi', task: 'go', model: 'kimi k3.1 pro' } as const;

const frontier = (events: readonly ModelEvent[]): readonly ModelEvent[] =>
  events.map((event) => (event.type === 'done' ? { ...event, tier: 'frontier' } : event));

/** A worker that makes `calls` Frontier calls per round if nothing stops it, then answers. */
function setup(frontierCap: number | (() => number), calls = 6) {
  const worker = { id: '' };
  const seen = { worker: 0 };
  return {
    worker,
    make: () =>
      fixture({
        limit: null,
        workers,
        frontierCap,
        behaviour: (call, request, session) => {
          if (session.title !== 'root') {
            seen.worker += 1;
            return frontier(
              seen.worker % (calls + 1) === 0 ? say('done') : callTool('block_never', {}, `k${String(seen.worker)}`),
            );
          }
          if (call === 1) return callTool('start_subagent', kimi);
          if (call === 2) {
            worker.id = (lastResult(request) as { subagentId: string }).subagentId;
            return callTool('wait_for_subagent', { subagentId: worker.id });
          }
          return say('ok');
        },
      }),
  };
}

describe('the Frontier session cap', () => {
  it('is what the host passes, and the crew state says it', async () => {
    const s = setup(5);
    const f = await s.make();
    await f.runRoot('have kimi k3.1 pro do it');
    expect(f.crew.snapshot()).toMatchObject({ frontierCalls: 5, frontierCap: 5 });
  });

  it('a worker stopped on it is resumed once the cap is raised, in the same session', async () => {
    let cap = 3;
    const s = setup(() => cap, 4);
    const f = await s.make();
    await f.runRoot('have kimi k3.1 pro do it');
    expect(f.crew.snapshot().members[0]).toMatchObject({ stopCause: 'budget.frontier', rounds: 1 });
    await expect(
      f.crew.message({ callerSessionId: f.root.id, subagentId: s.worker.id, message: 'more' }),
    ).rejects.toThrow('frontierCap setting');
    cap = 10;
    const next = await f.crew.message({ callerSessionId: f.root.id, subagentId: s.worker.id, message: 'more' });
    expect(await f.crew.wait(f.root.id, next.subagentId, new AbortController().signal)).toMatchObject({ round: 2 });
  });
});
