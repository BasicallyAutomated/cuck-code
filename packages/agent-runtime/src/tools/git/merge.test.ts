/**
 * `merge_branch` (backlog E1-lanes-git-04): offered only with the host's MERGE port (and without the git port that
 * `commit_changes` needs), asked about under Ask first like any vcs write, and its call maps to the host's actions:
 * a branch merges, no branch continues, `abort` aborts; `resolve` defaults on; a host refusal is a refused result.
 */
import { describe, expect, it } from 'vitest';
import { CODE_PROFILE, createRuntime } from '../../index.ts';
import { done, fakePorts, scriptedModel } from '../../testing/index.ts';
import { attachHostExtension } from '../agents/extension.ts';
import { toolset } from './index.ts';
import { MERGE, type MergeRequest, type MergeToolPort } from './merge.ts';

function fakePort(): MergeToolPort & { readonly calls: MergeRequest[] } {
  const calls: MergeRequest[] = [];
  return {
    calls,
    merge(_session, request) {
      calls.push(request);
      if (request.branch === 'nope') return Promise.resolve({ ok: false, reason: 'no such branch or commit: nope' });
      return Promise.resolve({
        ok: true,
        value: { outcome: 'merged', head: 'abc', resolvedByRule: [], conflicts: [], message: 'merged and committed' },
      });
    },
  };
}

async function turn(calls: readonly unknown[], answer: 'allow_once' | 'deny') {
  const port = fakePort();
  const model = scriptedModel([
    [
      ...calls.map((input, i) => ({ type: 'tool_use' as const, id: `c${String(i)}`, name: 'merge_branch', input })),
      done('tool_use'),
    ],
    [done('end_turn')],
  ]);
  const runtime = createRuntime(
    attachHostExtension(fakePorts({ model }), MERGE, port),
    { ...CODE_PROFILE, toolFolders: ['git'], maxStepsPerTurn: 4 },
    { jsonSchemaOf: () => ({ type: 'object' }) },
  );
  const session = await runtime.createSession({
    projectId: 'p1',
    title: 'merge',
    mode: 'ask',
    ceiling: { max: 'bypass', reason: 'keys' },
  });
  const asked: string[] = [];
  const result = await runtime.runTurn(
    session.id,
    'Merge it.',
    {
      emit: () => undefined,
      askPerson: (request) => {
        asked.push(`${request.tool}: ${request.target}`);
        return Promise.resolve(answer);
      },
    },
    new AbortController().signal,
  );
  return { asked, calls: port.calls, steps: result.steps.filter((step) => step.kind === 'tool') };
}

describe('merge_branch', () => {
  it('is offered with the host’s merge port alone', () => {
    const base = fakePorts({ model: scriptedModel([[done('end_turn')]]), git: null });
    expect(toolset.create({ ports: base, jsonSchemaOf: () => ({}) })).toEqual([]);
    const offered = toolset.create({ ports: attachHostExtension(base, MERGE, fakePort()), jsonSchemaOf: () => ({}) });
    expect(offered.map((tool) => [tool.name, tool.readOnly, tool.effect])).toEqual([['merge_branch', false, 'vcs']]);
  });

  it('asks the person, then maps a branch to merge, no branch to continue, abort to abort', async () => {
    const { asked, calls } = await turn([{ branch: 'feature' }, {}, { abort: true, resolve: false }], 'allow_once');
    expect(asked).toEqual(['merge_branch: feature', 'merge_branch: continue merge', 'merge_branch: abort merge']);
    expect(calls).toEqual([
      { action: 'merge', branch: 'feature', resolve: true },
      { action: 'continue', branch: null, resolve: true },
      { action: 'abort', branch: null, resolve: false },
    ]);
  });

  it('a deny never reaches the host; a host refusal is a refused result', async () => {
    expect((await turn([{ branch: 'feature' }], 'deny')).calls).toEqual([]);
    const { steps } = await turn([{ branch: 'nope' }], 'allow_once');
    expect(JSON.stringify(steps)).toContain('no such branch or commit: nope');
  });
});
