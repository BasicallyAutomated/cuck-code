/**
 * A reply on the person's own pick runs its subagents on that pick too (the host moves their calls there), so a
 * subagent its parent gave no model of its own is not routed at all: no router call, no assignment (2026-11-28: the
 * router was asked anyway, its answer thrown away, and the card named the ladder's reason for a model that never ran).
 * A subagent the parent named a model for (`worker`) is still routed. The negative control is the same ladder with no
 * pinned reply, which asks its router.
 */
import { catalogueOf, DEFAULT_LADDER } from '@cuckcode/model-routing';
import { describe, expect, it } from 'vitest';
import type { ModelRequest } from '../ports.ts';
import type { AgentSession, SubagentSpec } from '../types.ts';
import { createLadderRouting, LADDER_ROUTER_REASON } from './ladder.ts';

function routerModel() {
  const requests: ModelRequest[] = [];
  return {
    requests,
    // eslint-disable-next-line @typescript-eslint/require-await -- a stream that answers at once
    async *stream(request: ModelRequest) {
      requests.push(request);
      yield { type: 'text.delta' as const, text: '{"entry":"standard-sonnet","reason":"routed"}' };
      yield { type: 'message.done' as const, stopReason: 'end_turn' as const };
    },
  };
}

const session = {
  id: 's1',
  ledger: { kind: 'subagent', sessionId: 'root', subagentId: 's1' },
} as unknown as AgentSession;
const spec = (extra: Partial<SubagentSpec> = {}): SubagentSpec =>
  ({ role: 'coder', title: 'write a', task: 'write a.txt', tier: null, ...extra }) as unknown as SubagentSpec;
const routerCalls = (model: ReturnType<typeof routerModel>) =>
  model.requests.filter((request) => request.tier?.reason === LADDER_ROUTER_REASON).length;

describe('a pinned reply’s subagents', () => {
  it('are not routed when the parent gave them no model; a named worker still is', async () => {
    const model = routerModel();
    const ladder = createLadderRouting({
      config: { ladder: DEFAULT_LADDER, mode: 'on', catalogue: catalogueOf(), pinnedReply: () => true },
      model: model as never,
    });
    await ladder.assign(session, spec(), new AbortController().signal);
    expect(routerCalls(model)).toBe(0);
    expect(ladder.assignment('s1')).toBeNull();
    await ladder.assign(session, spec({ worker: { modelId: 'qwen' } as never }), new AbortController().signal);
    expect(routerCalls(model)).toBe(1);
  });

  it('negative control: with no pinned reply the router is asked', async () => {
    const model = routerModel();
    const ladder = createLadderRouting({
      config: { ladder: DEFAULT_LADDER, mode: 'on', catalogue: catalogueOf() },
      model: model as never,
    });
    await ladder.assign(session, spec(), new AbortController().signal);
    expect(routerCalls(model)).toBe(1);
  });
});
