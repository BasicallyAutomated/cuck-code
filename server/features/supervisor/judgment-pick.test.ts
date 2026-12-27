/**
 * The supervisor's check of a session runs on that session's picked model (2026-11-27): the billed call names the pick and
 * walks no chain. A session on Auto keeps the Fast tier's chain. Negative control: before this, the call named no
 * model and walked the Fast tier's chain whatever the session ran on.
 */
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CodeSession } from '../../../src/api/contract/index.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID } from '../../core/auth/principal.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import type { BilledEvent, BilledRequest } from '../accounts/billing.ts';
import { billedModelPort } from '../engine/model-port.ts';
import { LOCAL_MODULES } from '../index.ts';
import { serverJudgment } from './judgment.ts';

const TOKEN = randomBytes(24).toString('hex');
const PICK = 'openai/qwen3.8-27b';

describe('the supervisor checks a session on its own picked model', () => {
  let t: TestServer;
  let root: string;
  let projectId: string;

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-judgment-pick-'));
    t = await testServer({ LOCAL_TOKEN: TOKEN, PROJECTS_ROOT: root }, LOCAL_MODULES);
    projectId = (await call<{ id: string }>('POST', '/v1/code/projects', { name: 'Pick', source: { kind: 'empty' } }))
      .id;
  });
  afterAll(async () => {
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  async function call<T>(method: string, url: string, body?: unknown): Promise<T> {
    const response = await t.request(method, url, { token: TOKEN, ...(body === undefined ? {} : { body }) });
    expect(response.statusCode, response.body).toBe(200);
    return response.json<T>();
  }

  /** What the billed call named, for a session on `modelId`. */
  async function billedFor(modelId: string | null): Promise<BilledRequest> {
    const session = await call<CodeSession>('POST', `/v1/code/projects/${projectId}/sessions`, {
      title: `on ${String(modelId)}`,
      toolHost: 'server',
    });
    if (modelId !== null) await call('PATCH', `/v1/code/sessions/${session.id}`, { modelId });
    const seen: BilledRequest[] = [];
    async function* answer(_billing: unknown, request: BilledRequest): AsyncGenerator<BilledEvent> {
      seen.push(request);
      await Promise.resolve();
      yield { type: 'text', text: 'on track: steady progress' };
      yield { type: 'usage', inputTokens: 10, outputTokens: 5 };
      yield { type: 'done', reason: 'stop' };
    }
    const port = serverJudgment(
      t.built.services,
      (options) => billedModelPort({ ...options, governance: null }),
      undefined,
      answer,
    );
    await port.judge(
      {
        goal: 'Refactor the game',
        trail: ['read_file src/main.js: ok'],
        ledger: { kind: 'session', projectId, sessionId: session.id },
        owner: { userId: LOCAL_USER_ID, orgId: LOCAL_ORG_ID },
      },
      new AbortController().signal,
    );
    const billed = seen.at(-1);
    if (billed === undefined) throw new Error('no billed call');
    return billed;
  }

  it('a session with a picked model: the check names it and walks no chain', async () => {
    const billed = await billedFor(PICK);
    expect(billed.model).toBe(PICK);
    expect(billed.personPicked).toBe(true);
  });

  it('a session on Auto: the Fast tier’s chain, as before', async () => {
    const billed = await billedFor('auto');
    expect(billed.model).toBeUndefined();
    expect(billed.personPicked).toBeUndefined();
  });
});
