/**
 * The spend limits (./check.ts, ./service.ts, ../accounts/billing.ts) on the engine's real database through the real
 * routes and the real billing router, with a stand-in vendor that counts its calls:
 *
 *   §1  a reached Stop project limit parks the work (`ParkedError('spend-limit')` with the banner's detail) and the
 *       vendor gets NO call; GET /v1/spend/parked answers that detail for the session. Negative control: the same
 *       limit switched off lets the call through and the session is parked on nothing. Resume lets work through
 *       until the window ends; the next window counts afresh
 *   §2  the warning share writes ONE event (and one notice) per window, however many calls cross it, and again in the
 *       next window; a reached `warn` limit lets calls through
 *   §3  a Downgrade limit on the auto reviewer: nothing is sent, the reviewer answers "skipped: limit reached" and the
 *       action goes to the person
 *   §4  the router's calls are filed under `router`; a reached router limit routes on the ladder's default entry
 *       with no router call
 *   §5  a model's limit moves the call to the chain's next model
 *   §6  a token limit counts unpriced calls, a dollar limit does not and says how many it could not count; the
 *       equivalent switch decides whether a subscription's cost counts
 *   §7  running totals equal a fresh SUM after inserts (both ledger writers) and after the 30 s re-read; a row written
 *       past the listener shows only after the re-read (the cache is real)
 *   §8  cache tokens from the vendor's usage land on the ledger row and are priced
 *   §9  the folded limits: an account limit IS ai_accounts.budget_*, the app's monthly stop IS the AI policy ceiling
 *   §10 who may change what: an organisation manager any limit, a project's owner that project's only
 *
 * Postgres is not here: the engine is SQLite only since L.13 (the hosted dialect lives on `archive/server-mode`).
 */
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { catalogueOf, costOf, DEFAULT_LADDER } from '@cuckcode/model-routing';
import type { AgentSession, LedgerContext } from '@cuckcode/agent-runtime';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  AiAccount,
  AiPolicyView,
  CodeProject,
  SpendLimit,
  SpendLimitList,
  SpendLimitPark,
} from '../../../src/api/contract/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import type { ModelEvent, ModelProvider } from '../../core/llm/types.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { localPrincipal, LOCAL_ORG_ID, LOCAL_USER_ID } from '../auth/local.ts';
import { billedStream, ParkedError, type BilledEvent, type BillingDeps } from '../accounts/billing.ts';
import { sealingKey } from '../accounts/context.ts';
import type { Actor } from '../accounts/service.ts';
import { ledgerCosts } from '../engines/ledger.ts';
import { insertLedgerRow, ledgerDb, spendLedgerDb } from '../ledger/repo.ts';
import { routeMainTurn } from '../sessions/main-route.ts';
import { pinnedRequest, reviewerFor, tenantModelPort } from '../sessions/hosting.ts';
import { mayChangeLimit } from './service.ts';
import { spendLimitDb } from './repo.ts';
import { RE_READ_MS, sumOf, totalsFor, type WindowTotals } from './totals.ts';

const KEY = 'sk-ant-api03-spend-limits-proof-key-xxxxxxxxxxxxxxxxxx';
const DAY = 86_400_000;

describe('the spend limits (local mode, SQLite)', () => {
  let t: TestServer;
  let root: string;
  let account: AiAccount;
  let principal: Principal;
  /** Every vendor call, by the model it asked for. */
  const vendorCalls: string[] = [];
  /** What the stand-in vendor answers. */
  let answer = 'hello';
  let usage: { inputTokens: number; outputTokens: number; cacheReadTokens?: number; cacheWriteTokens?: number } = {
    inputTokens: 10,
    outputTokens: 1,
  };
  const actor: Actor = { userId: LOCAL_USER_ID, orgId: LOCAL_ORG_ID, manager: true, roleId: 'owner' };

  const providerFor: NonNullable<BillingDeps['providerFor']> = () => {
    const provider: ModelProvider = {
      id: 'stand-in',
      // eslint-disable-next-line @typescript-eslint/require-await -- an async generator is the stream's shape
      async *stream(request): AsyncGenerator<ModelEvent> {
        vendorCalls.push(request.model);
        yield { type: 'text', text: answer };
        yield { type: 'usage', ...usage };
        yield { type: 'done', reason: 'stop' };
      },
    };
    return Promise.resolve(provider) as never;
  };

  const app = () => ({ db: t.handle.db, key: sealingKey(t.built.services), now: () => t.now() });

  interface Call {
    readonly role?: 'coder' | 'reviewer' | 'fast' | 'summariser';
    readonly featureKey?: string | null;
    readonly projectId?: string | null;
    readonly context?: LedgerContext | null;
  }

  /** One billed call: its failure (null when it was answered) and its `billed` event. */
  async function call(options: Call = {}): Promise<{
    failure: unknown;
    billed: Extract<BilledEvent, { type: 'billed' }> | null;
  }> {
    let failure: unknown = null;
    let billed: Extract<BilledEvent, { type: 'billed' }> | null = null;
    try {
      const stream = billedStream(
        { env: { db: t.handle.db, key: sealingKey(t.built.services), now: () => t.now() }, actor, providerFor },
        {
          role: options.role ?? 'coder',
          featureKey: options.featureKey === undefined ? 'agent' : options.featureKey,
          projectId: options.projectId === undefined ? null : options.projectId,
          messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
          maxOutputTokens: 10,
          context: options.context ?? null,
          signal: new AbortController().signal,
        },
      );
      for await (const event of stream) if (event.type === 'billed') billed = event;
    } catch (caught) {
      failure = caught;
    }
    return { failure, billed };
  }

  const create = async (body: Record<string, unknown>): Promise<SpendLimit> => {
    const response = await t.request('POST', '/v1/spend/limits', { body });
    expect(response.statusCode, response.body).toBe(200);
    return response.json<SpendLimit>();
  };
  const patch = async (id: string, body: Record<string, unknown>): Promise<SpendLimit> => {
    const response = await t.request('PATCH', `/v1/spend/limits/${encodeURIComponent(id)}`, { body });
    expect(response.statusCode, response.body).toBe(200);
    return response.json<SpendLimit>();
  };
  const remove = async (id: string): Promise<void> => {
    const response = await t.request('DELETE', `/v1/spend/limits/${encodeURIComponent(id)}`);
    expect(response.statusCode, response.body).toBe(200);
  };
  const list = async (): Promise<SpendLimitList> => {
    const response = await t.request('GET', '/v1/spend/limits');
    expect(response.statusCode, response.body).toBe(200);
    return response.json<SpendLimitList>();
  };
  const progressOf = async (id: string) => {
    const found = (await list()).limits.find((entry) => entry.limit.id === id);
    if (found === undefined) throw new Error(`no limit ${id} in the list`);
    return found.progress;
  };
  const parked = async (session: string): Promise<SpendLimitPark | null> => {
    const response = await t.request('GET', `/v1/spend/parked?session=${session}`);
    expect(response.statusCode, response.body).toBe(200);
    return response.json<SpendLimitPark | null>();
  };
  const newProject = async (name: string): Promise<string> => {
    const response = await t.request('POST', '/v1/code/projects', {
      token: t.local.accessToken,
      body: { name, source: { kind: 'empty' } },
    });
    expect(response.statusCode, response.body).toBe(200);
    return response.json<CodeProject>().id;
  };
  const sessionContext = (projectId: string, sessionId: string): LedgerContext => ({
    kind: 'session',
    projectId,
    sessionId,
  });

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'spend-limits-root-'));
    t = await testServer({ PROJECTS_ROOT: root });
    const created = await t.request('POST', '/v1/ai-accounts', {
      body: { label: 'App default', vendor: 'anthropic', scope: 'person', secret: KEY },
    });
    expect(created.statusCode, created.body).toBe(200);
    account = created.json<AiAccount>();
    const pool = await t.request('PUT', '/v1/ai-pools', {
      body: { level: 'person', ownerId: LOCAL_USER_ID, accountIds: [account.id], borrowFrom: null },
    });
    expect(pool.statusCode, pool.body).toBe(200);
    principal = await localPrincipal(t.handle.db, t.now());
  });
  afterAll(async () => {
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  it('§1 a reached Stop project limit parks the work with no vendor call; off lets it through; Resume too', async () => {
    const projectId = await newProject('Web app');
    const session = `s-${randomUUID()}`;
    const limit = await create({ scopeKind: 'project', scopeId: projectId, amountTokens: 5, window: 'week' });
    expect(limit).toMatchObject({ action: 'stop', source: 'limit', enabled: true, warnPct: 80 });

    // Under the limit: the call runs (11 tokens), which reaches it.
    expect((await call({ projectId })).failure).toBeNull();
    const before = vendorCalls.length;
    const refused = await call({ projectId, context: sessionContext(projectId, session) });
    expect(refused.failure).toBeInstanceOf(ParkedError);
    const error = refused.failure as ParkedError;
    expect(error.why).toBe('spend-limit');
    expect(error.message).toContain('Paused: project Web app limit reached (11 of 5 tokens this week)');
    expect(error.spendLimit).toMatchObject({
      limitId: limit.id,
      scopeLabel: 'Web app',
      spent: 11,
      amount: 5,
      unit: 'tokens',
      window: 'week',
    });
    expect(error.until).toBe(error.spendLimit?.resetsAt);
    expect(vendorCalls.length).toBe(before);
    // The session's banner reads the same detail.
    expect(await parked(session)).toEqual(error.spendLimit);
    expect((await progressOf(limit.id)).state).toBe('reached');
    // Another project is not held by it.
    expect((await call({ projectId: await newProject('Other') })).failure).toBeNull();

    // Negative control: the same limit switched off counts nothing and stops nothing.
    await patch(limit.id, { enabled: false });
    expect((await call({ projectId, context: sessionContext(projectId, session) })).failure).toBeNull();
    expect(vendorCalls.length).toBe(before + 2);
    expect(await parked(session)).toBeNull();

    // On again: parked again. Resume lets work through until the window ends.
    await patch(limit.id, { enabled: true });
    expect((await call({ projectId, context: sessionContext(projectId, session) })).failure).toBeInstanceOf(
      ParkedError,
    );
    const resumed = await t.request('POST', `/v1/spend/limits/${limit.id}/resume`);
    expect(resumed.statusCode, resumed.body).toBe(200);
    const after = resumed.json<SpendLimit>();
    expect(after.resumeUntil).toBe((await progressOf(limit.id)).resetsAt);
    expect((await progressOf(limit.id)).state).toBe('resumed');
    expect((await call({ projectId, context: sessionContext(projectId, session) })).failure).toBeNull();
    expect(await parked(session)).toBeNull();
    // The next window counts afresh: resumed no more, and nothing spent in it yet.
    t.advance(8 * DAY);
    expect(await progressOf(limit.id)).toMatchObject({ state: 'ok', spentTokens: 0 });
    await remove(limit.id);
  });

  it('§2 the warning is written once per window, however many calls cross it; a reached warn limit only warns', async () => {
    const limit = await create({
      scopeKind: 'system',
      scopeId: 'chat',
      amountTokens: 100,
      window: 'day',
      warnPct: 50,
      action: 'warn',
    });
    const warned = async (kind: 'warned' | 'reached') =>
      spendLimitDb(t.handle.db)
        .selectFrom('spend_limit_events')
        .select('window_start')
        .where('limit_id', '=', limit.id)
        .where('kind', '=', kind)
        .execute();
    for (let i = 0; i < 12; i += 1) expect((await call({ featureKey: 'chat' })).failure).toBeNull();
    // 12 calls of 11 tokens: past 50% at the fifth, past 100% at the tenth; every call ran (a warn limit stops none).
    expect(await warned('warned')).toHaveLength(1);
    expect(await warned('reached')).toHaveLength(1);
    const notices = await t.request('GET', '/v1/notifications?limit=50');
    const titles = notices.json<{ data: { title: string }[] }>().data.map((item) => item.title);
    expect(titles.filter((title) => title.includes('chat spend limit is at 50%'))).toHaveLength(1);
    // The next day is a new window: crossing again writes again.
    t.advance(DAY);
    // Five calls reach 55 tokens; the sixth call's check is the one that sees 50% passed.
    for (let i = 0; i < 5; i += 1) await call({ featureKey: 'chat' });
    expect(await warned('warned')).toHaveLength(1);
    await call({ featureKey: 'chat' });
    const windows = (await warned('warned')).map((row) => row.window_start.toISOString());
    expect(windows).toHaveLength(2);
    expect(new Set(windows).size).toBe(2);
    await remove(limit.id);
  });

  it('§3 a Downgrade limit on the auto reviewer sends nothing and hands the action to the person', async () => {
    const projectId = await newProject('Reviewed');
    const limit = await create({ scopeKind: 'system', scopeId: 'auto-reviewer', amountTokens: 1, window: 'day' });
    expect(limit.action).toBe('downgrade');
    const reviewer = reviewerFor(tenantModelPort(t.built.services, principal, { providerFor }));
    const session: AgentSession = {
      id: `s-${randomUUID()}`,
      projectId,
      profile: 'code',
      mode: 'auto',
      parentId: null,
      subagent: null,
      title: 'review me',
      status: 'idle',
      ledger: { kind: 'session', projectId, sessionId: 'x' },
      createdAt: 0,
      updatedAt: 0,
    };
    const review = () =>
      reviewer.review(
        {
          session,
          task: 'edit the readme',
          recent: [],
          action: {
            sessionId: session.id,
            tool: 'write_file',
            effect: 'edit',
            target: 'README.md',
            sessionRule: null,
          },
          ledger: { kind: 'reviewerCheck', projectId, sessionId: session.id, checkId: randomUUID() },
        },
        new AbortController().signal,
      );
    answer = '{"verdict":"allow"}';
    // Under the limit: the reviewer's model answers (and its 11 tokens reach the limit).
    expect(await review()).toEqual({ verdict: 'allow' });
    const before = vendorCalls.length;
    const verdict = await review();
    answer = 'hello';
    expect(verdict.verdict).toBe('escalate');
    expect(verdict.verdict === 'escalate' ? verdict.reason : '').toMatch(/^skipped: limit reached \(auto-reviewer: /);
    expect(vendorCalls.length).toBe(before);
    // The reviewer's calls are filed as the auto reviewer's.
    const rows = await ledgerDb(t.handle.db)
      .selectFrom('ai_ledger')
      .select(['feature', 'outcome', 'error_code'])
      .where('project_id', '=', projectId)
      .orderBy('created_at')
      .execute();
    // The answer has no error code; the limit's refusal says why it did not answer (ledger 0004's `error_code`).
    expect(rows).toEqual([
      { feature: 'reviewer', outcome: 'ok', error_code: null },
      { feature: 'reviewer', outcome: 'parked', error_code: 'spend-limit' },
    ]);
    await remove(limit.id);
  });

  it('§4 router calls are filed under `router`; a reached router limit routes on the default entry with no call', async () => {
    const projectId = await newProject('Routed');
    const session: AgentSession = {
      id: `s-${randomUUID()}`,
      projectId,
      profile: 'code',
      mode: 'auto',
      parentId: null,
      subagent: null,
      title: 'route me',
      status: 'idle',
      ledger: { kind: 'session', projectId, sessionId: `s-${randomUUID()}` },
      createdAt: 0,
      updatedAt: 0,
    };
    // The pinned request of a router call carries the router's feature key (and still bills as `fast`).
    const routerRequest = {
      ledger: session.ledger,
      tier: { tier: 'fast' as const, reason: 'ladder router' },
      modelId: null,
      system: '',
      messages: [],
      tools: [],
      signal: new AbortController().signal,
    };
    const base = { role: 'coder' as const, featureKey: 'agent', projectId, messages: [], maxOutputTokens: 1 };
    expect(pinnedRequest(routerRequest, { ...base, signal: routerRequest.signal })).toMatchObject({
      role: 'fast',
      featureKey: 'router',
    });

    const route = () =>
      routeMainTurn(t.built.services, {
        session,
        content: 'fix the login bug',
        choice: {},
        config: { ladder: DEFAULT_LADDER, mode: 'on', catalogue: catalogueOf() },
        model: tenantModelPort(t.built.services, principal, { providerFor }),
        supervisorModel: null,
        signal: new AbortController().signal,
      });
    const routerRows = () =>
      ledgerDb(t.handle.db)
        .selectFrom('ai_ledger')
        .select(['feature', 'role', 'outcome'])
        .where('project_id', '=', projectId)
        .execute();

    const before = vendorCalls.length;
    await route();
    expect(vendorCalls.length).toBe(before + 1);
    expect(await routerRows()).toEqual([{ feature: 'router', role: 'fast', outcome: 'ok' }]);

    const limit = await create({ scopeKind: 'system', scopeId: 'router', amountTokens: 1, window: 'day' });
    expect(limit.action).toBe('downgrade');
    const routed = await route();
    expect(vendorCalls.length).toBe(before + 1);
    // The ladder's default entry (the rules' pick), as for any router that did not answer.
    expect(routed.assignment).toMatchObject({ source: 'rule' });
    expect(routed.choice.modelId).toBe(routed.assignment?.modelId);
    expect((await routerRows()).map((row) => row.outcome)).toEqual(['ok', 'parked']);
    await remove(limit.id);
  });

  it('§5 a reached model limit moves the call to the next model of the chain', async () => {
    const first = await call({ role: 'reviewer', featureKey: null });
    expect(first.failure).toBeNull();
    const used = first.billed?.modelId ?? '';
    expect(used).not.toBe('');
    const limit = await create({ scopeKind: 'model', scopeId: used, amountTokens: 1, window: 'day' });
    expect(limit.action).toBe('downgrade');
    const next = await call({ role: 'reviewer', featureKey: null });
    expect(next.failure).toBeNull();
    expect(next.billed?.modelId).not.toBe(used);
    expect(next.billed?.hops.find((entry) => entry.modelId === used)).toMatchObject({
      trigger: 'blocked',
      detail: `spend limit: ${used}`,
    });
    // Negative control: off, the first model serves again.
    await patch(limit.id, { enabled: false });
    expect((await call({ role: 'reviewer', featureKey: null })).billed?.modelId).toBe(used);
    await remove(limit.id);
  });

  it('§6 a token limit counts unpriced calls, a dollar limit names them; the equivalent switch counts a subscription', async () => {
    const projectId = await newProject('Unpriced');
    const unpriced = {
      id: randomUUID(),
      orgId: LOCAL_ORG_ID,
      userId: LOCAL_USER_ID,
      projectId,
      role: 'coder' as const,
      feature: 'agent',
      outcome: 'ok' as const,
      accountId: null,
      accountLabel: null,
      modelId: 'local/unpriced',
      tier: null,
      reason: null,
      hops: [],
      inputTokens: 900,
      outputTokens: 100,
      costUsd: null,
      costGap: 'no price for local/unpriced',
      at: t.now(),
    };
    const tokens = await create({ scopeKind: 'project', scopeId: projectId, amountTokens: 2000, window: 'day' });
    const dollars = await create({ scopeKind: 'project', scopeId: projectId, amountUsd: 1, window: 'day' });
    await insertLedgerRow(t.handle.db, unpriced);
    expect(await progressOf(tokens.id)).toMatchObject({ spentTokens: 1000, pct: 50, unpricedCalls: 1 });
    expect(await progressOf(dollars.id)).toMatchObject({
      spentUsd: 0,
      pct: 0,
      unpricedCalls: 1,
      unpricedTokens: 1000,
      state: 'ok',
    });

    // A subscription's $0.60 (the engine's equivalent, not billed) counts only with the switch on.
    await ledgerCosts(t.handle.db, {
      orgId: LOCAL_ORG_ID,
      userId: LOCAL_USER_ID,
      projectId,
      accountLabel: null,
      context: { kind: 'project', projectId },
      now: () => t.now(),
    }).record({
      engine: 'claude-code',
      accountId: null,
      modelId: 'anthropic/claude-sonnet-5-5',
      costUsd: 0.6,
      inputTokens: 10,
      outputTokens: 10,
      billed: false,
    });
    expect((await progressOf(dollars.id)).spentUsd).toBe(0);
    await patch(dollars.id, { includeEquivalent: true });
    expect(await progressOf(dollars.id)).toMatchObject({ spentUsd: 0.6, pct: 60 });
    await remove(tokens.id);
    await remove(dollars.id);
  });

  /** Two totals equal (money to the cent's millionth: SQL and JavaScript add floats in different orders). */
  const expectSame = (a: WindowTotals, b: WindowTotals): void => {
    expect(a.billedUsd).toBeCloseTo(b.billedUsd, 8);
    expect(a.equivalentUsd).toBeCloseTo(b.equivalentUsd, 8);
    expect({ ...a, billedUsd: 0, equivalentUsd: 0 }).toEqual({ ...b, billedUsd: 0, equivalentUsd: 0 });
  };

  it('§7 running totals equal a fresh SUM after inserts and after the 30 s re-read', async () => {
    const projectId = await newProject('Totals');
    const limit = await create({ scopeKind: 'project', scopeId: projectId, amountUsd: 100, window: 'week' });
    const scope = { orgId: LOCAL_ORG_ID, scopeKind: 'project' as const, scopeId: projectId, window: 'week' as const };
    const fresh = async () => {
      const now = t.now();
      const from = new Date(Date.parse((await progressOf(limit.id)).windowStart));
      return sumOf(t.handle.db, scope, from, new Date(now.getTime() + 8 * DAY));
    };
    await totalsFor(app(), limit.id, scope);
    // Both writers announce their rows: billing's router (here through insertLedgerRow) and the engines' sink.
    for (const costUsd of [0.25, 0.5, null]) {
      await insertLedgerRow(t.handle.db, {
        id: randomUUID(),
        orgId: LOCAL_ORG_ID,
        userId: LOCAL_USER_ID,
        projectId,
        role: 'coder',
        feature: 'agent',
        outcome: 'ok',
        accountId: null,
        accountLabel: null,
        modelId: 'anthropic/claude-sonnet-5-5',
        tier: null,
        reason: null,
        hops: [],
        inputTokens: 100,
        outputTokens: 20,
        costUsd,
        costGap: costUsd === null ? 'no price' : null,
        at: t.now(),
      });
    }
    expect((await call({ projectId })).failure).toBeNull();
    const cached = await totalsFor(app(), limit.id, scope);
    expectSame(cached, await fresh());
    expect(cached.billedUsd).toBeGreaterThan(0.75);

    // A row written past the listener (straight into the table) shows only once the total is read again.
    await spendLedgerDb(t.handle.db)
      .insertInto('ai_ledger')
      .values({
        id: randomUUID(),
        org_id: LOCAL_ORG_ID,
        user_id: LOCAL_USER_ID,
        project_id: projectId,
        account_id: null,
        account_label: null,
        model_id: 'anthropic/claude-sonnet-5-5',
        role: 'coder',
        tier: null,
        feature: 'agent',
        outcome: 'ok',
        input_tokens: 5,
        output_tokens: 5,
        cache_read_tokens: 0,
        cache_write_tokens: 0,
        cost_usd: '2',
        cost_gap: null,
        pool_level: null,
        pool_owner_id: null,
        pool_position: null,
        hops: '[]',
        created_at: t.now(),
        context: null,
        context_kind: null,
        session_id: null,
        task_id: null,
        reported_by: null,
        billed: true,
      })
      .execute();
    expect((await totalsFor(app(), limit.id, scope)).billedUsd).toBeCloseTo(cached.billedUsd, 8);
    t.advance(RE_READ_MS + 1000);
    const reread = await totalsFor(app(), limit.id, scope);
    expectSame(reread, await fresh());
    expect(reread.billedUsd).toBeCloseTo(cached.billedUsd + 2, 8);
    await remove(limit.id);
  });

  it('§8 cache tokens from the vendor’s usage are recorded on the row and priced', async () => {
    const projectId = await newProject('Cached');
    usage = { inputTokens: 10, outputTokens: 2, cacheReadTokens: 400, cacheWriteTokens: 70 };
    const done = await call({ projectId });
    usage = { inputTokens: 10, outputTokens: 1 };
    expect(done.failure).toBeNull();
    const row = await ledgerDb(t.handle.db)
      .selectFrom('ai_ledger')
      .select(['cache_read_tokens', 'cache_write_tokens', 'cost_usd', 'model_id'])
      .where('project_id', '=', projectId)
      .executeTakeFirstOrThrow();
    expect(row).toMatchObject({ cache_read_tokens: 400, cache_write_tokens: 70 });
    const model = catalogueOf().get(row.model_id ?? '');
    if (model === undefined) throw new Error('the model is not in the catalogue');
    const priced = costOf(model, { inputTokens: 10, outputTokens: 2, cacheReadTokens: 400, cacheWriteTokens: 70 });
    expect(Number(row.cost_usd)).toBeCloseTo(priced ?? -1, 10);
    expect(priced).toBeGreaterThan(costOf(model, { inputTokens: 10, outputTokens: 2 }) ?? 0);
  });

  it('§9 the folded limits: an account limit is its budget, the app’s monthly stop is the AI policy ceiling', async () => {
    const budgetOf = () =>
      t.handle.db
        .$extendTables<{ ai_accounts: { id: string; budget_limit: string | null; budget_window: string | null } }>()
        .selectFrom('ai_accounts')
        .select(['budget_limit', 'budget_window'])
        .where('id', '=', account.id)
        .executeTakeFirstOrThrow()
        .then((row) => ({
          budget_limit: row.budget_limit === null ? null : Number(row.budget_limit),
          budget_window: row.budget_window,
        }));
    const folded = await create({ scopeKind: 'account', scopeId: account.id, amountUsd: 50, window: 'week' });
    expect(folded).toMatchObject({ id: `account-budget:${account.id}`, source: 'account-budget', amountUsd: 50 });
    expect(await budgetOf()).toEqual({ budget_limit: 50, budget_window: 'week' });
    expect((await list()).limits.map((entry) => entry.limit.id)).toContain(folded.id);
    await patch(folded.id, { amountUsd: 60, window: 'month' });
    expect(await budgetOf()).toEqual({ budget_limit: 60, budget_window: 'month' });
    // A token amount is not a budget: refused, and the budget is untouched.
    const tokens = await t.request('PATCH', `/v1/spend/limits/${encodeURIComponent(folded.id)}`, {
      body: { amountUsd: null, amountTokens: 10 },
    });
    expect(tokens.statusCode).toBe(400);
    await remove(folded.id);
    expect(await budgetOf()).toEqual({ budget_limit: null, budget_window: null });

    const ceiling = () => t.request('GET', '/v1/governance/ai-policy').then((r) => r.json<AiPolicyView>());
    const policy = await create({ scopeKind: 'app', scopeId: null, amountUsd: 500, window: 'month' });
    expect(policy).toMatchObject({ id: 'app-policy', source: 'app-policy', action: 'stop', includeEquivalent: true });
    expect((await ceiling()).policy.monthlyUsdCeiling).toBe(500);
    await patch('app-policy', { amountUsd: 600 });
    expect((await ceiling()).policy.monthlyUsdCeiling).toBe(600);
    // An app limit of another shape is a limit of its own, beside the ceiling.
    const daily = await create({ scopeKind: 'app', scopeId: null, amountTokens: 1_000_000_000, window: 'day' });
    expect(daily.source).toBe('limit');
    await remove(daily.id);
    await remove('app-policy');
    expect((await ceiling()).policy.monthlyUsdCeiling).toBeNull();
  });

  it('§10 an organisation manager changes any limit, a project owner only that project’s', () => {
    const person = (userId: string, permissions: readonly string[]): Principal => ({
      userId,
      sessionId: 's',
      email: 'p@example.test',
      displayName: 'P',
      emailVerified: true,
      reauthAt: new Date(0),
      org: { id: randomUUID(), roleId: 'member', permissions: new Set(permissions) },
    });
    const owner = person(randomUUID(), []);
    const manager = person(randomUUID(), ['org.manage']);
    const own = { scope: 'personal' as const, ownerId: owner.userId, orgId: null };
    const theirs = { scope: 'personal' as const, ownerId: randomUUID(), orgId: null };
    expect(mayChangeLimit(owner, { scopeKind: 'project' }, own)).toBe(true);
    expect(mayChangeLimit(owner, { scopeKind: 'project' }, theirs)).toBe(false);
    expect(mayChangeLimit(owner, { scopeKind: 'app' }, null)).toBe(false);
    expect(mayChangeLimit(owner, { scopeKind: 'system' }, null)).toBe(false);
    for (const scopeKind of ['app', 'project', 'system', 'model', 'account'] as const)
      expect(mayChangeLimit(manager, { scopeKind }, theirs)).toBe(true);
    // The one person of local mode changes all of them.
    expect(mayChangeLimit(principal, { scopeKind: 'app' }, theirs)).toBe(true);
  });
});
