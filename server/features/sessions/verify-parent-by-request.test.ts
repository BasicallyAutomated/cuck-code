/**
 * verify-parent-by-request (A5.59–A5.61, their session wiring): a live session in the LOCAL app (SQLite,
 * LOCAL_MODULES, the in-process engine, the default local hosting) offers its agent the parent-by-request tools with
 * no switch: asked to have "qwen 3.8" do the work, the agent names it, the worker's calls ask for the resolved model,
 * the agent corrects it once (`message_subagent`: round 2 in the same session), then hands the task to "sonnet" with a
 * reason; the crew list (`GET /v1/code/sessions/:id/subagents`) carries each worker's model, the words asked, its
 * rounds and the escalation with its reason, and the session's worker spend. Only the vendor and the catalogue are
 * stand-ins: a scripted model port and the reachable models (`setWorkerCandidates`).
 *
 * Negative control (run by hand): `workerToolsFor` not passed in `startInHub` (service.ts) makes the first start
 * answer an invalid `model` field and this check fails at its first assertion.
 */
import type { ModelEvent, ModelPort, ModelRequest } from '@cuckcode/agent-runtime';
import type { WorkerCatalogueModel } from '@cuckcode/agent-runtime/subagents';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CatalogueModel, StreamEvent, SubagentList } from '../../../src/api/contract/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { localPrincipal } from '../auth/local.ts';
import { LOCAL_MODULES } from '../index.ts';
import { defaultHosting, setSessionHosting } from './hosting.ts';
import { reply, startSession } from './service.ts';
import { setWorkerCandidates, workerCandidatesOf } from './worker-models.ts';

const TOKEN = randomBytes(24).toString('hex');
const QWEN = 'fireworks/qwen3p8-coder';
const SONNET = 'anthropic/claude-sonnet-5-5';
const CANDIDATES: readonly WorkerCatalogueModel[] = [
  { modelId: QWEN, displayName: 'Qwen 3.8 Coder (Fireworks)', tier: 'fast', reachable: true },
  { modelId: SONNET, displayName: 'Claude Sonnet 5.5', tier: 'standard', reachable: true },
];
const CORRECTION = 'The midnight case still fails: parseDay drops the offset.';
const REASON = 'qwen fixed midnight but broke DST in two rounds';

const usage = { inputTokens: 100, outputTokens: 20, cacheReadTokens: 0, cacheWriteTokens: 0 };
const done = (stopReason: 'end_turn' | 'tool_use', modelId: string): ModelEvent => ({
  type: 'done',
  stopReason,
  modelId,
  tier: null,
  usage,
  hops: [],
});

const resultsOf = (request: ModelRequest): string[] =>
  request.messages.flatMap((m) => m.content).flatMap((part) => (part.type === 'tool_result' ? [part.content] : []));
const textOf = (request: ModelRequest): string =>
  request.messages
    .flatMap((m) => m.content)
    .map((part) => ('text' in part ? part.text : part.type === 'tool_result' ? part.content : ''))
    .join('\n');
const idIn = (result: string | undefined): string =>
  (JSON.parse(result ?? '{}') as { subagentId?: string }).subagentId ?? '';

type Step = (
  results: readonly string[],
) => { readonly tool: string; readonly input: unknown } | { readonly say: string };

const ROOT: readonly Step[] = [
  () => ({
    tool: 'start_subagent',
    input: { role: 'coder', title: 'fix midnight', task: 'Make the date test pass at midnight.', model: 'qwen 3.8' },
  }),
  (r) => ({ tool: 'wait_for_subagent', input: { subagentId: idIn(r[0]) } }),
  (r) => ({ tool: 'message_subagent', input: { subagentId: idIn(r[0]), message: CORRECTION } }),
  (r) => ({ tool: 'wait_for_subagent', input: { subagentId: idIn(r[0]) } }),
  (r) => ({
    tool: 'start_subagent',
    input: {
      role: 'coder',
      title: 'take over',
      task: 'Make the date test pass at midnight and across DST.',
      model: 'sonnet',
      escalate: { fromSubagentId: idIn(r[0]), reason: REASON },
    },
  }),
  (r) => ({ tool: 'wait_for_subagent', input: { subagentId: idIn(r[4]) } }),
  () => ({ say: 'Complete: the date test passes (I ran it).' }),
];

/** Every worker request, and every root request's tool results. */
const seen = { worker: [] as ModelRequest[], rootResults: [] as string[][] };

const model: ModelPort = {
  async *stream(request) {
    await new Promise((resolve) => setTimeout(resolve, 2));
    const modelId = request.modelId ?? 'scripted';
    if (request.ledger.kind === 'subagent') {
      seen.worker.push(request);
      const text = textOf(request).includes(CORRECTION) ? 'fixed the offset too' : 'fixed it';
      yield { type: 'text.delta', text };
      yield done('end_turn', modelId);
      return;
    }
    // The main turn's router (no tools offered) is not the agent: it answers without a pick.
    if (request.tools.length === 0) {
      yield { type: 'text.delta', text: '{}' };
      yield done('end_turn', modelId);
      return;
    }
    const results = resultsOf(request);
    seen.rootResults.push(results);
    const step = (ROOT[results.length] ?? (() => ({ say: 'Done.' })))(results);
    if ('say' in step) {
      yield { type: 'text.delta', text: step.say };
      yield done('end_turn', modelId);
      return;
    }
    yield { type: 'tool_use', id: `c-${String(results.length)}`, name: step.tool, input: step.input };
    yield done('tool_use', modelId);
  },
};

describe('workerCandidatesOf', () => {
  it('offers tool-using chat models, each reachable only when served, listed and not closed', () => {
    const entry = (id: string, over: Partial<CatalogueModel> = {}): CatalogueModel => ({
      id,
      vendor: 'fireworks',
      displayName: id,
      tier: 'fast',
      tierSource: 'manual',
      capabilities: ['tools'],
      contextTokens: 1,
      maxOutputTokens: 1,
      price: null,
      available: true,
      effortControl: false,
      listed: true,
      ...over,
    });
    const candidates = workerCandidatesOf(
      [
        entry('f/served'),
        entry('f/no-key', { available: false }),
        entry('f/retired', { listed: false }),
        entry('f/embed', { capabilities: ['embeddings'] }),
        entry('f/no-tools', { capabilities: ['reasoning'] }),
        entry('a/blocked'),
      ],
      (id) => (id.startsWith('a/') ? 'this vendor is blocked here' : null),
    );
    expect(candidates.map((c) => [c.modelId, c.reachable, c.blocked])).toEqual([
      ['f/served', true, null],
      ['f/no-key', false, null],
      ['f/retired', false, null],
      ['a/blocked', false, 'this vendor is blocked here'],
    ]);
  });
});

describe('verify-parent-by-request (local app, sqlite)', () => {
  let t: TestServer;
  let root: string;
  let principal: Principal;
  let projectId: string;

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-parent-by-request-'));
    t = await testServer({ LOCAL_TOKEN: TOKEN, PROJECTS_ROOT: root, LOCAL_SANDBOX: 'off' }, LOCAL_MODULES);
    const services = t.built.services;
    setSessionHosting(services, { ...defaultHosting(services), model: () => model });
    setWorkerCandidates(services, () => Promise.resolve(CANDIDATES));
    const response = await t.request('POST', '/v1/code/projects', {
      token: TOKEN,
      body: { name: 'Parent', source: { kind: 'empty' } },
    });
    projectId = response.json<{ id: string }>().id;
    principal = await localPrincipal(t.handle.db, new Date());
  });
  afterAll(async () => {
    setWorkerCandidates(t.built.services, null);
    setSessionHosting(t.built.services, null);
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  it('names, corrects and escalates a worker; the crew list carries it all', async () => {
    const session = await startSession(t.built.services, principal, projectId, { mode: 'acceptEdits', title: 'p' });
    const events = reply(
      t.built.services,
      principal,
      session.id,
      'run-parent',
      'have qwen 3.8 do it and check its work',
      AbortSignal.timeout(60_000),
    );
    let last: StreamEvent | null = null;
    for await (const event of events) last = event;
    expect(last?.type).toBe('message.completed');
    expect(seen.rootResults.map((results) => results.length)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    const started = JSON.parse(seen.rootResults[1]?.[0] ?? '{}') as Record<string, unknown>;
    expect(started).toMatchObject({ model: { id: QWEN, asked: 'qwen 3.8', tier: 'fast' } });
    expect(JSON.parse(seen.rootResults[3]?.[2] ?? '{}')).toMatchObject({ round: 2 });
    expect(JSON.parse(seen.rootResults[4]?.[3] ?? '{}')).toMatchObject({ round: 2, summary: 'fixed the offset too' });
    expect(seen.worker.map((request) => request.modelId)).toEqual([QWEN, QWEN, SONNET]);

    const response = await t.request('GET', `/v1/code/sessions/${session.id}/subagents`, { token: TOKEN });
    const crew = response.json<SubagentList>();
    const [qwen, sonnet] = crew.data;
    expect(qwen?.worker).toMatchObject({ namedModelId: QWEN, asked: 'qwen 3.8', rounds: 2, escalation: null });
    expect(qwen?.worker?.tokens.input).toBeGreaterThan(0);
    expect(sonnet?.worker).toMatchObject({
      namedModelId: SONNET,
      asked: 'sonnet',
      rounds: 1,
      escalation: { fromSubagentId: qwen?.sessionId, fromTier: 'fast', toTier: 'standard', reason: REASON },
    });
    expect(crew.workerSpend).toMatchObject({ workers: 2 });
  }, 120_000);
});
