import { describe, expect, it } from 'vitest';
import {
  createMemory,
  createMemoryTools,
  exclusionList,
  rankTools,
  toolMemoriesFor,
  MEMORY_TOOL_NAMES,
  type EngineDeps,
  type MemoryToolContext,
} from '@cuckcode/memory';
import { caller, engine } from './helpers.ts';

const alice = caller('alice', { projectIds: ['p1'] });
const ctx = (c = alice, sourceId: string | null = 'conv-1'): MemoryToolContext => ({
  caller: c,
  sourceId,
  signal: new AbortController().signal,
});
const tools = (deps: EngineDeps) =>
  Object.fromEntries(createMemoryTools(deps).map((t) => [t.name, t])) as Record<
    string,
    ReturnType<typeof createMemoryTools>[number]
  >;

async function call(deps: EngineDeps, name: string, input: unknown, context = ctx()) {
  const tool = tools(deps)[name];
  if (tool === undefined) throw new Error(`no tool ${name}`);
  const parsed = await tool.input['~standard'].validate(input);
  if (parsed.issues !== undefined)
    return { ok: false as const, reason: 'invalid' as const, message: parsed.issues[0]?.message ?? '' };
  return tool.execute(context, parsed.value);
}

describe('A1b.11 the four tools through the tool shape', () => {
  it('exposes exactly recall_memory, remember, correct, forget with honest descriptions and write flags', () => {
    const list = createMemoryTools(engine().deps);
    expect(list.map((t) => t.name)).toEqual([...MEMORY_TOOL_NAMES]);
    expect(list.map((t) => t.writes)).toEqual([false, true, true, true]);
    expect(list[0]?.description).toMatch(/ONLY what the current user may see/);
    expect(list[1]?.description).toMatch(/impersonating/);
  });

  it('remember saves, recall finds it, correct supersedes, forget removes: the whole loop', async () => {
    const f = engine();
    const saved = await call(f.deps, 'remember', { text: 'Alice prefers tabs', scope: 'person', kind: 'preference' });
    expect(saved).toMatchObject({
      ok: true,
      value: { status: 'published', kind: 'preference', anchor: { kind: 'person', id: 'alice' } },
    });
    const id = (saved as { value: { id: string } }).value.id;
    expect(f.jobs).toContainEqual({ kind: 'embed', memoryId: id });
    const found = await call(f.deps, 'recall_memory', { query: 'tabs' });
    expect(found).toMatchObject({ ok: true, value: { searched: 'only the memories the current user may see' } });
    expect((found as { value: { memories: { id: string }[] } }).value.memories[0]?.id).toBe(id);
    const fixed = await call(f.deps, 'correct', { id, text: 'Alice prefers spaces' });
    expect(fixed).toMatchObject({ ok: true, value: { replaced: id } });
    const newId = (fixed as { value: { memory: { id: string } } }).value.memory.id;
    const second = await call(f.deps, 'recall_memory', { query: 'prefers' });
    expect((second as { value: { memories: { id: string }[] } }).value.memories.map((m) => m.id)).toEqual([newId]);
    expect(await call(f.deps, 'forget', { id: newId })).toMatchObject({ ok: true, value: { status: 'forgotten' } });
    expect(
      ((await call(f.deps, 'recall_memory', { query: 'prefers' })) as { value: { memories: unknown[] } }).value
        .memories,
    ).toHaveLength(0);
  });

  it('validates input and says why: nothing is guessed', async () => {
    const f = engine();
    expect(await call(f.deps, 'remember', { text: '' })).toMatchObject({ ok: false, reason: 'invalid' });
    expect(await call(f.deps, 'recall_memory', { query: 'x', limit: 99 })).toMatchObject({
      ok: false,
      reason: 'invalid',
    });
    expect(await call(f.deps, 'remember', { text: 'x', scope: 'project', projectId: 'not-mine' })).toMatchObject({
      ok: false,
      reason: 'invalid',
    });
    expect(await call(f.deps, 'forget', { id: 'm_nope' })).toMatchObject({ ok: false, reason: 'gap' });
  });

  it('refuses every write while impersonating, and from a conversation the host excludes', async () => {
    const f = engine({ exclusions: exclusionList({ sourceIds: new Set(['private-chat']) }) });
    expect(await call(f.deps, 'remember', { text: 'x' }, ctx({ ...alice, impersonating: true }))).toMatchObject({
      ok: false,
      reason: 'refused',
    });
    expect(await call(f.deps, 'remember', { text: 'x' }, ctx(alice, 'private-chat'))).toMatchObject({
      ok: false,
      reason: 'withheld',
    });
    expect(await f.store.count({}, await f.deps.host.visibility.filterFor(caller('root', { admin: true })))).toBe(0);
  });

  it("refuses to correct or forget what the caller cannot write: another person's note", async () => {
    const f = engine();
    const bob = caller('bob');
    await createMemory(
      f.deps.host,
      bob,
      {
        anchor: { kind: 'person', id: 'bob' },
        kind: 'fact',
        categoryId: null,
        text: 'bob note',
        provenance: { personId: 'bob', sourceId: null, sourceKind: 'person', confidence: 1 },
        toolName: null,
      },
      { kind: 'person', personId: 'bob' },
    );
    expect(await call(f.deps, 'forget', { id: 'm_000001' })).toMatchObject({ ok: false, reason: 'gap' }); // invisible to alice
    expect(await call(f.deps, 'correct', { id: 'm_000001', text: 'x' })).toMatchObject({ ok: false, reason: 'gap' });
  });
});

describe('A1b.9 tool memories and find_tools', () => {
  async function withToolNotes() {
    const f = engine();
    const note = (toolName: string, text: string) =>
      createMemory(
        f.deps.host,
        alice,
        {
          anchor: { kind: 'organization', id: 'org-1' },
          kind: 'tool',
          categoryId: null,
          text,
          provenance: { personId: 'alice', sourceId: null, sourceKind: 'person', confidence: 1 },
          toolName,
        },
        { kind: 'person', personId: 'alice' },
      );
    await note('deploy_prod', 'deploy_prod needs the staging check to pass first');
    await note('run_tests', 'run_tests takes a path to run a subset quickly');
    return f;
  }

  it('a tool memory never appears without its tool in the caller list', async () => {
    const f = await withToolNotes();
    expect(
      (await toolMemoriesFor(f.deps, alice, ['run_tests'], 'deploy staging check tests path')).memories.map(
        (m) => m.memory.toolName,
      ),
    ).toEqual(['run_tests']);
    expect((await toolMemoriesFor(f.deps, alice, [], 'deploy')).memories).toEqual([]);
    expect((await toolMemoriesFor(f.deps, alice, ['other_tool'], 'deploy staging')).memories).toEqual([]);
    const general = await call(f.deps, 'recall_memory', { query: 'deploy staging check' });
    expect((general as { value: { memories: unknown[] } }).value.memories).toEqual([]); // recall_memory has no tool list either
  });

  it('find_tools ranks by tool memories: a tool a relevant note names rises above a closer word match', async () => {
    const f = await withToolNotes();
    const list = [
      { name: 'run_tests', description: 'Runs the test suite' },
      { name: 'deploy_prod', description: 'Ships a build' },
      { name: 'lint', description: 'Lints the staging check files' },
    ];
    const ranked = await rankTools(f.deps, alice, list, 'staging check before shipping');
    expect(ranked[0]?.name).toBe('deploy_prod');
    expect(ranked[0]?.memoryBoost).toBeGreaterThan(0);
    const without = await rankTools(engine().deps, alice, list, 'staging check before shipping');
    expect(without[0]?.name).toBe('lint');
  });
});

describe('what the model is told each tool takes (2026-11-26)', () => {
  interface JsonSchema {
    readonly properties?: Record<string, unknown>;
    readonly required?: readonly string[];
  }
  const minimal: Record<string, Record<string, unknown>> = {
    recall_memory: { query: 'deploy' },
    remember: { text: 'The deploy runs from buildbox.' },
    correct: { id: 'm-1', text: 'Fixed.' },
    forget: { id: 'm-1' },
  };

  it('names every field its check reads, and requires exactly what the check requires', async () => {
    for (const tool of createMemoryTools(engine().deps)) {
      const json = tool.inputJsonSchema as JsonSchema;
      expect(json.properties, tool.name).toBeDefined();
      const input = minimal[tool.name] ?? {};
      // The schema's required fields are enough for the check...
      expect((await tool.input['~standard'].validate(input)).issues, tool.name).toBeUndefined();
      for (const key of Object.keys(input)) expect(Object.keys(json.properties ?? {}), tool.name).toContain(key);
      // ...and dropping any one of them is refused by it (negative control: a schema without `required` fails here).
      for (const key of json.required ?? []) {
        const { [key]: _gone, ...without } = input;
        expect((await tool.input['~standard'].validate(without)).issues, `${tool.name} without ${key}`).toBeDefined();
      }
      expect(json.required?.length ?? 0, tool.name).toBeGreaterThan(0);
    }
  });

  it('recall_memory says it needs a query', () => {
    const recall = createMemoryTools(engine().deps).find((tool) => tool.name === 'recall_memory');
    expect((recall?.inputJsonSchema as JsonSchema).required).toEqual(['query']);
  });
});
