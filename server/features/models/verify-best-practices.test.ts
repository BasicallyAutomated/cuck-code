/**
 * Best-practice notes per model (2026-12-13; ./best-practices.ts), through the real routes in LOCAL mode
 * (SQLite): the shipped notes until the organisation writes its own (every Qwen 3.8 and Qwen 4 mode has one), a
 * written list replaces them and reaches the worker tools a parent uses (`list_models`, a start), a second note for
 * one model or an over-long note is refused, and an empty list restores the shipped notes.
 */
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ModelBestPractices } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { localPrincipal } from '../auth/local.ts';
import { LOCAL_MODULES } from '../index.ts';
import { workerToolsFor } from '../sessions/worker-models.ts';

const TOKEN = randomBytes(24).toString('hex');
const QWEN_3_8 = [
  'openai/qwen3.8-27b',
  'openai/qwen3.8-27b-128k',
  'openai/qwen3.8-27b-75k',
  'openai/qwen3.8-27b-25k',
  'openai/qwen3.8-27b-utility',
];
const QWEN_4 = ['openai/qwen4-35b-a3b', 'openai/qwen4-35b-a3b-128k', 'openai/qwen4-35b-a3b-1m'];

describe('best-practice notes (local mode, sqlite)', () => {
  let t: TestServer;
  beforeAll(async () => {
    t = await testServer({ LOCAL_TOKEN: TOKEN }, LOCAL_MODULES);
  });
  afterAll(async () => {
    await t.close();
  });

  async function call(method: string, body?: unknown) {
    const response = await t.request(method, '/v1/models/best-practices', {
      token: TOKEN,
      ...(body === undefined ? {} : { body }),
    });
    return { status: response.statusCode, body: response.json<ModelBestPractices>() };
  }
  /** The notes the session's worker tools hand `list_models` and `start_subagent` (none: an empty map). */
  const tools = async (): Promise<ReadonlyMap<string, string>> => {
    const principal = await localPrincipal(t.handle.db, new Date());
    const workers = workerToolsFor(t.built.services, principal, 'any-project', null);
    return (await workers?.bestPractices?.(new AbortController().signal)) ?? new Map();
  };

  it('serves the shipped notes first: every Qwen 3.8 and Qwen 4 mode, with its advice', async () => {
    const { status, body } = await call('GET');
    expect(status).toBe(200);
    expect(body.custom).toBe(false);
    expect(body.notes.map((note) => note.modelId)).toEqual([...QWEN_3_8, ...QWEN_4]);
    for (const id of QWEN_3_8) {
      const text = body.notes.find((note) => note.modelId === id)?.text ?? '';
      expect(text).toMatch(/overthink/);
      expect(text).toMatch(/low effort is usually right/);
      expect(text).toMatch(/edit the files in place, not to write patches/);
    }
    for (const id of QWEN_4) {
      const text = body.notes.find((note) => note.modelId === id)?.text ?? '';
      expect(text).toMatch(/Thinks briefly even at high effort/);
      expect(text).toMatch(/use none only for mechanical steps/);
    }
    expect((await tools()).get('openai/qwen4-35b-a3b-1m')).toMatch(/Thinks briefly/);
  });

  it('a written list replaces them (trimmed) and reaches the worker tools', async () => {
    const put = await call('PUT', { notes: [{ modelId: 'openai/qwen4-35b-a3b', text: '  Use high.  ' }] });
    expect(put.status).toBe(200);
    expect(put.body).toEqual({ notes: [{ modelId: 'openai/qwen4-35b-a3b', text: 'Use high.' }], custom: true });
    expect((await call('GET')).body).toEqual(put.body);
    const notes = await tools();
    expect(notes.get('openai/qwen4-35b-a3b')).toBe('Use high.');
    expect(notes.has('openai/qwen3.8-27b')).toBe(false);
  });

  it('refuses two notes for one model, an empty note and one past the limit', async () => {
    const twice = await call('PUT', {
      notes: [
        { modelId: 'openai/qwen4-35b-a3b', text: 'a' },
        { modelId: 'openai/qwen4-35b-a3b', text: 'b' },
      ],
    });
    expect(twice.status).toBe(400);
    expect(JSON.stringify(twice.body)).toMatch(/Note 2 \(modelId\): this model already has a note/);
    expect((await call('PUT', { notes: [{ modelId: 'x/y', text: '   ' }] })).status).toBe(400);
    expect((await call('PUT', { notes: [{ modelId: 'x/y', text: 'x'.repeat(1001) }] })).status).toBe(400);
    expect((await call('GET')).body.custom).toBe(true);
  });

  it('an empty list restores the shipped notes', async () => {
    const put = await call('PUT', { notes: [] });
    expect(put.status).toBe(200);
    expect(put.body.custom).toBe(false);
    expect(put.body.notes).toHaveLength(QWEN_3_8.length + QWEN_4.length);
    expect((await call('GET')).body.custom).toBe(false);
  });
});
