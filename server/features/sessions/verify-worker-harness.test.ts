/**
 * Proof (2026-11-29): `start_subagent`'s `harness` and the project's default worker model,
 * through the REAL server (its database, routes, sessions, crews and the project settings endpoint), from a Claude Code
 * session (the scripted stand-in `claude`, ../engines/testing/stand-in-claude.ts, signed in as account X on project
 * P) whose run starts workers with `CREW <json>`, and a scripted vendor behind the hosting seam (`setSessionHosting`)
 * over a stand-in catalogue (`setWorkerCandidates`). No vendor key, no real binary, no paid model.
 *
 *   1 SETTING     `defaultWorkerModel` saves through `PATCH /v1/code/projects/:id` and reads back (trimmed), and null
 *                 clears it
 *   2 CUCK-CODE   `harness: "cuck-code"` with no model runs on this app's own agent on the project's default worker
 *                 model (the vendor is asked for it, never the Claude account), said as the project's default on the
 *                 start's answer and the crew card
 *   3 NO DEFAULT  `harness: "cuck-code"` with no default set still runs on this app's agent (what it picks)
 *   4 CLAUDE-CODE `harness: "claude-code"` with a Claude Code model runs as Claude Code on account X (no vendor call),
 *                 its card naming the model; a non-Claude model with it is refused, and nothing starts
 *   5 OMITTED     no harness and no model: as before, Claude Code on account X (the ladder still routes and reviews
 *                 it on the vendor, as before), the default unused
 *
 * Negative control: this file on the base before the change (c9299b47) fails 1 (the field is not kept), 2 and 3 (the
 * worker runs as Claude Code) and 4 (the harness is not read: a Claude Code worker on its default, and the non-Claude
 * model is not refused).
 */
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ModelEvent, ModelPort } from '@cuckcode/agent-runtime';
import {
  LADDER_REVIEW_REASON,
  LADDER_ROUTER_REASON,
  type WorkerCatalogueModel,
} from '@cuckcode/agent-runtime/subagents';
import type {
  AiAccount,
  CodeProject,
  CodeSession,
  StreamEvent,
  SubagentList,
} from '../../../src/api/contract/index.ts';
import { createMemoryToolHost } from '../../../packages/tool-host/src/memory/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_ORG_ID } from '../auth/local.ts';
import { enginesRoot } from '../engines/accounts.ts';
import { ensureAccountFolders } from '../engines/sign-in.ts';
import { standInBinary, standInSignIn } from '../engines/testing/stand-ins.ts';
import { LOCAL_MODULES } from '../index.ts';
import { setSessionHosting } from './hosting.ts';
import { setWorkerCandidates } from './worker-models.ts';

const TURN_MS = 60_000;
const QWEN = 'openai/qwen3.8-27b';
const CATALOGUE: readonly WorkerCatalogueModel[] = [
  { modelId: QWEN, displayName: 'Qwen 3.8 27B (local)', tier: 'fast', reachable: true, blocked: null, local: true },
  {
    modelId: 'anthropic/claude-sonnet-5-5',
    displayName: 'Claude Sonnet 5.5',
    tier: 'standard',
    reachable: true,
    blocked: null,
  },
];

/**
 * Every vendor call, in order: a worker on this app's own agent asks the vendor for its turns; a Claude Code one never
 * does (the routing ladder's own router and review calls go to the vendor either way, as before: `ladder`).
 */
const asked: { readonly modelId: string | null; readonly ladder: boolean }[] = [];
const LADDER_REASONS: ReadonlySet<string> = new Set([LADDER_ROUTER_REASON, LADDER_REVIEW_REASON]);
/** The models the vendor was asked for by workers' own turns (not the ladder's router or review). */
const workerTurns = (): (string | null)[] => asked.filter((call) => !call.ladder).map((call) => call.modelId);

const done = (modelId: string): ModelEvent => ({
  type: 'done',
  stopReason: 'end_turn',
  modelId,
  tier: null,
  usage: { inputTokens: 100, outputTokens: 20, cacheReadTokens: 0, cacheWriteTokens: 0 },
  hops: [],
});

/** The scripted vendor: a worker says which model answered it. */
const vendor: ModelPort = {
  async *stream(request) {
    await new Promise((resolve) => setTimeout(resolve, 2));
    asked.push({ modelId: request.modelId, ladder: LADDER_REASONS.has(request.tier?.reason ?? '') });
    const modelId = request.modelId ?? 'scripted';
    yield { type: 'text.delta', text: `${modelId}: said hello` };
    yield done(modelId);
  },
};

describe('start_subagent’s harness and the project’s default worker model', () => {
  let t: TestServer;
  let base = '';
  let token = '';
  let project = '';
  const scratch: string[] = [];

  const call = async (method: string, url: string, body?: unknown): Promise<{ status: number; json: unknown }> => {
    const response = await fetch(`${base}${url}`, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    return { status: response.status, json: text === '' ? null : (JSON.parse(text) as unknown) };
  };
  const api = async <T>(method: string, url: string, body?: unknown): Promise<T> => {
    const answer = await call(method, url, body);
    if (answer.status !== 200)
      throw new Error(`${method} ${url}: ${String(answer.status)} ${JSON.stringify(answer.json)}`);
    return answer.json as T;
  };
  /** One reply's streamed text (the stand-in's `crew: <start's answer> | <wait's answer>`). */
  const reply = async (sessionId: string, content: string): Promise<string> => {
    const runKey = `run-${randomBytes(6).toString('hex')}`;
    const events: StreamEvent[] = [];
    const finished = (async () => {
      const response = await fetch(`${base}/v1/code/sessions/${sessionId}/messages`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ clientMessageId: `${runKey}-q`, assistantClientMessageId: runKey, content }),
      });
      if (response.body === null) throw new Error(`send: ${String(response.status)}`);
      const decoder = new TextDecoder();
      let buffer = '';
      for await (const chunk of response.body) {
        buffer += decoder.decode(chunk, { stream: true });
        let newline = buffer.indexOf('\n');
        while (newline >= 0) {
          const line = buffer.slice(0, newline);
          buffer = buffer.slice(newline + 1);
          if (line.startsWith('data: ')) events.push(JSON.parse(line.slice(6)) as StreamEvent);
          newline = buffer.indexOf('\n');
        }
      }
    })();
    await Promise.race([
      finished,
      new Promise((_, fail) => {
        setTimeout(() => {
          fail(new Error('the reply did not end'));
        }, TURN_MS).unref();
      }),
    ]);
    return events.flatMap((event) => (event.type === 'message.delta' ? [event.delta] : [])).join('');
  };
  /** A new Claude Code session on P. */
  const newSession = async (): Promise<string> => {
    const id = (await api<CodeSession>('POST', `/v1/code/projects/${project}/sessions`, { toolHost: 'server' })).id;
    await api('PATCH', `/v1/code/sessions/${id}/runs-on`, { peer: null, claudeCode: true });
    return id;
  };
  const setDefault = (model: string | null) =>
    api<CodeProject>('PATCH', `/v1/code/projects/${project}`, { settings: { defaultWorkerModel: model } });
  const crew = (input: Record<string, unknown>) =>
    `CREW ${JSON.stringify({ role: 'coder', title: 'greeter', task: 'say hello', ...input })}`;
  const cards = async (sessionId: string) =>
    (await api<SubagentList>('GET', `/v1/code/sessions/${sessionId}/subagents`)).data;

  beforeAll(async () => {
    const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'cc-worker-harness-')));
    scratch.push(root);
    const projects = path.join(root, 'projects');
    mkdirSync(projects, { recursive: true });
    const claude = await standInBinary(root, 'claude');
    token = randomBytes(32).toString('hex');
    t = await testServer(
      {
        LOCAL_TOKEN: token,
        PROJECTS_ROOT: projects,
        LAN_PORT: '0',
        LAN_PREVIEW_PORT: '0',
        WORKER_GATEWAY_PORT: '0',
        LOCAL_SANDBOX: 'off',
        CLAUDE_CODE_BINARY: claude,
        MEMORY_LEARN_QUIET_MS: '600000',
      },
      LOCAL_MODULES.filter((m) => m.id !== 'lan' && m.id !== 'swarm'),
    );
    await t.built.app.listen({ host: '127.0.0.1', port: 0 });
    const bound = t.built.app.server.address();
    if (typeof bound !== 'object' || bound === null) throw new Error('the app did not listen');
    base = `http://127.0.0.1:${String(bound.port)}`;
    const host = createMemoryToolHost({ files: { 'hello.txt': 'hi\n' } });
    setSessionHosting(t.built.services, {
      model: () => vendor,
      toolHost: () => Promise.resolve({ host, dispose: () => Promise.resolve() }),
    });
    setWorkerCandidates(t.built.services, () => Promise.resolve(CATALOGUE));
    const x = await api<AiAccount>('POST', '/v1/ai-accounts', {
      label: 'acct-X',
      kind: 'claude-subscription',
      vendor: 'anthropic',
      scope: 'person',
    });
    const xFolder = (await ensureAccountFolders(enginesRoot(t.built.services), LOCAL_ORG_ID, x.id)).config;
    await standInSignIn(xFolder, 'acct-X', ['sk', 'ant', 'oat01', randomBytes(16).toString('hex')].join('-'));
    project = (await api<{ id: string }>('POST', '/v1/code/projects', { name: 'P', source: { kind: 'empty' } })).id;
    await api('PUT', `/v1/ai-claude-accounts/${project}`, { accountId: x.id });
  }, 120_000);

  afterAll(async () => {
    setSessionHosting(t.built.services, null);
    setWorkerCandidates(t.built.services, null);
    await t.close();
    for (const dir of scratch) rmSync(dir, { recursive: true, force: true });
  });

  it('1: the default worker model saves through the project’s settings and reads back; null clears it', async () => {
    const saved = await setDefault(`  ${QWEN}  `);
    expect(saved.settings.defaultWorkerModel).toBe(QWEN);
    expect((await api<CodeProject>('GET', `/v1/code/projects/${project}`)).settings.defaultWorkerModel).toBe(QWEN);
    expect((await setDefault(null)).settings.defaultWorkerModel).toBeNull();
    expect((await api<CodeProject>('GET', `/v1/code/projects/${project}`)).settings.defaultWorkerModel).toBeNull();
  }, 60_000);

  it('2: harness cuck-code with no model runs on this app’s agent, on the project’s default worker model', async () => {
    await setDefault(QWEN);
    const session = await newSession();
    asked.length = 0;
    const text = await reply(session, crew({ harness: 'cuck-code' }));
    expect(text).toMatch(/^crew: start_subagent: \{"subagentId":"[^"]+","model":\{"id":"openai\/qwen3\.8-27b"/);
    expect(text).toContain('"projectDefault":true');
    expect(text).toContain(`${QWEN}: said hello`);
    expect(text).not.toContain('(as acct-X)');
    // Its one turn, on the default, and no ladder call (the default is decided, not routed).
    expect(asked).toEqual([{ modelId: QWEN, ladder: false }]);
    const [card] = await cards(session);
    expect(card?.modelId).toBe(QWEN);
    expect(card?.modelReason).toBe('Qwen 3.8 27B (local): the project’s default worker model');
    expect(card?.worker).toMatchObject({ namedModelId: QWEN, rounds: 1 });
  }, 120_000);

  it('3: harness cuck-code with no default set still runs on this app’s agent', async () => {
    await setDefault(null);
    const session = await newSession();
    asked.length = 0;
    const text = await reply(session, crew({ harness: 'cuck-code' }));
    expect(text).toMatch(/^crew: start_subagent: \{"subagentId":"[^"]+"\}/);
    expect(text).toContain(': said hello');
    expect(text).not.toContain('(as acct-X)');
    expect(workerTurns().length).toBeGreaterThan(0);
    const [card] = await cards(session);
    expect(card?.worker ?? null).toBeNull();
  }, 120_000);

  it('4: harness claude-code runs as Claude Code on the account; a non-Claude model with it is refused', async () => {
    await setDefault(QWEN);
    const session = await newSession();
    asked.length = 0;
    const text = await reply(session, crew({ harness: 'claude-code', model: 'haiku' }));
    expect(text).toContain('"claudeCode":{"model":"haiku","effort":null,"account":"acct-X"}');
    expect(text).toContain('(as acct-X)');
    expect(asked).toEqual([]);
    const [card] = await cards(session);
    expect(card?.modelReason).toBe('Claude Code (haiku, default effort): chosen by the parent');
    const refused = await newSession();
    const no = await reply(refused, crew({ harness: 'claude-code', model: QWEN }));
    expect(no).toContain('harness claude-code runs Claude Code, which takes fable, opus, sonnet, haiku, opusplan');
    expect(no).toContain('| no subagent');
    expect(asked).toEqual([]);
    expect(await cards(refused)).toEqual([]);
  }, 120_000);

  it('5: no harness and no model: Claude Code on the account, as before, the default unused', async () => {
    await setDefault(QWEN);
    const session = await newSession();
    asked.length = 0;
    const text = await reply(session, crew({}));
    expect(text).toMatch(/^crew: start_subagent: \{"subagentId":"[^"]+"\}/);
    expect(text).toContain('(as acct-X)');
    expect(workerTurns()).toEqual([]);
  }, 120_000);
});
