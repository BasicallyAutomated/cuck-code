/**
 * A model's own instructions (2026-11-26; ./instructions.ts): saved through the real routes, they reach the SYSTEM prompt of every turn
 * that model answers, and no other model's. Removing them (blank) takes them out. LOCAL mode (SQLite), the real turn
 * engine, a stand-in model that records the system prompt each call carried.
 *
 * Negative control: the same turn on another model carries none of it.
 */
import type { ModelPort } from '@cuckcode/agent-runtime';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createMemoryToolHost } from '../../../packages/tool-host/src/memory/index.ts';
import type { CodeSession, ModelInstructionList } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { localPrincipal } from '../auth/local.ts';
import { LOCAL_MODULES } from '../index.ts';
import { setSessionHosting } from '../sessions/hosting.ts';
import { reply } from '../sessions/service.ts';

const TOKEN = randomBytes(24).toString('hex');
const QWEN = 'openai/qwen3.8-27b-utility';
const OTHER = 'anthropic/claude-sonnet-5-5';
const RULE = 'Do only what you are explicitly told, nothing else.';

const systems: string[] = [];

const model: ModelPort = {
  // eslint-disable-next-line @typescript-eslint/require-await -- the port is an async generator; this one never waits
  async *stream(request) {
    systems.push(request.system);
    yield { type: 'text.delta', text: 'Done.' };
    yield {
      type: 'done',
      stopReason: 'end_turn',
      modelId: request.modelId ?? 'default-model',
      tier: 'standard',
      usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 },
      hops: [],
    };
  },
};

describe('a model’s own instructions (local mode, sqlite)', () => {
  let t: TestServer;
  let root: string;
  let projectId: string;

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-model-instructions-'));
    t = await testServer({ LOCAL_TOKEN: TOKEN, PROJECTS_ROOT: root }, LOCAL_MODULES);
    setSessionHosting(t.built.services, {
      model: () => model,
      toolHost: () => Promise.resolve({ host: createMemoryToolHost({ files: {} }), dispose: () => Promise.resolve() }),
    });
    projectId = (await call<{ id: string }>('POST', '/v1/code/projects', { name: 'Local', source: { kind: 'empty' } }))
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

  /** One turn on `modelId`; the system prompts its calls carried. */
  async function systemsOf(modelId: string): Promise<string[]> {
    const session = await call<CodeSession>('POST', `/v1/code/projects/${projectId}/sessions`, {
      toolHost: 'server',
      permissionMode: 'ask',
    });
    await call<CodeSession>('PATCH', `/v1/code/sessions/${session.id}`, { modelId });
    systems.length = 0;
    const principal = await localPrincipal(t.handle.db, new Date());
    for await (const _event of reply(
      t.built.services,
      principal,
      session.id,
      `r-${String(Math.random())}`,
      'hello',
      new AbortController().signal,
      0,
      {},
    )) {
      // drained
    }
    expect(systems.length).toBeGreaterThan(0);
    return [...systems];
  }

  it('saves, lists and removes a model’s instructions', async () => {
    const saved = await call<ModelInstructionList>('PUT', '/v1/models/instructions', {
      modelId: QWEN,
      instructions: `  ${RULE}  `,
    });
    expect(saved.entries.map((entry) => [entry.modelId, entry.instructions])).toEqual([[QWEN, RULE]]);
    expect((await call<ModelInstructionList>('GET', '/v1/models/instructions')).entries).toHaveLength(1);
    await call('PUT', '/v1/models/instructions', { modelId: QWEN, instructions: 'x'.repeat(4001) }, 400);
    const removed = await call<ModelInstructionList>('PUT', '/v1/models/instructions', {
      modelId: QWEN,
      instructions: ' ',
    });
    expect(removed.entries).toEqual([]);
  });

  it('reach the system prompt of the model they are for, and no other model’s', async () => {
    await call('PUT', '/v1/models/instructions', { modelId: QWEN, instructions: RULE });
    for (const system of await systemsOf(QWEN)) {
      expect(system).toContain(RULE);
      expect(system).toContain(`for this model (${QWEN})`);
    }
    // The negative control: another model's turn carries none of it.
    for (const system of await systemsOf(OTHER)) expect(system).not.toContain(RULE);
    // Removed: gone from the next turn.
    await call('PUT', '/v1/models/instructions', { modelId: QWEN, instructions: null });
    for (const system of await systemsOf(QWEN)) expect(system).not.toContain(RULE);
  });
});
