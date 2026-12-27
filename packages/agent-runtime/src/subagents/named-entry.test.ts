/**
 * The entry a parent names is the model that runs (2026-12-03, one session): with routing on, `entry:
 * claude-opus-5-5` for an SVG design task was only recorded, the router's cheapest entry (GLM 5.3 Flash, text only)
 * ran it and died on "it can't do what this message needs (images)"; `entry: qwen3-8-27b` ran on GLM silently.
 *
 *   - a named entry runs in mode `on` (the router is not asked);
 *   - a task that needs images never lands on an entry whose model takes none, whoever picked it;
 *   - when the named entry cannot run, the substitute is said (the crew puts it on the outcome);
 *   - an entry off the list is refused with the nearest entries, and a model's name finds its entry.
 */
import { catalogueOf, type Ladder } from '@cuckcode/model-routing';
import { describe, expect, it } from 'vitest';
import type { ModelRequest } from '../ports.ts';
import type { AgentSession, SubagentSpec } from '../types.ts';
import { createLadderRouting, LADDER_ROUTER_REASON } from './ladder.ts';
import { entryOfStart, type LadderMenu } from './tools.ts';

const entry = (id: string, modelId: string) => ({
  id,
  modelId,
  effort: 'medium' as const,
  description: id,
  examples: [],
});

/** GLM 5.3 (text only in the catalogue) first, as the reporting session's list had it; then Sonnet and Opus (images). */
const LADDER: Ladder = {
  entries: [
    entry('glm-5p3', 'fireworks/glm-5p3'),
    entry('sonnet-medium', 'anthropic/claude-sonnet-5-5'),
    entry('opus-high', 'anthropic/claude-opus-5-5'),
  ],
};

/** A router that always answers the cheapest entry, the way the reporting session's did. */
function routerModel() {
  const requests: ModelRequest[] = [];
  return {
    requests,
    // eslint-disable-next-line @typescript-eslint/require-await -- a stream that answers at once
    async *stream(request: ModelRequest) {
      requests.push(request);
      yield { type: 'text.delta' as const, text: '{"entry":"glm-5p3","reason":"simplest"}' };
      yield { type: 'message.done' as const, stopReason: 'end_turn' as const };
    },
  };
}

const session = {
  id: 's1',
  ledger: { kind: 'subagent', sessionId: 'root', subagentId: 's1' },
} as unknown as AgentSession;
const spec = (extra: Record<string, unknown>): SubagentSpec =>
  ({ role: 'coder', title: 'rename a prop', task: 'rename a prop in a.ts', tier: null, ...extra }) as SubagentSpec;

function routing() {
  const model = routerModel();
  const ladder = createLadderRouting({
    config: { ladder: LADDER, mode: 'on', catalogue: catalogueOf() },
    model: model as never,
  });
  const routerCalls = () => model.requests.filter((r) => r.tier?.reason === LADDER_ROUTER_REASON).length;
  return { ladder, routerCalls };
}

describe('start_subagent’s entry, routing on', () => {
  it('a named entry runs, and the router is not asked', async () => {
    const { ladder, routerCalls } = routing();
    await ladder.assign(session, spec({ entry: 'sonnet-medium' }), new AbortController().signal);
    expect(ladder.assignment('s1')).toMatchObject({ entryId: 'sonnet-medium', source: 'agent' });
    expect(routerCalls()).toBe(0);
    expect(ladder.substitute?.('s1') ?? null).toBeNull();
  });

  it('negative control: with no entry named the router decides', async () => {
    const { ladder, routerCalls } = routing();
    await ladder.assign(session, spec({}), new AbortController().signal);
    expect(ladder.assignment('s1')).toMatchObject({ entryId: 'glm-5p3', source: 'router' });
    expect(routerCalls()).toBe(1);
  });

  it('a task that needs images never lands on a text-only model, from the router or the rules', async () => {
    const { ladder } = routing();
    const design = { role: 'designer', title: 'Skylark logo', task: 'Draw five SVG logo directions' };
    await ladder.assign(session, spec(design), new AbortController().signal);
    const assigned = ladder.assignment('s1');
    expect(assigned?.modelId).not.toBe('fireworks/glm-5p3');
    expect(catalogueOf().get(assigned?.modelId ?? '')?.capabilities).toContain('images');
  });

  it('a named entry whose model takes no images, for an image task: a substitute that runs, said loudly', async () => {
    const { ladder } = routing();
    const asked = { entry: 'glm-5p3', title: 'check the page', task: 'take a screenshot of the page and fix it' };
    await ladder.assign(session, spec(asked), new AbortController().signal);
    expect(ladder.assignment('s1')?.modelId).not.toBe('fireworks/glm-5p3');
    expect(ladder.substitute?.('s1')).toMatch(/^SUBSTITUTE: entry glm-5p3 was asked for, but it runs on /);
    expect(ladder.substitute?.('s1')).toContain('takes no images');
  });
});

describe('start_subagent’s entry words', () => {
  const menu: LadderMenu = {
    mode: 'on',
    entries: [
      { id: 'glm-flash', description: 'x', model: 'GLM 5.3 Flash (Fireworks)' },
      { id: 'qwen-local', description: 'x', model: 'Qwen3.8 27B (local)' },
      { id: 'opus-high', description: 'x', model: 'Claude Opus 5.5' },
    ],
  };

  it('an entry id stands; a model’s id finds the entry that runs it', () => {
    expect(entryOfStart('opus-high', menu)).toEqual({ ok: true, id: 'opus-high' });
    expect(entryOfStart('claude-opus-5-5', menu)).toEqual({ ok: true, id: 'opus-high', model: 'Claude Opus 5.5' });
    expect(entryOfStart('qwen3-8-27b', menu)).toMatchObject({ ok: true, id: 'qwen-local' });
  });

  it('words on no entry are refused, naming the nearest, and nothing else is started in their place', () => {
    const refused = entryOfStart('claude-opus-9', menu);
    expect(refused.ok).toBe(false);
    if (refused.ok) return;
    expect(refused.message).toContain('"claude-opus-9" is not an entry');
    expect(refused.message).toContain('opus-high (Claude Opus 5.5)');
  });
});
