/**
 * The parent's briefing and the router's model (2026-11-24): `start_subagent`'s `entry` field names every open
 * ladder entry with its model, effort, tier, when to use it and examples (in both routing modes); `list_models` lists
 * the reachable models with tier, abilities, context, price and where they run; and the router call runs on the
 * configured model, falling back to the first Fast entry when it is unset, unknown or blocked.
 */
import { catalogueOf, DEFAULT_LADDER } from '@cuckcode/model-routing';
import { describe, expect, it } from 'vitest';
import type { ModelEvent, ModelRequest } from '../ports.ts';
import type { AgentSession, SubagentSpec } from '../types.ts';
import { done } from '../testing/index.ts';
import { createLadderRouting, LADDER_ROUTER_REASON } from './ladder.ts';
import { subagentToolSet, type LadderMenu, type WorkerTools } from './tools.ts';
import type { WorkerCatalogueModel } from './worker-match.ts';

const MODELS: readonly WorkerCatalogueModel[] = [
  {
    modelId: 'ollama/qwen3-coder',
    displayName: 'Qwen 3 Coder (local)',
    tier: 'fast',
    reachable: true,
    capabilities: ['tools'],
    contextTokens: 128_000,
    inputPerMTok: 0,
    outputPerMTok: 0,
    local: true,
  },
  {
    modelId: 'anthropic/claude-opus-5-5',
    displayName: 'Claude Opus 5.5',
    tier: 'strong',
    reachable: true,
    capabilities: ['tools', 'images', 'reasoning'],
    contextTokens: 1_000_000,
    inputPerMTok: 15,
    outputPerMTok: 75,
  },
  { modelId: 'openai/gpt-5-mini', displayName: 'GPT-5 mini', tier: 'fast', reachable: false },
];

const menu = (mode: 'on' | 'off'): LadderMenu => ({
  mode,
  entries: DEFAULT_LADDER.entries.map((entry) => ({
    id: entry.id,
    description: entry.description,
    tier: 'fast',
    model: 'Some Model',
    effort: entry.effort,
    examples: entry.examples,
  })),
});

const workers: WorkerTools = {
  resolve: () => Promise.reject(new Error('unused')),
  list: () => Promise.resolve(MODELS),
};

const toolsOf = (set: ReturnType<typeof subagentToolSet>) => set.create({} as Parameters<typeof set.create>[0]);

describe('the parent’s briefing', () => {
  it.each(['on', 'off'] as const)('names every entry with tier, model, when and examples (routing %s)', (mode) => {
    const start = toolsOf(subagentToolSet(() => null, menu(mode), workers)).find(
      (tool) => tool.name === 'start_subagent',
    );
    const entry = (start?.inputJsonSchema as { properties: { entry: { description: string } } }).properties.entry
      .description;
    for (const value of DEFAULT_LADDER.entries) {
      expect(entry).toContain(value.id);
      expect(entry).toContain(value.description);
      expect(entry).toContain(value.examples[0] ?? 'missing');
    }
    expect(entry).toContain('[Some Model, low effort, fast]');
  });

  it('list_models is offered with the worker tools and lists the reachable models with what they are', async () => {
    const tools = toolsOf(subagentToolSet(() => null, menu('on'), workers));
    expect(tools.map((tool) => tool.name)).toContain('list_models');
    const list = tools.find((tool) => tool.name === 'list_models');
    const result = (await list?.execute({ signal: new AbortController().signal, session: {} } as never, {})) as {
      ok: true;
      value: { models: string[]; note: string };
    };
    const lines = result.value.models.join('\n');
    expect(result.value.models).toHaveLength(2);
    expect(lines).toContain('fast tier, can: tools, 128k context');
    expect(lines).toContain('runs on the owner’s machine: slow first start');
    expect(lines).toContain('can: tools/images/reasoning, 1000k context, $15 in / $75 out per million tokens');
    expect(lines).not.toContain('GPT-5 mini');
    expect(result.value.note).toContain('2 reachable of 3');
  });

  it('without a list there is no list_models (the tools are as before)', () => {
    const names = toolsOf(subagentToolSet(() => null, null, { resolve: workers.resolve })).map((tool) => tool.name);
    expect(names).not.toContain('list_models');
  });
});

describe('the router model', () => {
  const catalogue = catalogueOf();
  async function routerCall(routerModelId: string | null | undefined, blocked?: string) {
    const requests: ModelRequest[] = [];
    const model = {
      async *stream(request: ModelRequest) {
        requests.push(request);
        await Promise.resolve();
        yield { type: 'text.delta', text: '{"entry":"haiku-low","reason":"small"}' } satisfies ModelEvent;
        yield done('end_turn', 'fast');
      },
    };
    const routing = createLadderRouting({
      config: {
        ladder: DEFAULT_LADDER,
        mode: 'on',
        catalogue,
        ...(routerModelId === undefined ? {} : { routerModelId }),
        ...(blocked === undefined
          ? {}
          : { gate: { blocked: (id: string) => (id === routerModelId ? blocked : null) } }),
      },
      model,
    });
    const session = { id: 's1', ledger: {}, title: 't' } as unknown as AgentSession;
    const spec = { role: 'coder', title: 't', task: 'do it', mode: 'plan', tier: null } as unknown as SubagentSpec;
    await routing.assign(session, spec, new AbortController().signal);
    const call = requests.find((request) => request.tier?.reason === LADDER_ROUTER_REASON);
    return call?.modelId;
  }

  it('runs on the configured model', async () => {
    expect(await routerCall('anthropic/claude-sonnet-5-5')).toBe('anthropic/claude-sonnet-5-5');
  });

  it('falls back to the first Fast entry when unset, unknown or blocked', async () => {
    const fast = 'anthropic/claude-haiku-5-5';
    expect(await routerCall(undefined)).toBe(fast);
    expect(await routerCall(null)).toBe(fast);
    expect(await routerCall('nobody/not-a-model')).toBe(fast);
    expect(await routerCall('anthropic/claude-sonnet-5-5', 'vendor blocked')).toBe(fast);
  });
});
