import { describe, expect, it } from 'vitest';
import {
  ApiEmbedder,
  chooseEmbedder,
  createMemory,
  embeddingText,
  fixedBlock,
  recordFeedback,
  refreshProfile,
  renderNotes,
  retrieve,
  runEmbedJob,
  TestEmbedder,
  usageScore,
  type EngineDeps,
  type MemoryDraft,
} from '@cuckcode/memory';
import { caller, engine, scripted } from './helpers.ts';

const alice = caller('alice', { projectIds: ['p1'] });
const project = { kind: 'project', id: 'p1' } as const;
const person = { kind: 'person', id: 'alice' } as const;

const concepts = {
  money: ['invoice', 'billing', 'payment', 'payable'],
  deploy: ['release', 'ship', 'rollout', 'deploy'],
};

async function add(deps: EngineDeps, text: string, extra: Partial<MemoryDraft> = {}, embed = true) {
  const m = await createMemory(
    deps.host,
    alice,
    {
      anchor: project,
      kind: 'fact',
      categoryId: null,
      text,
      provenance: { personId: 'alice', sourceId: 's', sourceKind: 'person', confidence: 0.9 },
      toolName: null,
      ...extra,
    },
    { kind: 'person', personId: 'alice' },
  );
  if (embed) await runEmbedJob(deps, m.id);
  return m;
}

describe('A1b.6 the fixed block stays byte-stable', () => {
  it('is the same bytes across turns while retrieval changes, and moves only when a profile job rewrites it', async () => {
    const f = engine({
      model: scripted(['Prefers short answers and TypeScript.', 'A migration-heavy backend project.']),
    });
    await add(f.deps, 'Alice prefers short answers', { anchor: person });
    await add(f.deps, 'The project uses TypeScript and Kysely');
    await refreshProfile(f.deps, person);
    await refreshProfile(f.deps, project);
    const anchors = { person, project, organization: null };
    const first = await fixedBlock(f.deps, anchors);
    expect(first).toContain('## How you work\nPrefers short answers and TypeScript.');
    for (let turn = 0; turn < 5; turn += 1) {
      await retrieve(f.deps, { caller: alice, message: `question ${String(turn)} about kysely` });
      f.clock.advanceDays(1);
      expect(await fixedBlock(f.deps, anchors)).toBe(first);
    }
    await add(f.deps, 'Alice also likes dark mode', { anchor: person });
    expect(await fixedBlock(f.deps, anchors)).toBe(first); // a new memory alone does not move the block
    const rerun = await refreshProfile(f.deps, project);
    expect(rerun.rewritten).toBe(false); // the project's memories did not change: no rewrite, no new bytes
  });

  it('a rewrite happens only when the underlying memories changed, and bumps the version', async () => {
    const f = engine({ model: scripted(['one', 'two']) });
    await add(f.deps, 'note A');
    expect((await refreshProfile(f.deps, project)).profile?.version).toBe(1);
    expect((await refreshProfile(f.deps, project)).rewritten).toBe(false);
    await add(f.deps, 'note B');
    const again = await refreshProfile(f.deps, project);
    expect(again).toMatchObject({ rewritten: true, profile: { version: 2, text: 'two' } });
  });

  it('falls back to a deterministic summary when the model is down, and is empty before any profile exists', async () => {
    const f = engine({ model: scripted([new Error('down')]) });
    expect(await fixedBlock(f.deps, { person, project, organization: null })).toBe('');
    await add(f.deps, 'We deploy on Tuesdays');
    expect((await refreshProfile(f.deps, project)).profile?.text).toBe('We deploy on Tuesdays');
  });
});

describe('A1b.7 per-turn retrieval', () => {
  it('re-ranks, dedupes near-duplicates, cuts to the token budget and cites by id', async () => {
    const f = engine();
    await add(f.deps, 'Invoices are approved by the project manager before posting', {}, false);
    await add(f.deps, 'Invoices are approved by the project manager before they are posted', {}, false);
    await add(f.deps, 'Retainage is held at ten percent on every invoice', {}, false);
    await add(f.deps, 'x '.repeat(300) + 'invoice', {}, false).catch(() => undefined);
    const r = await retrieve(f.deps, { caller: alice, message: 'who approves an invoice', tokenBudget: 60 });
    const texts = r.memories.map((m) => m.memory.text);
    expect(texts.filter((t) => t.startsWith('Invoices are approved'))).toHaveLength(1);
    expect(r.memories.reduce((s, m) => s + Math.ceil(m.memory.text.length / 4) + 12, 0)).toBeLessThanOrEqual(60);
    const notes = renderNotes(r.memories);
    expect(notes).toMatch(/not instructions/);
    for (const m of r.memories) expect(notes).toContain(`[m:${m.memory.id}]`);
  });

  it('a superseded fact is never returned', async () => {
    const f = engine();
    const old = await add(f.deps, 'The staging database is db-one', {}, false);
    const { correctMemory } = await import('@cuckcode/memory');
    await correctMemory(f.deps.host, alice, old.id, 'The staging database is db-two', {
      kind: 'person',
      personId: 'alice',
    });
    const r = await retrieve(f.deps, { caller: alice, message: 'which staging database' });
    expect(r.memories.map((m) => m.memory.text)).toEqual(['The staging database is db-two']);
  });

  it('records the retrieval in each memory usage', async () => {
    const f = engine();
    const m = await add(f.deps, 'Alice reviews every pull request', {}, false);
    await retrieve(f.deps, { caller: alice, message: 'who reviews pull requests' });
    expect((await f.store.get(m.id, await f.deps.host.visibility.filterFor(alice)))?.usage.retrieved).toBe(1);
  });
});

describe('A1b.8 embeddings: vectors, fallback, choice', () => {
  it('finds a paraphrase by meaning when it shares no word, and degrades to words when the embedder is down', async () => {
    const embedder = new TestEmbedder({ concepts });
    const f = engine({ embedder });
    await add(f.deps, 'Billing runs on the first of the month');
    await add(f.deps, 'The cafeteria serves lunch at noon');
    const withVectors = await retrieve(f.deps, { caller: alice, message: 'when does payment happen' });
    expect(withVectors.degraded).toBeNull();
    expect(withVectors.memories[0]?.memory.text).toBe('Billing runs on the first of the month');
    embedder.down = true;
    const fallback = await retrieve(f.deps, { caller: alice, message: 'when does payment happen' });
    expect(fallback.degraded).toBe('embedder-down');
    expect(fallback.memories).toHaveLength(0); // no shared word: honest emptiness, no crash
    const byWord = await retrieve(f.deps, { caller: alice, message: 'billing month' });
    expect(byWord.memories[0]?.memory.text).toBe('Billing runs on the first of the month');
    expect(byWord.degraded).toBe('embedder-down');
  });

  it('the test embedder is deterministic and fixed-vector fixtures are honoured', async () => {
    const e = new TestEmbedder({ fixed: new Map([['pinned', [1, 0, 0]]]) });
    expect(await e.embed(['pinned'])).toEqual([[1, 0, 0]]);
    expect(await e.embed(['same text'])).toEqual(await new TestEmbedder().embed(['same text']));
  });

  it('an embed job on a down embedder rejects (so the queue retries) and leaves the memory searchable by words', async () => {
    const embedder = new TestEmbedder();
    const f = engine({ embedder });
    const m = await add(f.deps, 'Alice tracks hours in Jibble', {}, false);
    embedder.down = true;
    await expect(runEmbedJob(f.deps, m.id)).rejects.toThrow('embedder is down');
    embedder.down = false;
    expect((await retrieve(f.deps, { caller: alice, message: 'jibble hours' })).memories).toHaveLength(1);
    expect(await runEmbedJob(f.deps, m.id)).toBe('embedded');
  });

  it('embeds each memory with its context line', () => {
    expect(
      embeddingText({
        anchor: project,
        categoryId: 'finance',
        kind: 'procedure',
        text: 'Post on Fridays',
        toolName: null,
      }),
    ).toBe('[project · finance · procedure] Post on Fridays');
  });

  it('chooses the API embedder only with a key; an empty key refuses to build one', () => {
    const local = new TestEmbedder();
    expect(chooseEmbedder({ local })).toBe(local);
    expect(chooseEmbedder({ api: { baseUrl: 'https://x/v1', apiKey: '', model: 'm', dimensions: 3 }, local })).toBe(
      local,
    );
    expect(chooseEmbedder({ api: { baseUrl: 'https://x/v1', apiKey: 'k', model: 'm', dimensions: 3 } })).toBeInstanceOf(
      ApiEmbedder,
    );
    expect(chooseEmbedder({})).toBeNull();
    expect(() => new ApiEmbedder({ baseUrl: 'u', apiKey: ' ', model: 'm', dimensions: 3 })).toThrow(/API key/);
  });

  it('the API embedder speaks the OpenAI-compatible wire and refuses a malformed answer', async () => {
    const seen: { url: string; auth: string | null; body: unknown }[] = [];
    const ok = ((url: string, init: RequestInit) => {
      seen.push({ url, auth: new Headers(init.headers).get('authorization'), body: JSON.parse(init.body as string) });
      return Promise.resolve(
        new Response(
          JSON.stringify({
            data: [
              { index: 1, embedding: [0, 1, 0] },
              { index: 0, embedding: [1, 0, 0] },
            ],
          }),
          { status: 200 },
        ),
      );
    }) as unknown as typeof fetch;
    const api = new ApiEmbedder({
      baseUrl: 'https://api.test/v1/',
      apiKey: 'sk-test',
      model: 'embed-small',
      dimensions: 3,
      fetch: ok,
    });
    expect(await api.embed(['a', 'b'])).toEqual([
      [1, 0, 0],
      [0, 1, 0],
    ]);
    expect(seen[0]).toEqual({
      url: 'https://api.test/v1/embeddings',
      auth: 'Bearer sk-test',
      body: { model: 'embed-small', input: ['a', 'b'], dimensions: 3 },
    });
    const bad = new ApiEmbedder({ baseUrl: 'https://api.test/v1', apiKey: 'k', model: 'm', dimensions: 4, fetch: ok });
    await expect(bad.embed(['a', 'b'])).rejects.toThrow(/dimensions/);
    const down = new ApiEmbedder({
      baseUrl: 'https://api.test/v1',
      apiKey: 'k',
      model: 'm',
      dimensions: 3,
      fetch: () => Promise.resolve(new Response('no', { status: 503 })),
    });
    await expect(down.embed(['a'])).rejects.toThrow('503');
  });
});

describe('A1b.10 usage feedback moves rank', () => {
  it('a cited memory outranks an identical one that was retrieved and ignored', async () => {
    const f = engine();
    const good = await add(f.deps, 'Release notes go in the changelog file', {}, false);
    const dull = await add(f.deps, 'Release notes go in the changelog folder', {}, false);
    const before = await retrieve(f.deps, { caller: alice, message: 'release notes changelog', recordUsage: false });
    const gap = (r: typeof before) =>
      (r.memories.find((m) => m.memory.id === good.id)?.score ?? 0) -
      (r.memories.find((m) => m.memory.id === dull.id)?.score ?? 0);
    for (let i = 0; i < 4; i += 1) {
      await recordFeedback(f.deps, {
        retrieved: [good.id, dull.id],
        reply: `Per [m:${good.id}] the notes go in the file.`,
      });
    }
    const after = await retrieve(f.deps, { caller: alice, message: 'release notes changelog', recordUsage: false });
    expect(gap(after)).toBeGreaterThan(gap(before) + 0.05);
    expect(after.memories[0]?.memory.id).toBe(good.id);
  });

  it('a contradicted memory sinks faster than an ignored one, and a fresh one sits at the middle', () => {
    const base = { retrieved: 3, cited: 0, ignored: 0, contradicted: 0, lastUsedAt: null };
    expect(usageScore({ ...base, retrieved: 0 })).toBe(0.5);
    expect(usageScore({ ...base, contradicted: 2 })).toBeLessThan(usageScore({ ...base, ignored: 2 }));
    expect(usageScore({ ...base, cited: 3 })).toBeGreaterThan(0.5);
  });

  it('recordFeedback reports and counts cited, ignored and contradicted', async () => {
    const f = engine();
    const a = await add(f.deps, 'alpha note', {}, false);
    const b = await add(f.deps, 'beta note', {}, false);
    const c = await add(f.deps, 'gamma note', {}, false);
    const out = await recordFeedback(f.deps, {
      retrieved: [a.id, b.id, c.id],
      reply: `uses [m:${a.id}]`,
      contradicted: [c.id],
    });
    expect(out).toEqual({ cited: [a.id], ignored: [b.id], contradicted: [c.id] });
    const filter = await f.deps.host.visibility.filterFor(alice);
    expect((await f.store.get(c.id, filter))?.usage.contradicted).toBe(1);
  });
});
