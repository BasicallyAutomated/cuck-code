/**
 * What a tripped wire holds (spend tripwire research 2026-12-02 § 4.5, tests 5 and 7; owner: the Cuck Code harness
 * only, billed work only):
 *
 *  5. a new message to this app's agent on a model that bills is refused, saying why; a billed model call of this
 *     app's is held with no vendor call, while a $0 model of the person's own answers. Negative control: once resumed,
 *     the billed call goes through.
 *  7. the trip stops only the live turns of this app's agent on a billed model and names them: a turn of Claude Code
 *     (or OpenCode, Codex: they never start in this app's agent) and a turn on a $0 local model go on.
 */
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sql } from 'kysely';
import { catalogueOf, DEFAULT_CATALOGUE, isSelfHosted, type CatalogueEntry } from '@cuckcode/model-routing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AiAccount, SpendTripwireStatus } from '../../../src/api/contract/index.ts';
import type { ModelEvent, ModelProvider } from '../../core/llm/types.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID } from '../auth/local.ts';
import { billedStream, TripwireHeldError, type BillingDeps } from '../accounts/billing.ts';
import { sealingKey } from '../accounts/context.ts';
import { liveTurnsOf } from '../sessions/live.ts';
import { TRIPPED_TURN, trackHarnessTurn } from './hold.ts';
import { checkAll } from './service.ts';

const KEY = 'sk-ant-api03-tripwire-hold-proof-key-xxxxxxxxxxxxxxxxxxx';
const HAIKU = 'anthropic/claude-haiku-5-5';
const owner = { userId: LOCAL_USER_ID, orgId: LOCAL_ORG_ID };

describe('what a tripped spend tripwire holds (local mode, sqlite)', () => {
  let t: TestServer;
  let root: string;
  let projectId: string;
  const vendorCalls: string[] = [];
  // A model of the person's own at $0 (a llama.cpp server's), served here by the stand-in vendor.
  const haiku = DEFAULT_CATALOGUE.find((entry) => entry.id === HAIKU) as CatalogueEntry;
  const free: CatalogueEntry = {
    ...haiku,
    id: 'anthropic/own-free',
    vendorModel: 'own-free',
    price: { ...(haiku.price as NonNullable<CatalogueEntry['price']>), inputPerMTok: 0, outputPerMTok: 0 },
  };
  const providerFor: NonNullable<BillingDeps['providerFor']> = () => {
    const provider: ModelProvider = {
      id: 'stand-in',
      // eslint-disable-next-line @typescript-eslint/require-await -- an async generator is the stream's shape
      async *stream(request): AsyncGenerator<ModelEvent> {
        vendorCalls.push(request.model);
        yield { type: 'text', text: 'ok' };
        yield { type: 'usage', inputTokens: 10, outputTokens: 1 };
        yield { type: 'done', reason: 'stop' };
      },
    };
    return Promise.resolve(provider) as never;
  };
  /** One call pinned to `model`: its failure, or null when it was answered. */
  const callOn = async (model: string): Promise<unknown> => {
    try {
      const stream = billedStream(
        {
          env: { db: t.handle.db, key: sealingKey(t.built.services), now: () => t.now() },
          actor: { ...owner, manager: true, roleId: 'owner' },
          providerFor,
          catalogue: catalogueOf([...DEFAULT_CATALOGUE, free]),
        },
        {
          role: 'coder',
          featureKey: 'agent',
          projectId: null,
          model,
          personPicked: true,
          messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
          maxOutputTokens: 10,
          signal: new AbortController().signal,
        },
      );
      let answered = false;
      for await (const event of stream) if (event.type === 'billed') answered = true;
      return answered ? null : new Error('no billed event');
    } catch (caught) {
      return caught;
    }
  };
  const newSession = async (): Promise<string> => {
    const response = await t.request('POST', `/v1/code/projects/${projectId}/sessions`, {
      body: { toolHost: 'server', permissionMode: 'ask' },
    });
    expect(response.statusCode, response.body).toBe(200);
    return response.json<{ id: string }>().id;
  };
  /** $16 billed in the last ten minutes: over the default fast rule, so the next check trips. */
  const trip = async () => {
    for (const minutesAgo of [9, 6, 3, 1])
      await sql`insert into ai_ledger (id, org_id, user_id, project_id, model_id, outcome, cost_usd, created_at)
        values (${randomUUID()}, ${LOCAL_ORG_ID}, ${LOCAL_USER_ID}, ${projectId}, ${HAIKU}, ${'ok'}, ${4},
          ${new Date(t.now().getTime() - minutesAgo * 60_000)})`.execute(t.handle.db);
    expect((await checkAll(t.built.services)).filter((result) => result.tripped).length).toBe(1);
  };

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'cc-tripwire-hold-'));
    t = await testServer({ PROJECTS_ROOT: root });
    const created = await t.request('POST', '/v1/ai-accounts', {
      body: { label: 'Team API key', vendor: 'anthropic', scope: 'person', secret: KEY },
    });
    expect(created.statusCode, created.body).toBe(200);
    const pool = await t.request('PUT', '/v1/ai-pools', {
      body: { level: 'person', ownerId: LOCAL_USER_ID, accountIds: [created.json<AiAccount>().id], borrowFrom: null },
    });
    expect(pool.statusCode, pool.body).toBe(200);
    const project = await t.request('POST', '/v1/code/projects', { body: { name: 'Hold', source: { kind: 'empty' } } });
    projectId = project.json<{ id: string }>().id;
  });
  afterAll(async () => {
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  it('7. a trip stops only the billed turns of this app’s agent, and names them', async () => {
    const [claudeCode, billed, local] = [await newSession(), await newSession(), await newSession()];
    const live = liveTurnsOf(t.built.services);
    const turns = new Map([claudeCode, billed, local].map((id) => [id, live.open(`run-${id}`, id, owner)]));
    // A Claude Code turn never starts in this app's agent (../sessions/service.ts › startInHub): it is not recorded.
    trackHarnessTurn(t.built.services, `run-${billed}`, { sessionId: billed, orgId: LOCAL_ORG_ID, modelId: HAIKU });
    const own = DEFAULT_CATALOGUE.find((entry) => isSelfHosted(entry));
    expect(own, 'the catalogue ships a $0 model of the person’s own').toBeDefined();
    trackHarnessTurn(t.built.services, `run-${local}`, { sessionId: local, orgId: LOCAL_ORG_ID, modelId: own?.id });
    await trip();
    expect(turns.get(billed)?.signal.aborted, 'the billed turn of this app’s agent stops').toBe(true);
    expect(turns.get(claudeCode)?.signal.aborted, 'a Claude Code turn goes on').toBe(false);
    expect(turns.get(local)?.signal.aborted, 'a turn on a $0 local model goes on').toBe(false);
    const status = (await t.request('GET', '/v1/spend-tripwire')).json<SpendTripwireStatus>();
    expect(status.trip?.stoppedTurns).toEqual([{ sessionId: billed, title: 'New session' }]);
  });

  it('5. while tripped a billed call is held with no vendor call; a $0 model answers; a resume lets it through', async () => {
    const before = vendorCalls.length;
    const held = await callOn(HAIKU);
    expect(held).toBeInstanceOf(TripwireHeldError);
    expect((held as Error).message).toContain('AI spend tripwire');
    expect(vendorCalls.length, 'nothing was sent').toBe(before);
    expect(await callOn(free.id), 'a $0 model of the person’s own answers').toBeNull();
    expect(vendorCalls.slice(before)).toEqual(['own-free']);
  });

  it('5. while tripped a new message to this app’s agent on a billed model is refused, saying why', async () => {
    const session = await newSession();
    const response = await t.request('POST', `/v1/code/sessions/${session}/messages`, {
      body: { clientMessageId: 'c1', assistantClientMessageId: 'a1', content: 'hi', modelId: HAIKU },
    });
    expect(response.body).toContain(TRIPPED_TURN.slice(0, 40));
    expect(vendorCalls.filter((model) => model === 'claude-haiku-5-5')).toEqual([]);
  });

  it('5. control: once an admin resumes, the billed call goes through', async () => {
    expect((await t.request('POST', '/v1/spend-tripwire/resume')).statusCode).toBe(200);
    expect(await callOn(HAIKU)).toBeNull();
    expect(vendorCalls.at(-1)).toBe('claude-haiku-5-5');
  });
});
