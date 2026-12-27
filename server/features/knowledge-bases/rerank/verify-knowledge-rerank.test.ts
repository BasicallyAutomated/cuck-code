/**
 * verify-knowledge-rerank (A5.40; DESIGN § 10, § 12.5 lane C): the governed rerank stage and the governed embedder in
 * local mode, on SQLite with the app's real modules (the ledger, the governance tables, the AI accounts and lane A's
 * migration 0003, which holds the score cache), every vendor answer recorded:
 *
 *  1. fail-open      a timeout, a 500 or a garbage answer is `ok: false` with a note, never a throw
 *  2. governance     an org block sends NO request (fetch spy), writes a `blocked` row on the `knowledge` surface
 *                    and serves no cached score either; unblocked, the call's `sent` row names fireworks
 *  3. project block  a block saved on ONE project stops reranking for that project's work only
 *  4. AI policy      a model list without the reranker, and a reached monthly ceiling, refuse it
 *  5. ledger         one priced `knowledge.rerank` row per BATCH; a batch that failed is a failed row while the
 *                    batches that answered are paid for and cached
 *  6. cache          the same query again sends nothing; a new or renamed passage sends only itself; another
 *                    organisation's key is another key
 *  7. day cap        past KNOWLEDGE_RERANK_DAILY_USD nothing is sent; an UNPRICED vendor's tokens count too
 *  8. golden         a passage fused at #30 comes back in the top 4 with an oracle reranker, not with identity
 *  9. keys           a Fireworks key saved as an AI account gives the reranker AND the embedder (governed, ledgered)
 * 10. background     an index job (no person) is ledgered under the base's owner and its spend trips the embed cap
 * 11. pauses         a refused account (412) pauses the KEY for the reranker and the embedder alike, a different key
 *                    is not paused; a stage-wide deadline bounds a hung vendor and repeated failures pause it
 * 12. vendors        a destination is named by its URL's host: MEMORY_EMBEDDINGS_URL at Fireworks is `fireworks`
 * 13. transaction    the stage runs on the handle it is given: inside a route's transaction on SQLite's one
 *                    connection it answers (the bare handle would wait forever)
 * 14. bounds         more than 150 candidates are refused in words, never cut silently
 */
import { randomUUID } from 'node:crypto';
import { sql } from 'kysely';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CohereCompatibleReranker, FireworksReranker, TestReranker } from '@cuckcode/memory';
import { testServer, type TestServer } from '../../../test/harness.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID } from '../../auth/local.ts';
import { saveBlocks, savePolicy } from '../../governance/store.ts';
import { knowledgeAI, vendorOfUrl } from '../ai.ts';
import { rerankStageFor, type RerankCandidate, type RerankOutcome } from '../rerank-stage.ts';
import { ACCOUNT_REFUSED_COOLDOWN_MS, keyFingerprint, resetKnowledgeCooldowns } from './cooldown.ts';
import { rerankCandidates, type RerankDeps } from './governed.ts';
import { rerankKey } from './key.ts';
import { embedDayCapNote } from './spend.ts';

interface Call {
  readonly url: string;
  readonly body: Record<string, unknown>;
}

type Mode = 'ok' | '500' | '412' | 'garbage' | 'hang';

/** A Fireworks stand-in: scores each document by `relevance(doc)`, answering usage of 7 tokens per document. */
function fireworks(relevance: (doc: string) => number = () => 0.5) {
  const calls: Call[] = [];
  let mode: Mode = 'ok';
  let failWhen: ((docs: readonly string[]) => boolean) | null = null;
  const fn = ((url: string, init?: RequestInit) => {
    const body = JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as Record<string, unknown>;
    calls.push({ url, body });
    const docs = (body['documents'] ?? body['input']) as string[];
    if (mode === '500' || (failWhen?.(docs) ?? false)) return Promise.resolve(new Response('down', { status: 500 }));
    if (mode === '412')
      return Promise.resolve(
        Response.json({ error: { message: 'Account x is suspended', code: 'PRECONDITION_FAILED' } }, { status: 412 }),
      );
    if (mode === 'garbage') return Promise.resolve(Response.json({ nope: true }));
    if (mode === 'hang')
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(new DOMException('aborted', 'TimeoutError'));
        });
      });
    if (url.endsWith('/embeddings')) {
      return Promise.resolve(
        Response.json({
          data: docs.map((_, index) => ({ index, embedding: new Array<number>(768).fill(0.01) })),
          usage: { prompt_tokens: docs.length * 11, total_tokens: docs.length * 11 },
        }),
      );
    }
    return Promise.resolve(
      Response.json({
        object: 'list',
        data: docs.map((doc, index) => ({ index, relevance_score: relevance(doc) })),
        usage: { prompt_tokens: docs.length * 7, total_tokens: docs.length * 7 },
      }),
    );
  }) as typeof fetch;
  return {
    fn,
    calls,
    set(next: Mode) {
      mode = next;
    },
    failOn(predicate: ((docs: readonly string[]) => boolean) | null) {
      failWhen = predicate;
    },
  };
}

const candidates = (n: number, prefix = 'passage'): RerankCandidate[] =>
  Array.from({ length: n }, (_, i) => ({ contentHash: `${prefix}-${String(i)}`, text: `${prefix} ${String(i)} text` }));

const orderOf = (out: RerankOutcome): number[] => (out.ok ? out.results.map((result) => result.index) : []);
const noteOf = (out: RerankOutcome): string => (out.ok ? '' : out.note);

describe('verify-knowledge-rerank (local mode)', () => {
  let t: TestServer;
  let projectId: string;
  const actor = { orgId: LOCAL_ORG_ID, userId: LOCAL_USER_ID };
  const noWork = { projectId: null, sessionId: null };

  let clock = Date.now();
  const deps = (reranker: RerankDeps['reranker'], extra: Partial<RerankDeps> = {}): RerankDeps => ({
    db: t.handle.db,
    reranker,
    actor,
    work: noWork,
    account: { accountId: null, accountLabel: 'test key' },
    keyFingerprint: keyFingerprint('fw-0000000000'),
    dailyUsd: 2,
    now: () => new Date(clock),
    ...extra,
  });
  const fw = (
    vendor: ReturnType<typeof fireworks>,
    extra: Partial<ConstructorParameters<typeof FireworksReranker>[0]> = {},
  ) => new FireworksReranker({ apiKey: 'fw-0000000000', fetch: vendor.fn, retryDelayMs: () => 0, ...extra });
  const ledgerRows = async (feature: string) =>
    (
      await sql<{
        input_tokens: number;
        cost_usd: string | null;
        cost_gap: string | null;
        model_id: string;
        outcome: string;
        user_id: string;
      }>`select input_tokens, cost_usd, cost_gap, model_id, outcome, user_id from ai_ledger where feature = ${feature}
         order by created_at`.execute(t.handle.db)
    ).rows;
  const trailRows = async () =>
    (
      await sql<{ outcome: string; destination: string; detail: string | null; project_id: string | null }>`
        select outcome, destination, detail, project_id from data_trail where surface = 'knowledge' order by at`.execute(
        t.handle.db,
      )
    ).rows;
  const block = (scope: 'org' | 'project', owner: string, vendors: readonly string[]) =>
    saveBlocks(
      t.handle.db,
      scope,
      owner,
      vendors.map((value) => ({ kind: 'ai-vendor' as const, value })),
      LOCAL_USER_ID,
      new Date(),
    );
  const policy = (changes: Partial<Parameters<typeof savePolicy>[2]> = {}) =>
    savePolicy(
      t.handle.db,
      LOCAL_ORG_ID,
      { allowedVendors: null, allowedModels: null, maxTier: null, monthlyUsdCeiling: null, ...changes },
      LOCAL_USER_ID,
      new Date(),
    );

  beforeAll(async () => {
    t = await testServer();
    projectId = randomUUID();
    const now = new Date();
    await t.handle.db
      .$extendTables<{ code_projects: Record<string, unknown> }>()
      .insertInto('code_projects')
      .values({
        id: projectId,
        scope: 'org',
        org_id: LOCAL_ORG_ID,
        owner_id: null,
        created_by: LOCAL_USER_ID,
        name: 'Rerank project',
        permission_mode: 'ask',
        settings: '{}',
        branch: null,
        created_at: now,
        updated_at: now,
      })
      .execute();
  }, 60_000);
  afterAll(async () => {
    await t.close();
  });
  beforeEach(async () => {
    await sql`delete from ai_ledger`.execute(t.handle.db);
    await sql`delete from data_trail`.execute(t.handle.db);
    await sql`delete from knowledge_rerank_cache`.execute(t.handle.db);
    await block('org', LOCAL_ORG_ID, []);
    await block('project', projectId, []);
    await policy();
    resetKnowledgeCooldowns();
    clock = Date.now();
  });

  it('1. fail-open: a timeout, a 500 or garbage is `ok: false` with a note, never a throw', async () => {
    const vendor = fireworks();
    const reranker = fw(vendor, { timeoutMs: 20 });
    for (const mode of ['hang', '500', 'garbage'] as const) {
      resetKnowledgeCooldowns();
      vendor.set(mode);
      const out = await rerankCandidates(deps(reranker), `q ${mode}`, candidates(3));
      expect(out.ok, mode).toBe(false);
      expect(noteOf(out)).toMatch(/search order/);
    }
    const down = new TestReranker({ mode: 'identity' });
    down.down = true;
    expect((await rerankCandidates(deps(down), 'q', candidates(2))).ok).toBe(false);
    // Each of the four failed calls is on the trail (`failed`) and the ledger (`failed`, no cost).
    expect((await trailRows()).map((row) => row.outcome)).toEqual(['failed', 'failed', 'failed', 'failed']);
    const failed = await ledgerRows('knowledge.rerank');
    expect(failed).toHaveLength(4);
    expect(failed.every((row) => row.outcome === 'failed' && row.cost_usd === null)).toBe(true);
  });

  it('2. governance: an org block sends nothing, is on the trail and serves no cached score', async () => {
    const vendor = fireworks();
    const reranker = fw(vendor);
    expect((await rerankCandidates(deps(reranker), 'q', candidates(3))).ok).toBe(true);
    expect(vendor.calls).toHaveLength(1);
    await block('org', LOCAL_ORG_ID, ['fireworks']);
    const blocked = await rerankCandidates(deps(reranker), 'q', candidates(3));
    expect(blocked.ok).toBe(false);
    expect(noteOf(blocked)).toMatch(/^reranking is off here: /);
    expect(vendor.calls).toHaveLength(1);
    expect((await trailRows()).at(-1)).toMatchObject({ outcome: 'blocked', destination: 'fireworks' });
    expect(await ledgerRows('knowledge.rerank')).toHaveLength(1);

    await block('org', LOCAL_ORG_ID, []);
    const sent = await rerankCandidates(deps(reranker), 'another', candidates(3));
    expect(sent.ok).toBe(true);
    expect(vendor.calls).toHaveLength(2);
    expect((await trailRows()).at(-1)).toMatchObject({ outcome: 'sent', destination: 'fireworks' });
  });

  it("3. a project's block stops reranking for that project's work only", async () => {
    const vendor = fireworks();
    const reranker = fw(vendor);
    await block('project', projectId, ['fireworks']);
    const inProject = await rerankCandidates(
      deps(reranker, { work: { projectId, sessionId: null } }),
      'q project',
      candidates(3),
    );
    expect(inProject.ok).toBe(false);
    expect(noteOf(inProject)).toMatch(/^reranking is off here: /);
    expect(vendor.calls).toHaveLength(0);
    expect(await trailRows()).toMatchObject([{ outcome: 'blocked', destination: 'fireworks', project_id: projectId }]);
    const elsewhere = await rerankCandidates(deps(reranker), 'q project', candidates(3));
    expect(elsewhere.ok).toBe(true);
    expect(vendor.calls).toHaveLength(1);
  });

  it('4. the AI policy: a model list without the reranker and a reached monthly ceiling refuse it', async () => {
    const vendor = fireworks();
    const reranker = fw(vendor);
    await policy({ allowedModels: ['anthropic/claude-haiku'] });
    const models = await rerankCandidates(deps(reranker), 'q', candidates(3));
    expect(noteOf(models)).toMatch(/fireworks\/qwen3-reranker-8b is not allowed/);
    await policy({ monthlyUsdCeiling: 1 });
    await sql`insert into ai_ledger (id, org_id, user_id, feature, outcome, cost_usd, created_at, hops)
      values (${randomUUID()}, ${LOCAL_ORG_ID}, ${LOCAL_USER_ID}, 'chat', 'ok', 1.5, ${new Date()}, '[]')`.execute(
      t.handle.db,
    );
    const ceiling = await rerankCandidates(deps(reranker), 'q', candidates(3));
    expect(noteOf(ceiling)).toMatch(/has reached its ceiling/);
    expect(vendor.calls).toHaveLength(0);
  });

  it('5. ledger: one priced row per batch; a failed batch is a failed row, the others are paid for and cached', async () => {
    const vendor = fireworks();
    const reranker = fw(vendor);
    const out = await rerankCandidates(deps(reranker), 'which function stamps costs', candidates(120));
    expect(out.ok).toBe(true);
    expect(vendor.calls.map((call) => (call.body['documents'] as string[]).length)).toEqual([50, 50, 20]);
    const rows = await ledgerRows('knowledge.rerank');
    expect(rows.map((row) => row.input_tokens).sort((a, b) => b - a)).toEqual([350, 350, 140]);
    expect(rows.every((row) => row.outcome === 'ok' && row.model_id === 'fireworks/qwen3-reranker-8b')).toBe(true);
    expect(Number(rows[0]?.cost_usd)).toBeGreaterThan(0);

    await sql`delete from ai_ledger`.execute(t.handle.db);
    vendor.calls.length = 0;
    vendor.failOn((docs) => docs.includes('part 60 text'));
    const partial = await rerankCandidates(deps(reranker), 'partial', candidates(120, 'part'));
    expect(partial.ok).toBe(false);
    const after = await ledgerRows('knowledge.rerank');
    expect(after.filter((row) => row.outcome === 'ok')).toHaveLength(2);
    expect(after.filter((row) => row.outcome === 'failed')).toHaveLength(1);
    vendor.failOn(null);
    vendor.calls.length = 0;
    const healed = await rerankCandidates(deps(reranker), 'partial', candidates(120, 'part'));
    expect(healed).toMatchObject({ ok: true, cached: 70 });
    expect(vendor.calls.map((call) => (call.body['documents'] as string[]).length)).toEqual([50]);
  });

  it('6. cache: the same query sends nothing again; a new or renamed passage only itself; per organisation', async () => {
    const vendor = fireworks((doc) => (doc.includes(' 2 ') ? 0.9 : 0.1));
    const reranker = fw(vendor);
    const first = await rerankCandidates(deps(reranker), 'q  cached', candidates(5));
    const again = await rerankCandidates(deps(reranker), 'q cached', candidates(5));
    expect(vendor.calls).toHaveLength(1);
    expect(first.ok && again.ok).toBe(true);
    expect(orderOf(again)).toEqual(orderOf(first));
    expect(orderOf(again)[0]).toBe(2);
    expect(again).toMatchObject({ ok: true, cached: 5 });
    const grown = [...candidates(5), { contentHash: 'new-one', text: 'a new passage' }];
    const third = await rerankCandidates(deps(reranker), 'q cached', grown);
    expect(vendor.calls).toHaveLength(2);
    expect(vendor.calls[1]?.body['documents']).toEqual(['a new passage']);
    expect(third).toMatchObject({ ok: true, cached: 5 });
    // The same content hash under a new header (a renamed file): scored anew.
    const renamed = candidates(5).map((c, i) => (i === 0 ? { ...c, text: `renamed/${c.text}` } : c));
    await rerankCandidates(deps(reranker), 'q cached', renamed);
    expect(vendor.calls[2]?.body['documents']).toEqual(['renamed/passage 0 text']);
    expect(rerankKey('m', 'q', 'i', LOCAL_ORG_ID).instructionHash).not.toBe(
      rerankKey('m', 'q', 'i', randomUUID()).instructionHash,
    );
  });

  it("7. day cap: past the cap nothing is sent; an unpriced vendor's tokens count too", async () => {
    const vendor = fireworks();
    const reranker = fw(vendor);
    await sql`insert into ai_ledger (id, org_id, user_id, feature, outcome, cost_usd, created_at, hops)
      values (${randomUUID()}, ${LOCAL_ORG_ID}, ${LOCAL_USER_ID}, 'knowledge.rerank', 'ok', 2.5, ${new Date()}, '[]')`.execute(
      t.handle.db,
    );
    const out = await rerankCandidates(deps(reranker), 'q', candidates(3));
    expect(noteOf(out)).toMatch(/today's reranking spend reached \$2\.00/);
    expect(vendor.calls).toHaveLength(0);

    await sql`delete from ai_ledger`.execute(t.handle.db);
    const unpriced = new CohereCompatibleReranker({
      apiKey: 'co-0000000000',
      model: 'some-unpriced-reranker',
      fetch: ((_url: string, init?: RequestInit) => {
        const body = JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as { documents: string[] };
        return Promise.resolve(
          Response.json({
            results: body.documents.map((_, index) => ({ index, relevance_score: 0.5 })),
            meta: { tokens: { input_tokens: 3_000_000 } },
          }),
        );
      }) as typeof fetch,
    });
    const once = await rerankCandidates(deps(unpriced, { keyFingerprint: 'co' }), 'q', candidates(3));
    expect(once.ok).toBe(true);
    expect(await ledgerRows('knowledge.rerank')).toMatchObject([{ cost_usd: null, input_tokens: 3_000_000 }]);
    const capped = await rerankCandidates(deps(unpriced, { keyFingerprint: 'co' }), 'q other', candidates(3));
    expect(noteOf(capped)).toMatch(/today's reranking spend reached/);
  });

  it('8. golden: the passage fused at #30 comes back in the top 4 with the oracle, not with identity', async () => {
    const fused = candidates(50, 'chunk');
    const gold = 29;
    const oracle = new TestReranker({
      mode: 'oracle',
      score: (_q, doc) => (doc === `chunk ${String(gold)} text` ? 1 : 0.1),
    });
    const ranked = await rerankCandidates(deps(oracle), 'golden', fused);
    expect(ranked.ok).toBe(true);
    expect(orderOf(ranked).indexOf(gold)).toBeLessThan(4);
    const identity = new TestReranker({ mode: 'identity' });
    const kept = await rerankCandidates(deps(identity), 'golden identity', fused);
    expect(orderOf(kept).indexOf(gold)).toBe(gold);
  });

  it('9. a Fireworks key saved as an AI account gives the reranker and a governed, ledgered embedder', async () => {
    const scope = { orgId: LOCAL_ORG_ID, projectId: null, userId: LOCAL_USER_ID };
    const env = { NODE_ENV: 'test' };
    const none = await knowledgeAI(t.built.services, scope, { env });
    expect(none.rerankerId).toBeNull();
    expect(none.embedder).toBeNull();
    expect(await rerankStageFor(t.built.services, scope)).toBeNull();

    const response = await t.request('POST', '/v1/ai-accounts', {
      body: { label: 'My Fireworks', vendor: 'fireworks', scope: 'person', secret: 'fw-saved-in-vault-0123456789' },
    });
    expect(response.statusCode, response.body).toBe(200);
    const vendor = fireworks();
    const ai = await knowledgeAI(t.built.services, scope, { env, fetch: vendor.fn });
    expect(ai.rerankerId).toBe('fireworks:accounts/fireworks/models/qwen3-reranker-8b');
    expect(ai.rerankerNote).toBe('accounts/fireworks/models/qwen3-reranker-8b (from your Fireworks account)');
    expect(ai.embedUsdPerMillionTokens).toBeCloseTo(0.1, 12);
    const stage = await rerankStageFor(t.built.services, scope, { fetch: vendor.fn });
    const out = await stage?.rerank({ query: 'q', candidates: candidates(2), signal: new AbortController().signal });
    expect(out?.ok).toBe(true);
    expect(vendor.calls[0]?.url).toBe('https://api.fireworks.ai/inference/v1/rerank');

    expect(ai.embedder?.model).toBe('accounts/fireworks/models/qwen3-embedding-8b');
    expect(await ai.embedder?.embed(['one', 'two'])).toHaveLength(2);
    const embedRows = await ledgerRows('knowledge.embed');
    expect(embedRows).toMatchObject([{ outcome: 'ok', input_tokens: 22, model_id: 'fireworks/qwen3-embedding-8b' }]);
    expect(Number(embedRows[0]?.cost_usd)).toBeCloseTo((22 * 0.1) / 1_000_000, 12);
    await block('org', LOCAL_ORG_ID, ['fireworks']);
    const before = vendor.calls.length;
    await expect(ai.embedder?.embed(['three'])).rejects.toThrow(/fireworks/);
    expect(vendor.calls).toHaveLength(before);
    expect((await trailRows()).at(-1)).toMatchObject({ outcome: 'blocked' });
  });

  it("10. background work is ledgered under the base's owner, and its spend trips the embed cap", async () => {
    const vendor = fireworks();
    const ai = await knowledgeAI(
      t.built.services,
      { orgId: LOCAL_ORG_ID, projectId, userId: null },
      { env: { NODE_ENV: 'test' }, fetch: vendor.fn },
    );
    expect(ai.embedder).not.toBeNull();
    await ai.embedder?.embed(['a', 'b', 'c']);
    const rows = await ledgerRows('knowledge.embed');
    expect(rows).toMatchObject([{ outcome: 'ok', input_tokens: 33, user_id: LOCAL_USER_ID }]);
    const cap = (dailyUsd: number) => embedDayCapNote(t.handle.db, LOCAL_ORG_ID, dailyUsd, new Date());
    expect(await cap(1)).toBeNull();
    expect(await cap((33 * 0.1) / 1_000_000)).toMatch(/KNOWLEDGE_EMBED_DAILY_USD/);
    // Work for no organisation (the boot's model check) learns the model and embeds nothing.
    const nobody = await knowledgeAI(
      t.built.services,
      { orgId: '', projectId: null, userId: null },
      {
        env: {
          NODE_ENV: 'test',
          MEMORY_EMBEDDINGS_URL: 'https://api.fireworks.ai/inference/v1',
          MEMORY_EMBEDDINGS_KEY: 'fw-boot-0000000000',
          MEMORY_EMBEDDINGS_MODEL: 'accounts/fireworks/models/qwen3-embedding-8b',
        },
        fetch: vendor.fn,
      },
    );
    expect(nobody.embedder?.model).toBe('accounts/fireworks/models/qwen3-embedding-8b');
    const sent = vendor.calls.length;
    await expect(nobody.embedder?.embed(['x'])).rejects.toThrow(/no organisation/);
    expect(vendor.calls).toHaveLength(sent);
  });

  it('11. a refused account pauses its KEY for both; a deadline bounds a hung vendor; failures pause it', async () => {
    const vendor = fireworks();
    vendor.set('412');
    const reranker = fw(vendor);
    const first = await rerankCandidates(deps(reranker), 'q', candidates(3));
    expect(noteOf(first)).toMatch(/refused the account \(HTTP 412\): its key, plan or billing/);
    expect(vendor.calls).toHaveLength(1);
    expect((await rerankCandidates(deps(reranker), 'another query', candidates(3))).ok).toBe(false);
    expect(vendor.calls).toHaveLength(1);
    vendor.set('ok');
    const other = await rerankCandidates(
      deps(reranker, { keyFingerprint: keyFingerprint('fw-other') }),
      'k',
      candidates(3),
    );
    expect(other.ok).toBe(true);
    clock += ACCOUNT_REFUSED_COOLDOWN_MS + 1;
    expect((await rerankCandidates(deps(reranker), 'another query', candidates(3))).ok).toBe(true);

    // The embedder's 412 pauses the same key for the reranker, and the next knowledgeAI says so.
    resetKnowledgeCooldowns();
    clock = Date.now();
    vendor.set('412');
    const env = {
      NODE_ENV: 'test',
      MEMORY_EMBEDDINGS_URL: 'https://api.fireworks.ai/inference/v1',
      MEMORY_EMBEDDINGS_KEY: 'fw-0000000000',
    };
    const scope = { orgId: LOCAL_ORG_ID, projectId: null, userId: LOCAL_USER_ID };
    const ai = await knowledgeAI(t.built.services, scope, { env, fetch: vendor.fn });
    await expect(ai.embedder?.embed(['x'])).rejects.toThrow(/412/);
    const calls = vendor.calls.length;
    await expect(ai.embedder?.embed(['y'])).rejects.toThrow(/refused the account/);
    expect(vendor.calls).toHaveLength(calls);
    expect((await knowledgeAI(t.built.services, scope, { env, fetch: vendor.fn })).embedderNote).toMatch(
      /refused the account \(HTTP 412\)/,
    );
    vendor.set('ok');
    expect(noteOf(await rerankCandidates(deps(reranker), 'paused by embed', candidates(3)))).toMatch(/refused/);
    expect(vendor.calls).toHaveLength(calls);

    // A hung vendor: the stage's deadline answers long before the adapter's own timeout; twice, then a pause.
    resetKnowledgeCooldowns();
    vendor.set('hang');
    const slow = fw(vendor, { timeoutMs: 30_000 });
    const started = performance.now();
    const hung = await rerankCandidates(deps(slow, { deadlineMs: 80 }), 'slow', candidates(120));
    expect(performance.now() - started).toBeLessThan(2_000);
    expect(noteOf(hung)).toMatch(/did not answer in time/);
    await rerankCandidates(deps(slow, { deadlineMs: 80 }), 'slow 2', candidates(3));
    const sentBefore = vendor.calls.length;
    const paused = await rerankCandidates(deps(slow, { deadlineMs: 80 }), 'slow 3', candidates(3));
    expect(noteOf(paused)).toMatch(/paused for a minute/);
    expect(vendor.calls).toHaveLength(sentBefore);
  });

  it('12. a destination is named by its host: MEMORY_EMBEDDINGS_URL at Fireworks is governed as fireworks', async () => {
    expect(vendorOfUrl('https://api.fireworks.ai/inference/v1')).toBe('fireworks');
    expect(vendorOfUrl('https://api.openai.com/v1')).toBe('openai');
    expect(vendorOfUrl('http://127.0.0.1:8080/v1')).toBe('local');
    expect(vendorOfUrl('https://embeddings.example.com/v1')).toBe('embeddings.example.com');
    const vendor = fireworks();
    await block('org', LOCAL_ORG_ID, ['fireworks']);
    const ai = await knowledgeAI(
      t.built.services,
      { orgId: LOCAL_ORG_ID, projectId: null, userId: LOCAL_USER_ID },
      {
        env: {
          NODE_ENV: 'test',
          MEMORY_EMBEDDINGS_URL: 'https://api.fireworks.ai/inference/v1',
          MEMORY_EMBEDDINGS_KEY: 'fw-0000000000',
        },
        fetch: vendor.fn,
      },
    );
    await expect(ai.embedder?.embed(['x'])).rejects.toThrow(/fireworks/);
    expect(vendor.calls).toHaveLength(0);
    expect(await trailRows()).toMatchObject([{ outcome: 'blocked', destination: 'fireworks' }]);
  });

  it("13. inside a route's transaction the stage runs on that handle and answers", async () => {
    const response = await t.request('POST', '/v1/ai-accounts', {
      body: { label: 'Tx Fireworks', vendor: 'fireworks', scope: 'person', secret: 'fw-transaction-0123456789' },
    });
    expect(response.statusCode, response.body).toBe(200);
    const vendor = fireworks();
    let timer: NodeJS.Timeout | undefined;
    const out = await Promise.race([
      t.handle.db.transaction().execute(async (trx) => {
        const scope = { orgId: LOCAL_ORG_ID, projectId: null, userId: LOCAL_USER_ID, db: trx };
        const stage = await rerankStageFor(t.built.services, scope, { fetch: vendor.fn });
        return stage?.rerank({ query: 'tx', candidates: candidates(3), signal: new AbortController().signal });
      }),
      new Promise<'hung'>((resolve) => {
        timer = setTimeout(() => {
          resolve('hung');
        }, 5_000);
      }),
    ]);
    clearTimeout(timer);
    expect(out).not.toBe('hung');
    expect((out as RerankOutcome | undefined)?.ok).toBe(true);
  });

  it('14. more than 150 candidates are refused in words, never cut', async () => {
    const vendor = fireworks();
    const out = await rerankCandidates(deps(fw(vendor)), 'q', candidates(151));
    expect(noteOf(out)).toMatch(/asked to rerank 151 passages, more than the 150/);
    expect(vendor.calls).toHaveLength(0);
  });
});
