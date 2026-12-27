/**
 * Best-practice notes per model (2026-12-13): `list_models` puts a listed model's note on its line, `start_subagent`'s
 * schema says the notes exist, and a start on a model with a note answers it to the parent. A model without one, or
 * notes that cannot be read, answer as before.
 */
import { describe, expect, it } from 'vitest';
import { callTool, fixture, lastResult, say } from './fixture.test-support.ts';
import { subagentToolSet, type StartResult, type WorkerTools } from './tools.ts';
import { matchWorkerModel, type WorkerCatalogueModel } from './worker-match.ts';

const QWEN4 = 'openai/qwen4-35b-a3b';
const NOTE = 'Thinks briefly even at high effort: medium or high is fine for real work.';
const CATALOGUE: readonly WorkerCatalogueModel[] = [
  { modelId: QWEN4, displayName: 'Qwen 4 35B-A3B', tier: 'fast', reachable: true, contextTokens: 262_144 },
  { modelId: 'anthropic/claude-sonnet-5-5', displayName: 'Claude Sonnet 5.5', tier: 'standard', reachable: true },
];
const notes = new Map([[QWEN4, NOTE]]);
const workers = (bestPractices?: WorkerTools['bestPractices']): WorkerTools => ({
  resolve: (asked) => Promise.resolve(matchWorkerModel(asked, CATALOGUE)),
  list: () => Promise.resolve(CATALOGUE),
  ...(bestPractices === undefined ? {} : { bestPractices }),
});
const toolsOf = (set: ReturnType<typeof subagentToolSet>) => set.create({} as Parameters<typeof set.create>[0]);

async function listed(tools: WorkerTools): Promise<string[]> {
  const list = toolsOf(subagentToolSet(() => null, null, tools)).find((tool) => tool.name === 'list_models');
  const result = (await list?.execute({ signal: new AbortController().signal, session: {} } as never, {})) as {
    value: { models: string[] };
  };
  return result.value.models;
}

async function startOn(model: string, tools: WorkerTools): Promise<StartResult> {
  let started: unknown;
  const f = await fixture({
    limit: null,
    workers: tools,
    behaviour: (call, request, session) => {
      if (session.title === 'w') return say('done');
      if (call === 1) return callTool('start_subagent', { role: 'coder', title: 'w', task: 'do it', model });
      if (call === 2) {
        started = lastResult(request);
        return callTool('wait_for_subagent', { subagentId: (started as StartResult).subagentId });
      }
      return say('ok');
    },
  });
  await f.runRoot('have it done');
  return started as StartResult;
}

describe('best-practice notes', () => {
  it('list_models puts a model’s note on its line, and only on its own', async () => {
    const lines = await listed(workers(() => Promise.resolve(notes)));
    expect(lines[0]).toBe(
      `Qwen 4 35B-A3B (${QWEN4}): fast tier, 262k context, price not given. Best practice: ${NOTE}`,
    );
    expect(lines[1]).not.toContain('Best practice');
  });

  it('list_models answers as before without notes, or when they cannot be read', async () => {
    const plain = await listed(workers());
    expect(plain.join('\n')).not.toContain('Best practice');
    expect(await listed(workers(() => Promise.reject(new Error('db down'))))).toEqual(plain);
  });

  it('start_subagent and list_models say the notes exist', () => {
    const tools = toolsOf(
      subagentToolSet(
        () => null,
        null,
        workers(() => Promise.resolve(notes)),
      ),
    );
    const start = tools.find((tool) => tool.name === 'start_subagent');
    const props = (start?.inputJsonSchema as { properties: Record<string, { description: string }> }).properties;
    expect(props['effort']?.description).toContain('best-practice note (list_models shows it)');
    expect(props['model']?.description).toContain('how best to use it');
    expect(tools.find((tool) => tool.name === 'list_models')?.description).toContain('best-practice note');
  });

  it('a start on a model with a note answers the note; one without answers as before', async () => {
    const withNote = await startOn(
      'qwen 4',
      workers(() => Promise.resolve(notes)),
    );
    expect(withNote.model?.id).toBe(QWEN4);
    expect(withNote.bestPractice).toBe(NOTE);
    const without = await startOn(
      'sonnet 5.5',
      workers(() => Promise.resolve(notes)),
    );
    expect(without.model?.id).toBe('anthropic/claude-sonnet-5-5');
    expect(without).not.toHaveProperty('bestPractice');
    const unreadable = await startOn(
      'qwen 4',
      workers(() => Promise.reject(new Error('db down'))),
    );
    expect(unreadable.model?.id).toBe(QWEN4);
    expect(unreadable).not.toHaveProperty('bestPractice');
  });
});
