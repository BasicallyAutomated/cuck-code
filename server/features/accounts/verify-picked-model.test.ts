/**
 * verify-picked-model (2026-11-25). apphost that day: the pick
 * was Qwen (local), its account was held, and the replies ran on GLM 5.3.
 *
 * The billing router against the real server and database, with a stand-in vendor per account key that records every
 * call it gets. "buildbox local models" serves Qwen on a LAN-shaped base; a Fireworks account serves GLM 5.3 (the chain's
 * next standard model).
 *
 *  - a person-picked Qwen whose account is held ends with `PickedModelError`, says why in plain words, and NOTHING is
 *    called (no other model, no other account);
 *  - rate limited, it is tried once more on the same account after a short wait, then ends (no other model);
 *  - a 429 then an answer: the retry answers on Qwen;
 *  - on two accounts that serve it, the second answers when the first is held (the same model is fine);
 *  - a server that does not answer is named by its address;
 *  - no pick (no model): the chain's fallbacks run as before, and GLM answers;
 *  - negative control: the same pinned call WITHOUT `personPicked` (the old router) answers on GLM.
 */
import { catalogueOf } from '@cuckcode/model-routing';
import type { ModelRequest } from '@cuckcode/agent-runtime';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AiAccount } from '../../../src/api/contract/index.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID } from '../auth/local.ts';
import { ProviderError, type ModelEvent, type ModelProvider } from '../../core/llm/types.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { withLedgerReply, type LedgerReplyScope } from '../ledger/reply-scope.ts';
import { LADDER_ROUTER_REASON } from '@cuckcode/agent-runtime/subagents';
import { helperOnPick, personPicked, pinnedRequest } from '../sessions/hosting.ts';
import { catalogue } from '../models/service.ts';
import { apiCallable, NO_API_ACCOUNT } from './api-callable.ts';
import { localPrincipal } from '../auth/local.ts';
import { ladderConfigFor } from '../sessions/ladder.ts';
import { billedStream, markLimited, type BilledEvent, type BilledRequest, type BillingDeps } from './billing.ts';
import { sealingKey } from './context.ts';
import { keyHoldUntil } from './key-check.ts';
import { PickedModelError } from './picked-model.ts';
import type { AccountsEnv, Actor } from './service.ts';

const QWEN = 'openai/qwen3.8-27b';
const GLM = 'fireworks/glm-5p3';
const BASE = 'http://10.20.12.141:8000/v1';
const keyOf = (name: string): string => `llg-${name}-${'k'.repeat(40)}`;
const FIREWORKS_KEY = `fw_${'f'.repeat(40)}`;

type Step = 'ok' | '429' | 'down';

describe('verify-picked-model', () => {
  let t: TestServer;
  const actor: Actor = { userId: LOCAL_USER_ID, orgId: LOCAL_ORG_ID, manager: true, roleId: 'owner' };
  /** Every call any stand-in got: `<key name>:<vendor model>`. */
  const calls: string[] = [];
  /** What each key's calls do, in order ('ok' once its script runs out). */
  const scripts = new Map<string, Step[]>();
  const waits: number[] = [];

  const providerFor: NonNullable<BillingDeps['providerFor']> = (options) => {
    const key = options.secret?.reveal() ?? '';
    const name = key === FIREWORKS_KEY ? 'fireworks' : (key.split('-')[1] ?? 'unknown');
    const provider: ModelProvider = {
      id: 'stand-in',
      // eslint-disable-next-line @typescript-eslint/require-await -- an async generator is the stream's shape
      async *stream(request): AsyncGenerator<ModelEvent> {
        calls.push(`${name}:${request.model}`);
        const step = scripts.get(name)?.shift() ?? 'ok';
        if (step === '429')
          throw new ProviderError('rate_limited', 'HTTP 429 slow down', {
            evidence: { status: 429, headers: { 'retry-after': '1' }, message: 'slow down' },
          });
        if (step === 'down') throw new ProviderError('unavailable', 'fetch failed: connect ECONNREFUSED');
        yield { type: 'text', text: 'hello' };
        yield { type: 'usage', inputTokens: 10, outputTokens: 2 };
        yield { type: 'done', reason: 'stop' };
      },
    };
    return Promise.resolve(provider) as never;
  };

  beforeAll(async () => {
    t = await testServer();
  });
  afterAll(async () => {
    await t.close();
  });

  const env = (): AccountsEnv => ({ db: t.handle.db, key: sealingKey(t.built.services), now: () => t.now() });
  const http = async <T>(method: string, url: string, body?: unknown): Promise<T> => {
    const response = await t.request(method, url, { token: '', ...(body === undefined ? {} : { body }) });
    expect(response.statusCode, response.body).toBe(200);
    return response.json<T>();
  };

  /** Qwen on one local account (or `qwenAccounts` of them), GLM 5.3 on Fireworks behind it, in a project's pool. */
  async function setup(qwenAccounts = 1): Promise<{ project: string; locals: AiAccount[] }> {
    const project = randomUUID();
    const locals: AiAccount[] = [];
    for (let at = 0; at < qwenAccounts; at += 1) {
      const name = `q${String(at)}${project.slice(0, 4)}`;
      scripts.set(name, []);
      locals.push(
        await http<AiAccount>('POST', '/v1/ai-accounts', {
          label: `buildbox local models ${name}`,
          vendor: 'local',
          scope: 'organization',
          secret: keyOf(name),
          baseUrl: BASE,
          serves: [QWEN],
        }),
      );
    }
    const fireworks = await http<AiAccount>('POST', '/v1/ai-accounts', {
      label: `Fireworks ${project.slice(0, 4)}`,
      vendor: 'fireworks',
      scope: 'organization',
      secret: FIREWORKS_KEY,
      serves: [GLM],
    });
    await http('PUT', '/v1/ai-pools', {
      level: 'project',
      ownerId: project,
      accountIds: [...locals.map((account) => account.id), fireworks.id],
      borrowFrom: null,
    });
    return { project, locals };
  }
  const nameOf = (account: AiAccount): string => account.label.split(' ').at(-1) ?? '';

  async function run(
    project: string,
    asked: Partial<BilledRequest>,
  ): Promise<{ events: BilledEvent[]; error: unknown; calls: string[] }> {
    const before = calls.length;
    const events: BilledEvent[] = [];
    let error: unknown = null;
    try {
      for await (const event of billedStream(
        {
          env: env(),
          actor,
          providerFor,
          catalogue: catalogueOf(),
          sleep: (ms) => {
            waits.push(ms);
            return Promise.resolve();
          },
        },
        {
          role: 'coder',
          projectId: project,
          messages: [{ role: 'user', content: [{ type: 'text', text: 'hello' }] }],
          maxOutputTokens: 100,
          signal: new AbortController().signal,
          ...asked,
        },
      ))
        events.push(event);
    } catch (caught) {
      error = caught;
    }
    return { events, error, calls: calls.slice(before) };
  }
  const billedOf = (events: readonly BilledEvent[]) => events.find((event) => event.type === 'billed');
  const hold = (account: AiAccount) => markLimited(env(), account.id, keyHoldUntil(BASE, t.now()), 'key-rejected');

  it('a picked Qwen whose account is held ends, says why, and calls nothing else', async () => {
    const { project, locals } = await setup();
    const [local] = locals as [AiAccount];
    await hold(local);
    const { events, error, calls: made } = await run(project, { model: QWEN, personPicked: true });
    expect(made).toEqual([]);
    expect(billedOf(events)).toBeUndefined();
    expect(error).toBeInstanceOf(PickedModelError);
    const failure = error as PickedModelError;
    expect(failure.reason).toBe('account-limited');
    expect(failure.message).toMatch(
      new RegExp(
        `^Qwen3\\.8 27B \\(local\\) couldn't answer: its account '${local.label}' was refused its key at ` +
          '\\d\\d:\\d\\d UTC \\(re-checking every 2 min\\)\\. Nothing else answered in its place\\. Pick another ' +
          'model and press Retry, or fix the account in Settings › AI accounts\\.$',
      ),
    );
  });

  it('negative control: the old router (no personPicked) answers the same pinned call on GLM 5.3', async () => {
    const { project, locals } = await setup();
    await hold(locals[0] as AiAccount);
    const { events, error, calls: made } = await run(project, { model: QWEN });
    expect(error).toBeNull();
    expect(billedOf(events)).toMatchObject({ modelId: GLM });
    expect(made).toEqual(['fireworks:accounts/fireworks/models/glm-5p3']);
  });

  it('rate limited: one more try on the same account after a short wait, then it ends (no other model)', async () => {
    const { project, locals } = await setup();
    const local = locals[0] as AiAccount;
    scripts.set(nameOf(local), ['429', '429']);
    const waited = waits.length;
    const { error, calls: made } = await run(project, { model: QWEN, personPicked: true });
    expect(made).toEqual([`${nameOf(local)}:qwen3.8-27b`, `${nameOf(local)}:qwen3.8-27b`]);
    expect(waits.slice(waited)).toHaveLength(1);
    expect(waits.at(-1)).toBeLessThanOrEqual(10_000);
    expect(error).toBeInstanceOf(PickedModelError);
    expect((error as PickedModelError).reason).toBe('rate-limited');
    expect((error as PickedModelError).message).toContain(
      `couldn't answer: its account '${local.label}' is rate limited (it was tried again once).`,
    );
  });

  it('a 429 and then an answer: the retry answers on the pick', async () => {
    const { project, locals } = await setup();
    const local = locals[0] as AiAccount;
    scripts.set(nameOf(local), ['429']);
    const { events, error, calls: made } = await run(project, { model: QWEN, personPicked: true });
    expect(error).toBeNull();
    expect(made).toEqual([`${nameOf(local)}:qwen3.8-27b`, `${nameOf(local)}:qwen3.8-27b`]);
    expect(billedOf(events)).toMatchObject({ modelId: QWEN });
  });

  it('on two accounts that serve it, the second answers when the first is held: the same model', async () => {
    const { project, locals } = await setup(2);
    const [first, second] = locals as [AiAccount, AiAccount];
    await hold(first);
    const { events, error, calls: made } = await run(project, { model: QWEN, personPicked: true });
    expect(error).toBeNull();
    expect(made).toEqual([`${nameOf(second)}:qwen3.8-27b`]);
    expect(billedOf(events)).toMatchObject({ modelId: QWEN });
    expect(events.find((event) => event.type === 'billing')).toMatchObject({ accountLabel: second.label });
  });

  it('a server that does not answer is named by its address, and nothing else is tried', async () => {
    const { project, locals } = await setup();
    const local = locals[0] as AiAccount;
    scripts.set(nameOf(local), ['down']);
    const { error, calls: made } = await run(project, { model: QWEN, personPicked: true });
    expect(made).toEqual([`${nameOf(local)}:qwen3.8-27b`]);
    expect((error as PickedModelError).reason).toBe('unreachable');
    expect((error as PickedModelError).message).toContain(
      "couldn't answer: the server at 10.20.12.141:8000 didn't answer.",
    );
  });

  it('no pick (no model named): the chain falls back across models as before', async () => {
    const { project, locals } = await setup();
    await hold(locals[0] as AiAccount);
    const { events, error } = await run(project, {});
    expect(error).toBeNull();
    expect(billedOf(events)).toMatchObject({ modelId: GLM });
  });

  it('a chain the person saved runs as written whatever the tier: a Fast-tier call (the supervisor) uses saved local Qwen', async () => {
    const { project } = await setup();
    const fastTier = 'fast' as const;
    // control first: with only the shipped Fast chain, the call never lands on the Standard-tier Qwen
    const before = await run(project, { role: 'fast', tier: fastTier });
    expect(billedOf(before.events)?.modelId).not.toBe(QWEN);
    await http('PUT', '/v1/models/chains', {
      role: 'fast',
      featureKey: null,
      entries: [
        { modelId: QWEN, requires: [], effort: 'low' },
        { modelId: GLM, requires: [], effort: null },
      ],
    });
    const { events, error } = await run(project, { role: 'fast', tier: fastTier });
    expect(error).toBeNull();
    expect(billedOf(events)).toMatchObject({ modelId: QWEN });
    await http('PUT', '/v1/models/chains', { role: 'fast', featureKey: null, entries: [] });
  });

  it("a pinned reply's helpers run on the pick too, and walk no chain (2026-11-27: one working model)", () => {
    const request: ModelRequest = {
      ledger: { kind: 'session', projectId: 'p', sessionId: 's' },
      tier: null,
      modelId: QWEN,
      system: '',
      messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
      tools: [],
      signal: new AbortController().signal,
    };
    const billed: BilledRequest = {
      role: 'coder',
      projectId: 'p',
      messages: [],
      maxOutputTokens: 1,
      signal: request.signal,
    };
    const compaction = { ...request, modelId: null, tier: { tier: 'fast' as const, reason: 'compaction summary' } };
    const reviewer = {
      ...request,
      modelId: null,
      ledger: { kind: 'reviewerCheck' as const, projectId: 'p', sessionId: 's', checkId: 'c' },
    };
    const otherTierSubagent = {
      ...request,
      modelId: GLM,
      ledger: { kind: 'subagent' as const, projectId: 'p', sessionId: 's', subagentId: 'x' },
    };
    const pinnedReply: LedgerReplyScope = { sessionId: 's', replyId: 'r', askedModelId: QWEN, pinnedModelId: QWEN };
    const seen = withLedgerReply(pinnedReply, () => ({
      main: helperOnPick(request, billed),
      compaction: helperOnPick(compaction, { ...billed, role: 'summariser' }),
      reviewer: helperOnPick(reviewer, { ...billed, role: 'reviewer' }),
      subagent: helperOnPick(otherTierSubagent, billed),
      // A worker whose model its parent named (parent by request): it keeps that model (2026-11-28: a Claude Code
      // parent's Qwen worker ran as the pick, Claude Sonnet, and failed with no account to call it).
      namedWorker: helperOnPick(otherTierSubagent, billed, (subagentId) => subagentId === 'x'),
      billedNamedWorker: pinnedRequest(otherTierSubagent, billed, (subagentId) => subagentId === 'x'),
      otherSession: helperOnPick(
        { ...compaction, ledger: { kind: 'session', projectId: 'p', sessionId: 'o' } },
        billed,
      ),
      billedReviewer: pinnedRequest(reviewer, { ...billed, role: 'reviewer' }),
    }));
    expect({ ...seen, billedReviewer: undefined, billedNamedWorker: undefined }).toEqual({
      main: null,
      compaction: QWEN,
      reviewer: QWEN,
      subagent: QWEN,
      namedWorker: null,
      otherSession: null,
      billedReviewer: undefined,
      billedNamedWorker: undefined,
    });
    expect(seen.billedNamedWorker).toMatchObject({ model: GLM });
    expect(seen.billedNamedWorker.personPicked).toBeUndefined();
    expect(seen.billedReviewer).toMatchObject({ model: QWEN, personPicked: true, role: 'reviewer' });
    // Auto and no pick: helpers keep their chains.
    const auto = withLedgerReply({ ...pinnedReply, askedModelId: 'auto', pinnedModelId: null }, () =>
      pinnedRequest(compaction, { ...billed, role: 'summariser' }),
    );
    expect(auto.model).toBeUndefined();
    expect(auto.personPicked).toBeUndefined();
  });

  it("only the reply's own calls on the pinned model are the person's pick; Auto, no pick and helpers are not", () => {
    const request: ModelRequest = {
      ledger: { kind: 'session', projectId: 'p', sessionId: 's' },
      tier: null,
      modelId: QWEN,
      system: '',
      messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
      tools: [],
      signal: new AbortController().signal,
    };
    const billed: BilledRequest = {
      role: 'coder',
      projectId: 'p',
      messages: [],
      maxOutputTokens: 1,
      signal: request.signal,
    };
    const reply: LedgerReplyScope = { sessionId: 's', replyId: 'r', askedModelId: QWEN, pinnedModelId: QWEN };
    const inReply = (scope: LedgerReplyScope) =>
      withLedgerReply(scope, () => ({
        main: personPicked(request, billed),
        subagent: personPicked(
          {
            ...request,
            ledger: { kind: 'subagent', projectId: 'p', sessionId: 's', subagentId: 'x' },
            tier: { tier: 'standard', reason: 'crew' },
          },
          billed,
        ),
        router: personPicked({ ...request, tier: { tier: 'fast', reason: LADDER_ROUTER_REASON } }, billed),
        compaction: personPicked({ ...request, tier: { tier: 'standard', reason: 'compaction summary' } }, billed),
        reviewer: personPicked(
          { ...request, ledger: { kind: 'reviewerCheck', projectId: 'p', sessionId: 's', checkId: 'c' } },
          { ...billed, role: 'reviewer' },
        ),
        otherModel: personPicked({ ...request, modelId: GLM }, billed),
        otherSession: personPicked({ ...request, ledger: { kind: 'session', projectId: 'p', sessionId: 'o' } }, billed),
      }));
    expect(inReply(reply)).toEqual({
      main: true,
      subagent: true,
      router: false,
      compaction: false,
      reviewer: false,
      otherModel: false,
      otherSession: false,
    });
    // Auto (`auto`, no pinned model) and no pick: nothing is pinned.
    expect(Object.values(inReply({ sessionId: 's', replyId: 'r', askedModelId: 'auto', pinnedModelId: null }))).toEqual(
      Array(7).fill(false),
    );
    expect(Object.values(inReply({ sessionId: 's', replyId: 'r', askedModelId: null }))).toEqual(Array(7).fill(false));
    // Outside any reply (a check run by a job): never.
    expect(personPicked(request, billed)).toBe(false);
  });

  it('routing and parent mode see what billing can pay for: the pool, API accounts only, usable now (2026-11-28)', async () => {
    const { project, locals } = await setup();
    const SONNET = 'anthropic/claude-sonnet-5-5';
    const subscription = await http<AiAccount>('POST', '/v1/ai-accounts', {
      label: 'Claude subscription',
      kind: 'claude-subscription',
      vendor: 'anthropic',
      scope: 'person',
    });
    const anthropicKey = await http<AiAccount>('POST', '/v1/ai-accounts', {
      label: `Anthropic API ${project.slice(0, 4)}`,
      vendor: 'anthropic',
      scope: 'organization',
      secret: `sk-ant-api03-${randomUUID().replaceAll('-', '')}`,
    });
    // The catalogue counts any Anthropic account (the reason Auto routed to Sonnet and failed): negative control.
    const { models } = await catalogue(env(), actor);
    expect(models.find((model) => model.id === SONNET)?.available).toBe(true);
    // A subscription never serves an API call, even in the pool; an API key outside the work's pool never pays for it.
    const { accounts } = await http<{ accounts: AiAccount[] }>('GET', '/v1/ai-accounts');
    const fireworks = accounts.find((account) => account.label === `Fireworks ${project.slice(0, 4)}`);
    const pooled = [...locals.map((account) => account.id), fireworks?.id ?? '', subscription.id];
    await http('PUT', '/v1/ai-pools', { level: 'project', ownerId: project, accountIds: pooled, borrowFrom: null });
    const before = await apiCallable(env(), actor, project);
    expect({ qwen: before(QWEN), glm: before(GLM), sonnet: before(SONNET) }).toEqual({
      qwen: true,
      glm: true,
      sonnet: false,
    });
    // The routing ladder's gate closes it, said; without the gate (a proof's scripted hosting) it stays open.
    const principal = await localPrincipal(t.built.services.db, t.now());
    const session = { id: randomUUID(), projectId: project };
    const gated = await ladderConfigFor(t.built.services, principal, session, { apiGate: true });
    expect(gated.gate?.blocked?.(SONNET)).toBe(NO_API_ACCOUNT);
    expect(gated.gate?.blocked?.(QWEN)).toBeNull();
    const plain = await ladderConfigFor(t.built.services, principal, session);
    expect(plain.gate?.blocked?.(SONNET) ?? null).toBeNull();
    // In the pool, it does.
    await http('PUT', '/v1/ai-pools', {
      level: 'project',
      ownerId: project,
      accountIds: [...pooled, anthropicKey.id],
      borrowFrom: null,
    });
    expect((await apiCallable(env(), actor, project))(SONNET)).toBe(true);
    // A key at its limit (or refused) closes its models until its account is usable again.
    for (const local of locals) await hold(local);
    expect((await apiCallable(env(), actor, project))(QWEN)).toBe(false);
  });
});
