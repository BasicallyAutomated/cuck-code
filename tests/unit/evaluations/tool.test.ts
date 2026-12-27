/**
 * get_routing_stats (A4b.10): a read; what the host withholds stays withheld; a kind with no tasks answers a GAP in
 * words, never an empty rate list read as 0%; the input is checked before the host is asked.
 */
import { describe, expect, it } from 'vitest';
import type { AgentToolContext, AnyAgentTool } from '@cuckcode/agent-runtime/tools';
import type { RoutingStats } from '../../../src/api/contract/index.ts';
import {
  createEvaluationsToolSet,
  GET_ROUTING_STATS,
  type RoutingStatsAccess,
} from '../../../server/features/evaluations/tool.ts';

const STATS: RoutingStats = {
  cells: [
    {
      subject: 'haiku-low',
      modelId: 'anthropic/claude-haiku-5-5',
      entryId: 'haiku-low',
      taskKind: 'explore',
      tasks: 3,
      successes: 3,
      failures: 0,
      rate: 1,
      costUsd: null,
      unpricedTasks: 0,
    },
  ],
  starts: [{ taskKind: 'explore', entryId: 'haiku-low', reason: 'learned: haiku-low passed 100% of 3 explore tasks' }],
  held: [],
  minTasks: 3,
  threshold: 0.8,
  costShown: false,
};

const context = { signal: new AbortController().signal, emitPart: () => undefined } as unknown as AgentToolContext;

function toolOf(access: RoutingStatsAccess): AnyAgentTool {
  const tool = createEvaluationsToolSet(access)
    .create({ ports: {} as never, jsonSchemaOf: () => ({}) })
    .find((value) => value.name === GET_ROUTING_STATS);
  if (tool === undefined) throw new Error('no tool');
  return tool;
}

async function call(tool: AnyAgentTool, input: unknown): Promise<unknown> {
  const parsed = await tool.input['~standard'].validate(input);
  if ('issues' in parsed && parsed.issues !== undefined) return { invalid: true };
  return tool.execute(context, (parsed as { value: unknown }).value);
}

describe('get_routing_stats', () => {
  const asked: (string | undefined)[] = [];
  const access: RoutingStatsAccess = (kind) => {
    asked.push(kind);
    const cells = kind === undefined ? STATS.cells : STATS.cells.filter((cell) => cell.taskKind === kind);
    return Promise.resolve({ ok: true, stats: { ...STATS, cells } });
  };

  it('is a read in the evaluations folder', () => {
    const tool = toolOf(access);
    expect(tool.readOnly).toBe(true);
    expect(tool.folder).toBe('evaluations');
  });

  it('answers the rates, and a gap in words for a kind with no tasks', async () => {
    const tool = toolOf(access);
    expect(await call(tool, {})).toEqual({ ok: true, value: STATS });
    const gap = await call(tool, { task_kind: 'merge-conflict' });
    expect(gap).toMatchObject({ ok: false, reason: 'gap' });
    expect(JSON.stringify(gap)).toContain('not 0%');
  });

  it('passes the host’s refusal through, and checks the input before asking', async () => {
    const refused = toolOf(() => Promise.resolve({ ok: false, reason: 'withheld', message: 'no organisation' }));
    expect(await call(refused, {})).toEqual({ ok: false, reason: 'withheld', message: 'no organisation' });
    const before = asked.length;
    expect(await call(toolOf(access), { task_kind: '' })).toEqual({ invalid: true });
    expect(asked.length).toBe(before);
  });
});
