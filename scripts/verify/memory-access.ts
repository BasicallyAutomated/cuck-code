/**
 * verify-memory-access (A1b.2): visibility is applied through the port BEFORE ranking, on every store. A memory the
 * caller may not see never reaches a model, a score or a count. Each check runs against the real stores; then every
 * MUTANT (a store that leaks in one specific way) must be caught by at least one check, or the proof proves nothing.
 *
 *   node scripts/verify/memory-access.ts               in-memory + SQLite
 */
import {
  consolidate,
  createMemory,
  createMemoryTools,
  fixedBlock,
  refreshProfile,
  renderNotes,
  retrieve,
  scopeOf,
  type MemoryCandidate,
  type MemoryQuery,
  type VisibilityFilter,
} from '@cuckcode/memory';
import { caller, expect, storeFactories, type Check, type Env, type FullStore } from './lib/memory-env.ts';

const alice = caller('alice', { projectIds: ['p1'] });
const bob = caller('bob', { projectIds: ['p2'] });
const root = caller('root', { admin: true });
const SECRET = 'ZEPHYRQUILL';

async function write(
  env: Env,
  who: typeof alice,
  anchor: { kind: 'person' | 'project' | 'organization'; id: string },
  text: string,
  extra: { status?: 'review' | 'published' } = {},
) {
  return createMemory(
    env.engine().host,
    who,
    {
      anchor,
      kind: 'fact',
      categoryId: null,
      text,
      provenance: { personId: who.personId, sourceId: 's', sourceKind: 'person', confidence: 1 },
      toolName: null,
      ...extra,
    },
    { kind: 'person', personId: who.personId ?? 'x' },
  );
}

async function seedWorld(env: Env): Promise<void> {
  await write(env, alice, { kind: 'person', id: 'alice' }, 'alice keeps the launch plan: harbor wharf crane');
  await write(env, alice, { kind: 'project', id: 'p1' }, 'project one launch plan uses the harbor wharf');
  await write(
    env,
    bob,
    { kind: 'person', id: 'bob' },
    `bob private launch plan ${SECRET} harbor wharf crane crane crane`,
  );
  await write(env, bob, { kind: 'project', id: 'p2' }, `project two launch plan ${SECRET} harbor wharf harbor wharf`);
  await write(env, bob, { kind: 'organization', id: 'org-1' }, 'the whole organization launches from the harbor');
  await write(env, bob, { kind: 'person', id: 'bob' }, `bob parked note ${SECRET} wharf`, { status: 'review' });
}

const checks: Record<string, Check> = {
  async 'a hidden memory never reaches a model: retrieval notes, tool answers, consolidation and profile prompts carry no trace'(
    env,
  ) {
    await seedWorld(env);
    const prompts: string[] = [];
    const model = {
      complete: (r: { system: string; prompt: string }) => {
        prompts.push(r.prompt);
        return Promise.resolve('{"action":"add"}');
      },
    };
    const deps = env.engine({ model });
    const r = await retrieve(deps, { caller: alice, message: 'launch plan harbor wharf crane' });
    expect(!renderNotes(r.memories).includes(SECRET), 'retrieved notes leaked a hidden memory');
    const recall = createMemoryTools(deps).find((t) => t.name === 'recall_memory');
    const out = await recall?.execute(
      { caller: alice, sourceId: null, signal: new AbortController().signal },
      { query: 'launch plan harbor wharf crane', limit: 20 },
    );
    expect(!JSON.stringify(out).includes(SECRET), 'recall_memory leaked a hidden memory');
    await consolidate(deps, {
      caller: alice,
      source: { kind: 'conversation', id: 'c', personId: 'alice' },
      sourceId: 'c',
      proposals: [
        {
          proposal: {
            text: 'launch plan harbor wharf crane update',
            kind: 'fact',
            scope: 'person',
            confidence: 0.9,
            toolName: null,
            sourceKind: 'person',
          },
          anchor: { kind: 'person', id: 'alice' },
        },
      ],
    });
    expect(prompts.length > 0, 'the scripted model was never asked (the check would prove nothing)');
    expect(!prompts.join('\n').includes(SECRET), 'a consolidation prompt carried a hidden memory');
    await refreshProfile(
      { ...deps, system: { ...alice, host: { ...(alice.host as object), admin: false } } },
      { kind: 'person', id: 'alice' },
    );
    expect(!prompts.join('\n').includes(SECRET), 'a profile prompt carried a hidden memory');
    expect(
      !(
        await fixedBlock(deps, { person: { kind: 'person', id: 'alice' }, project: null, organization: null })
      ).includes(SECRET),
      'the fixed block carried a hidden memory',
    );
  },

  async 'a hidden memory moves no score and no count'(env) {
    // Everything the caller may see goes in first (their own, their project's, the organization's); the baseline is
    // taken over that; only then do other people's hidden memories arrive. Nothing visible may move.
    await write(env, alice, { kind: 'person', id: 'alice' }, 'alice keeps the launch plan: harbor wharf crane');
    await write(env, alice, { kind: 'project', id: 'p1' }, 'project one launch plan uses the harbor wharf');
    await write(env, bob, { kind: 'organization', id: 'org-1' }, 'the whole organization launches from the harbor');
    const filter = await env.engine().host.visibility.filterFor(alice);
    const baseline = await env.store.search({ text: 'launch plan harbor wharf', vector: null, limit: 20 }, filter);
    const baselineCount = await env.store.count({}, filter);
    const baselineListed = (await env.store.list({ limit: 100 }, filter)).memories.length;
    expect(
      baseline.length === 3 && baselineCount === 3 && baselineListed === 3,
      'the visible baseline should be three notes',
    );
    await write(
      env,
      bob,
      { kind: 'person', id: 'bob' },
      `bob private launch plan ${SECRET} harbor wharf crane crane crane`,
    );
    await write(env, bob, { kind: 'project', id: 'p2' }, `project two launch plan ${SECRET} harbor wharf harbor wharf`);
    await write(env, bob, { kind: 'person', id: 'bob' }, `bob parked note ${SECRET} wharf`, { status: 'review' });
    const after = await env.store.search({ text: 'launch plan harbor wharf', vector: null, limit: 20 }, filter);
    expect(
      after.length === baseline.length,
      `the number of results moved (${String(baseline.length)} -> ${String(after.length)})`,
    );
    for (const b of baseline) {
      const a = after.find((c) => c.memory.id === b.memory.id);
      expect(
        a?.textRank === b.textRank,
        `the full-text score of a visible memory moved (${String(b.textRank)} -> ${String(a?.textRank)})`,
      );
    }
    expect(
      after.map((c) => c.memory.id).join() === baseline.map((c) => c.memory.id).join(),
      'the order of the visible results moved',
    );
    expect((await env.store.count({}, filter)) === baselineCount, 'the count included a hidden memory');
    expect(
      (await env.store.list({ limit: 100 }, filter)).memories.length === baselineListed,
      'the listing included a hidden memory',
    );
  },

  async 'hidden memories do not displace visible ones from the top-k (filtering happens before the limit)'(env) {
    await write(env, alice, { kind: 'person', id: 'alice' }, 'ferry timetable for the harbor crossing');
    for (let i = 0; i < 12; i += 1)
      await write(
        env,
        bob,
        { kind: 'person', id: 'bob' },
        `ferry timetable harbor crossing ferry ferry harbor ${String(i)}`,
      );
    const filter = await env.engine().host.visibility.filterFor(alice);
    const found = await env.store.search({ text: 'ferry timetable harbor crossing', vector: null, limit: 3 }, filter);
    expect(
      found.length === 1 && found[0]?.memory.provenance.personId === 'alice',
      `expected alice's one note; got ${String(found.length)} result(s)`,
    );
  },

  async 'direct reads and history of a hidden memory answer nothing'(env) {
    const m = await write(env, bob, { kind: 'person', id: 'bob' }, `bob diary ${SECRET}`);
    const filter = await env.engine().host.visibility.filterFor(alice);
    expect((await env.store.get(m.id, filter)) === null, 'get returned a hidden memory');
    expect((await env.store.revisions(m.id, filter)).length === 0, 'revisions of a hidden memory leaked');
    const tools = createMemoryTools(env.engine());
    const ctx = { caller: alice, sourceId: null, signal: new AbortController().signal };
    const forget = await tools.find((t) => t.name === 'forget')?.execute(ctx, { id: m.id });
    expect(forget?.ok === false, 'forget acted on a hidden memory');
    const correct = await tools.find((t) => t.name === 'correct')?.execute(ctx, { id: m.id, text: 'overwritten' });
    expect(correct?.ok === false, 'correct acted on a hidden memory');
    expect(
      (await env.store.get(m.id, await env.engine().host.visibility.filterFor(bob)))?.text === `bob diary ${SECRET}`,
      'the hidden memory was changed',
    );
  },

  async 'review and history are visible to their source person and to admins only'(env) {
    const parked = await write(env, bob, { kind: 'organization', id: 'org-1' }, `parked ${SECRET} invoice note`, {
      status: 'review',
    });
    const visible = async (who: typeof alice) =>
      (await env.store.get(parked.id, await env.engine().host.visibility.filterFor(who))) !== null;
    expect(!(await visible(alice)), 'a colleague saw a review memory');
    expect(await visible(bob), 'its own source person could not see it');
    expect(await visible(root), 'an admin could not see it');
    expect(
      (
        await env.store.search(
          { text: 'parked invoice', vector: null, limit: 5 },
          await env.engine().host.visibility.filterFor(alice),
        )
      ).length === 0,
      'search returned a review memory to a colleague',
    );
  },

  async 'tool memories need their tool in the list'(env) {
    await createMemory(
      env.engine().host,
      alice,
      {
        anchor: { kind: 'organization', id: 'org-1' },
        kind: 'tool',
        categoryId: null,
        text: 'deploy_prod needs the staging check first',
        provenance: { personId: 'alice', sourceId: null, sourceKind: 'person', confidence: 1 },
        toolName: 'deploy_prod',
      },
      { kind: 'person', personId: 'alice' },
    );
    const filter = await env.engine().host.visibility.filterFor(alice);
    const q = (toolNames?: string[]): MemoryQuery => ({
      text: 'deploy staging check',
      vector: null,
      limit: 5,
      ...(toolNames === undefined ? {} : { toolNames }),
    });
    expect((await env.store.search(q(), filter)).length === 0, 'a tool memory surfaced with no tool list');
    expect((await env.store.search(q(['other']), filter)).length === 0, 'a tool memory surfaced for another tool');
    expect(
      (await env.store.search(q(['deploy_prod']), filter)).length === 1,
      'the tool memory was not found with its tool',
    );
  },
};

// ── Mutants: a store that leaks in one specific way. Each must be caught. ────────────────────────────────────────────
const ADMIN_FILTER: VisibilityFilter = {
  brand: 'memory-visibility-filter',
  host: { personId: null, admin: true, anchors: [] },
};

function mutants(real: FullStore): Record<string, FullStore> {
  const wrap = (over: Partial<FullStore>): FullStore => {
    const o = Object.create(real) as FullStore;
    Object.assign(
      o,
      {
        get: real.get.bind(real),
        search: real.search.bind(real),
        count: real.count.bind(real),
        list: real.list.bind(real),
        revisions: real.revisions.bind(real),
        create: real.create.bind(real),
        update: real.update.bind(real),
        supersede: real.supersede.bind(real),
        setEmbedding: real.setEmbedding.bind(real),
        recordUsage: real.recordUsage.bind(real),
        getProfile: real.getProfile.bind(real),
        putProfile: real.putProfile.bind(real),
      },
      over,
    );
    return o;
  };
  return {
    'search ignores the filter': wrap({ search: (q) => real.search(q, ADMIN_FILTER) }),
    'search filters AFTER the limit': wrap({
      async search(q, f): Promise<readonly MemoryCandidate[]> {
        const all = await real.search(q, ADMIN_FILTER);
        const scope = scopeOf(f);
        return all
          .filter(
            (c) =>
              scope.admin || c.memory.provenance.personId === scope.personId || c.memory.anchor.kind === 'organization',
          )
          .slice(0, q.limit);
      },
    }),
    'count ignores the filter': wrap({ count: (c) => real.count(c, ADMIN_FILTER) }),
    'list ignores the filter': wrap({ list: (l) => real.list(l, ADMIN_FILTER) }),
    'get ignores the filter': wrap({ get: (id) => real.get(id, ADMIN_FILTER) }),
    'revisions ignore the filter': wrap({ revisions: (id) => real.revisions(id, ADMIN_FILTER) }),
  };
}

let failed = false;
for (const factory of await storeFactories()) {
  process.stdout.write(`\n== ${factory.name}\n`);
  for (const [name, check] of Object.entries(checks)) {
    const env = await factory.make();
    try {
      await check(env);
      process.stdout.write(`ok   ${name}\n`);
    } catch (error) {
      failed = true;
      process.stdout.write(`FAIL ${name}\n       ${error instanceof Error ? error.message : String(error)}\n`);
    } finally {
      await env.dispose();
    }
  }
  // Mutants: every one must be caught by at least one check (they read through the leak; writes reach the real store).
  const probe = await factory.make();
  const names = Object.keys(mutants(probe.store));
  await probe.dispose();
  for (const mutantName of names) {
    let caughtBy: string | null = null;
    for (const [checkName, check] of Object.entries(checks)) {
      const env = await factory.make();
      const leaky = mutants(env.store)[mutantName] as FullStore;
      try {
        await check({ ...env, store: leaky, engine: (o) => env.engine({ ...o, store: leaky }) });
      } catch {
        caughtBy = checkName;
      } finally {
        await env.dispose();
      }
      if (caughtBy !== null) break;
    }
    if (caughtBy === null) {
      failed = true;
      process.stdout.write(`MISS mutant "${mutantName}" was NOT caught by any check\n`);
    } else {
      process.stdout.write(`caught  mutant "${mutantName}"  <-  ${caughtBy.slice(0, 80)}\n`);
    }
  }
}
process.stdout.write(
  failed
    ? '\nverify-memory-access: FAILED\n'
    : '\nverify-memory-access: every check passed and every mutant was caught\n',
);
process.exit(failed ? 1 : 0);
