/**
 * A worker's effort, set by its parent (2026-12-11). start_subagent's `effort` goes with `model`: the worker's own model calls
 * ask for it, its member record keeps it, and effort without a worker model is refused, saying what to do.
 */
import { describe, expect, it } from 'vitest';
import type { ModelRequest } from '../ports.ts';
import { callTool, fixture, lastResult, say } from './fixture.test-support.ts';
import type { WorkerTools } from './tools.ts';
import { matchWorkerModel, type WorkerCatalogueModel } from './worker-match.ts';

const CATALOGUE: readonly WorkerCatalogueModel[] = [
  { modelId: 'fireworks/qwen3p8-coder', displayName: 'Qwen 3.8 Coder (Fireworks)', tier: 'fast', reachable: true },
];
const workers: WorkerTools = { resolve: (asked) => Promise.resolve(matchWorkerModel(asked, CATALOGUE)) };
const effortOf = (request: ModelRequest): unknown => (request as ModelRequest & { readonly effort?: unknown }).effort;

describe('a worker’s effort', () => {
  it('reaches the worker’s own model calls and its record', async () => {
    const workerEfforts: unknown[] = [];
    const f = await fixture({
      limit: null,
      workers,
      behaviour: (call, request, session) => {
        if (session.title === 'qwen') {
          workerEfforts.push(effortOf(request));
          return say('done');
        }
        if (call === 1)
          return callTool('start_subagent', {
            role: 'coder',
            title: 'qwen',
            task: 'do it',
            model: 'qwen 3.8',
            effort: 'high',
          });
        if (call === 2)
          return callTool('wait_for_subagent', {
            subagentId: (lastResult(request) as { subagentId: string }).subagentId,
          });
        return say('ok');
      },
    });
    await f.runRoot('have qwen do it, thinking hard');
    expect(workerEfforts).toEqual(['high']);
    expect(f.crew.snapshot().members[0]?.worker).toMatchObject({ modelId: 'fireworks/qwen3p8-coder', effort: 'high' });
  });

  it('is medium when the parent sets none, never the model’s own unbounded default', async () => {
    // 2026-12-11: a worker with no effort sent
    // Qwen no level and no ceiling, so it thought at its template's longest ("think carefully"), up to 95k characters a
    // step; a chat on Qwen at medium thinks briefly under a 16k-token ceiling.
    const workerEfforts: unknown[] = [];
    const f = await fixture({
      limit: null,
      workers,
      behaviour: (call, request, session) => {
        if (session.title === 'qwen') {
          workerEfforts.push(effortOf(request));
          return say('done');
        }
        if (call === 1)
          return callTool('start_subagent', { role: 'coder', title: 'qwen', task: 'do it', model: 'qwen 3.8' });
        if (call === 2)
          return callTool('wait_for_subagent', {
            subagentId: (lastResult(request) as { subagentId: string }).subagentId,
          });
        return say('ok');
      },
    });
    await f.runRoot('have qwen do it');
    expect(workerEfforts).toEqual(['medium']);
  });

  it('is refused without a worker model, and with a value that is no effort', async () => {
    const seen: string[] = [];
    const f = await fixture({
      limit: null,
      workers,
      behaviour: (call, request) => {
        if (call === 2) seen.push(JSON.stringify(lastResult(request)));
        if (call === 3) seen.push(JSON.stringify(lastResult(request)));
        if (call === 1) return callTool('start_subagent', { role: 'coder', title: 'a', task: 'x', effort: 'high' });
        if (call === 2)
          return callTool('start_subagent', { role: 'coder', title: 'b', task: 'x', model: 'qwen', effort: 'huge' });
        return say('ok');
      },
    });
    await f.runRoot('go');
    expect(seen[0]).toMatch(/effort goes with a worker model/);
    expect(seen[1]).toMatch(/effort: none, low, medium, high, xhigh or max/);
    expect(f.crew.snapshot().members).toEqual([]);
  });
});
