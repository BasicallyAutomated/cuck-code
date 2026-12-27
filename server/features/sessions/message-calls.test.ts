/**
 * A reply's AI calls (`GET /v1/code/sessions/:sessionId/messages/:messageId/calls`; ./message-calls.ts,
 * ../ledger/reply-calls.ts), on the real engine in local mode (SQLite): a real turn of a session whose model calls go
 * through the billing router (`tenantModelPort` over a stand-in vendor), so its two coder steps are written by the real
 * ledger writer inside the reply's scope. The router call, the Auto reviewer's check and a fallback are written by the
 * same writer inside the same scope (what the ladder router and the reviewer do during a turn), so the tag is the
 * writer's, never the test's.
 *
 *  - every call of the reply comes back, exactly attributed: the router, both coder steps, the reviewer, the fallback
 *    (with its hops), each with its role in plain words; the person's pick (the session's model) is recorded, and the
 *    reply ran on another model, so the mismatch says why (the picked model was rate-limited);
 *  - an old row with no reply id, inside the turn's time, is found by the window and marked approximate; one outside
 *    the window is not;
 *  - negative control: another session's calls (even tagged with the same reply id, in the same span) and a row of the
 *    same session tagged with another reply never appear;
 *  - the reply is found by its turn's id and by its reply id alike.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { catalogueOf } from '@cuckcode/model-routing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { LedgerContext } from '@cuckcode/agent-runtime';
import { createMemoryToolHost, type MemoryToolHost } from '../../../packages/tool-host/src/memory/index.ts';
import type { AiAccount, CodeSession, CursorPage, Message, MessageCalls } from '../../../src/api/contract/index.ts';
import type { ModelEvent, ModelProvider } from '../../core/llm/types.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { localPrincipal, LOCAL_ORG_ID, LOCAL_USER_ID } from '../auth/local.ts';
import { LOCAL_MODULES } from '../index.ts';
import { insertLedgerRow, ledgerDb, type LedgerInsert } from '../ledger/repo.ts';
import { replyTagOf, withLedgerReply } from '../ledger/reply-scope.ts';
import { setSessionChoice } from './choice.ts';
import { setSessionHosting, tenantModelPort } from './hosting.ts';
import { reply } from './service.ts';

const TOKEN = randomBytes(24).toString('hex');
const KEY = 'sk-ant-api03-message-calls-key-xxxxxxxxxxxxxxxxxxxxxxx';
/** The person's pick: a model the test's Anthropic account serves (a pick never moves to another model). */
const PICKED = 'anthropic/claude-sonnet-5-5';
/** A model's catalogue name, as the page shows it. */
const nameOf = (id: string): string => catalogueOf().get(id)?.displayName ?? id;

/** The stand-in vendor: a `read_file` call first, then the answer once the result is back (two coder steps). */
const providerFor = (() => {
  const provider: ModelProvider = {
    id: 'stand-in',
    async *stream(request): AsyncGenerator<ModelEvent> {
      await new Promise((resolve) => setTimeout(resolve, 2));
      const results = request.messages.flatMap((m) => m.content).filter((part) => part.type === 'tool_result');
      if (results.length === 0) {
        yield {
          type: 'tool_call',
          id: `c-${randomUUID()}`,
          name: 'read_file',
          input: JSON.stringify({ path: 'a.md' }),
        };
        yield { type: 'usage', inputTokens: 120, outputTokens: 10 };
        yield { type: 'done', reason: 'tool_calls' };
      } else {
        yield { type: 'text', text: 'Read it.' };
        yield { type: 'usage', inputTokens: 200, outputTokens: 5 };
        yield { type: 'done', reason: 'stop' };
      }
    },
  };
  return () => Promise.resolve(provider) as never;
})();

describe('a reply’s AI calls (local mode, the real engine)', () => {
  let t: TestServer;
  let root: string;
  let host: MemoryToolHost;
  let projectId: string;

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-message-calls-'));
    t = await testServer({ LOCAL_TOKEN: TOKEN, PROJECTS_ROOT: root }, LOCAL_MODULES);
    host = createMemoryToolHost({ files: { 'a.md': 'hello\n' } });
    setSessionHosting(t.built.services, {
      model: (principal) => tenantModelPort(t.built.services, principal, { providerFor }),
      toolHost: () => Promise.resolve({ host, dispose: () => Promise.resolve() }),
    });
    const account = await call<AiAccount>('POST', '/v1/ai-accounts', {
      label: 'Message calls',
      vendor: 'anthropic',
      scope: 'person',
      secret: KEY,
    });
    await call('PUT', '/v1/ai-pools', {
      level: 'person',
      ownerId: LOCAL_USER_ID,
      accountIds: [account.id],
      borrowFrom: null,
    });
    projectId = (await call<{ id: string }>('POST', '/v1/code/projects', { name: 'Calls', source: { kind: 'empty' } }))
      .id;
  });
  afterAll(async () => {
    setSessionHosting(t.built.services, null);
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  async function call<T>(method: string, url: string, body?: unknown, status = 200): Promise<T> {
    const response = await t.request(method, url, { token: TOKEN, ...(body === undefined ? {} : { body }) });
    expect(response.statusCode, response.body).toBe(status);
    return (response.body === '' ? null : response.json<T>()) as T;
  }

  async function runTurn(sessionId: string, runKey: string): Promise<void> {
    const principal = await localPrincipal(t.handle.db, new Date());
    for await (const event of reply(
      t.built.services,
      principal,
      sessionId,
      runKey,
      'read a.md',
      AbortSignal.timeout(30_000),
    )) {
      if (event.type === 'message.error') throw new Error(`the turn failed: ${JSON.stringify(event.error)}`);
    }
    for (let i = 0; i < 200; i += 1) {
      const messages = await call<CursorPage<Message>>('GET', `/v1/code/sessions/${sessionId}/messages?limit=50`);
      if (messages.data.at(-1)?.status === 'complete') return;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error('the turn did not end');
  }

  const row = (overrides: Partial<LedgerInsert> & Pick<LedgerInsert, 'role' | 'at'>): LedgerInsert => ({
    id: randomUUID(),
    orgId: LOCAL_ORG_ID,
    userId: LOCAL_USER_ID,
    projectId,
    feature: 'agent',
    outcome: 'ok',
    accountId: null,
    accountLabel: 'Stand-in',
    modelId: 'fireworks/glm-5p3',
    tier: 'standard',
    reason: null,
    hops: [],
    inputTokens: 10,
    outputTokens: 2,
    costUsd: 0.001,
    costGap: null,
    ...overrides,
  });

  it('returns every call of the reply, exactly attributed; old rows by time (approximate); never another session’s', async () => {
    const session = await call<CodeSession>('POST', `/v1/code/projects/${projectId}/sessions`, {
      toolHost: 'server',
      permissionMode: 'ask',
    });
    const other = await call<CodeSession>('POST', `/v1/code/projects/${projectId}/sessions`, {
      toolHost: 'server',
      permissionMode: 'ask',
    });
    // The person's pick for the session: the reply records it, and its steps answer on it (through the stand-in).
    await setSessionChoice(t.handle.db, session.id, { modelId: PICKED });
    const runKey = randomUUID();
    await runTurn(session.id, runKey);

    const messages = await call<CursorPage<Message>>('GET', `/v1/code/sessions/${session.id}/messages?limit=50`);
    const replyMessage = messages.data.at(-1);
    expect(replyMessage?.replyId).toBe(runKey);
    const turnId = replyMessage?.id ?? '';

    // The real turn wrote its two coder steps through the billing router, tagged by the reply's scope.
    const written = await ledgerDb(t.handle.db)
      .selectFrom('ai_ledger')
      .selectAll()
      .where('session_id', '=', session.id)
      .execute();
    expect(written.map((entry) => replyTagOf(entry.context).replyId)).toEqual([runKey, runKey]);

    const sessionLedger: LedgerContext = { kind: 'session', projectId, sessionId: session.id };
    const turnAt = new Date(Date.parse(replyMessage?.createdAt ?? ''));
    const inTurn = (ms: number) => new Date(turnAt.getTime() + ms);
    const scope = { sessionId: session.id, replyId: runKey, askedModelId: PICKED };
    // The ladder router, the Auto reviewer's check and a fallback, written in the reply's scope as a turn makes them.
    await withLedgerReply(scope, async () => {
      await insertLedgerRow(
        t.handle.db,
        row({
          role: 'fast',
          at: inTurn(-500),
          modelId: 'fireworks/glm-5p3-flash',
          tier: 'fast',
          context: { ...sessionLedger, purpose: 'router' } as LedgerContext,
        }),
      );
      await insertLedgerRow(
        t.handle.db,
        row({
          role: 'reviewer',
          feature: 'reviewer',
          at: inTurn(5),
          modelId: 'openai/qwen3.8-27b-utility',
          costUsd: null,
          costGap: 'no price for openai/qwen3.8-27b-utility',
          context: { kind: 'reviewerCheck', projectId, sessionId: session.id, checkId: 'check-1' },
        }),
      );
      // After the real steps (the model trail's safety net: a reply that ran off the pick still says so and why).
      const afterReal = new Date(Math.max(...written.map((entry) => new Date(entry.created_at).getTime())) + 1_000);
      await insertLedgerRow(
        t.handle.db,
        row({
          role: 'coder',
          at: afterReal,
          hops: [
            {
              modelId: PICKED,
              tier: 'standard',
              trigger: 'rate-limit',
              detail: 'rate-limit',
              at: afterReal.toISOString(),
              accountId: null,
            },
            {
              modelId: 'fireworks/glm-5p3',
              tier: 'standard',
              trigger: null,
              detail: null,
              at: afterReal.toISOString(),
              accountId: null,
            },
          ],
          context: sessionLedger,
        }),
      );
    });
    // An old row (no reply id: written before the tag) inside the turn's time, and one long before it.
    await insertLedgerRow(
      t.handle.db,
      row({ role: 'coder', at: inTurn(7), modelId: 'old/in-window', context: sessionLedger }),
    );
    await insertLedgerRow(
      t.handle.db,
      row({ role: 'coder', at: inTurn(-3_600_000), modelId: 'old/out-of-window', context: sessionLedger }),
    );
    // Negative control: the other session's calls in the same span, one even tagged with this reply's id; and a row
    // of this session tagged with another reply.
    const otherLedger: LedgerContext = { kind: 'session', projectId, sessionId: other.id };
    await withLedgerReply({ sessionId: other.id, replyId: runKey, askedModelId: null }, () =>
      insertLedgerRow(
        t.handle.db,
        row({ role: 'coder', at: inTurn(8), modelId: 'other/session', context: otherLedger }),
      ),
    );
    await insertLedgerRow(
      t.handle.db,
      row({ role: 'coder', at: inTurn(9), modelId: 'other/untagged', context: otherLedger }),
    );
    await withLedgerReply({ ...scope, replyId: randomUUID() }, () =>
      insertLedgerRow(
        t.handle.db,
        row({ role: 'coder', at: inTurn(10), modelId: 'other/reply', context: sessionLedger }),
      ),
    );

    for (const id of [turnId, runKey]) {
      const calls = await call<MessageCalls>('GET', `/v1/code/sessions/${session.id}/messages/${id}/calls`);
      expect(calls.messageId).toBe(id);
      const models = calls.calls.map((entry) => entry.modelId);
      expect(models).not.toContain('other/session');
      expect(models).not.toContain('other/untagged');
      expect(models).not.toContain('other/reply');
      expect(models).not.toContain('old/out-of-window');

      const exact = calls.calls.filter((entry) => entry.attribution === 'exact');
      expect(exact.map((entry) => entry.role).sort()).toEqual(['coder', 'coder', 'coder', 'reviewer', 'router']);
      expect(exact.find((entry) => entry.role === 'router')?.modelName).toBe(nameOf('fireworks/glm-5p3-flash'));
      const fallback = exact.find((entry) => entry.outcome === 'fellBack');
      expect(fallback?.hops.map((hop) => hop.trigger)).toEqual(['rate-limit', null]);
      expect(fallback?.reason).toContain('rate-limit');
      const reviewer = exact.find((entry) => entry.role === 'reviewer');
      expect(reviewer).toMatchObject({ costUsd: null, costGap: 'no price for openai/qwen3.8-27b-utility' });
      // The two real coder steps answered on the shipped chain's model, through the stand-in.
      const real = exact.filter((entry) => entry.role === 'coder' && entry.accountLabel === 'Message calls');
      expect(real).toHaveLength(2);
      // The shipped chain may name a model this test has no account for first (Qwen, local): that step is a recorded
      // fallback ("no account"), and the call still answered through the stand-in.
      expect(
        real.every(
          (entry) =>
            entry.inputTokens > 0 &&
            (entry.outcome === 'ok' ||
              (entry.outcome === 'fellBack' &&
                entry.hops.slice(0, -1).every((hop) => hop.detail === 'no-account') &&
                entry.hops.at(-1)?.modelId === entry.modelId)),
        ),
      ).toBe(true);

      const approximate = calls.calls.filter((entry) => entry.attribution === 'approximate');
      expect(approximate.map((entry) => entry.modelId)).toEqual(['old/in-window']);
      expect(calls.approximate).toBe(true);

      expect(calls.askedModelId).toBe(PICKED);
      expect(calls.askedModelName).toBe(nameOf(PICKED));
      // The reply's last own answered coder call that names it wrote it (never a row found by time): not the pick.
      expect(calls.generatedModelId).not.toBe(PICKED);
      expect(calls.generatedModelId).not.toBe('old/in-window');
      expect(exact.map((entry) => entry.modelId)).toContain(calls.generatedModelId);
      expect(calls.mismatch?.reason).toContain('rate-limit');
      expect(calls.running).toBe(false);
      expect(calls.unpricedCalls).toBe(1);
    }
  });

  it('a reply no row names, in a session with no turn in its time: nothing, not another reply’s calls', async () => {
    const session = await call<CodeSession>('POST', `/v1/code/projects/${projectId}/sessions`, {
      toolHost: 'server',
      permissionMode: 'ask',
    });
    const calls = await call<MessageCalls>('GET', `/v1/code/sessions/${session.id}/messages/${randomUUID()}/calls`);
    expect(calls.calls).toEqual([]);
    expect(calls.mismatch).toBeNull();
  });
});
