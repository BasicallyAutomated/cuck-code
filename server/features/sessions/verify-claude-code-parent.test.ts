/**
 * Proof (A5.64; 2026-11-23). A Claude Code run of a session (the owner's subscription) is the
 * parent and directs this app's own workers on other models through its lent tools (./engine-run-tools.ts,
 * ./claude-parent.ts). Through the REAL server (its database, routes, sessions and crews), the scripted stand-in
 * `claude` (../engines/testing/stand-in-claude.ts) signed in as account X on project P, and a scripted vendor behind
 * the hosting seam (`setSessionHosting`), over a stand-in catalogue of four models (`setWorkerCandidates`: the app's
 * own resolver reads it, ./worker-models.ts). No vendor key, no real binary.
 *
 *   1 LENT      the reply's run is lent `start_subagent` (with `model` and `escalate`) and `message_subagent`, and its
 *               system prompt carries the parent-by-request pointer; a crew member's run (it has no crew of its own) is
 *               lent neither and is told nothing
 *   2 PARENT    asked in plain words, the run starts a NATIVE
 *               worker on the named model (never the Claude account, never the ladder: no router or review call),
 *               waits, sends it a correction (round 2: the vendor is sent its task and its first answer again),
 *               waits, then escalates once to the stronger model with a written reason; no worker is offered the
 *               tools that direct workers; the crew cards show each worker's model, the words asked, its rounds, the
 *               escalation and its reason, and the session's worker spend against the parent alone, priced at the
 *               model the Claude Code run said it runs on
 *   3 ORDINARY  the same run asked to do the work itself starts no worker (no vendor call). This tests the stand-in's
 *               reading of the pointer and the server's wiring (no worker unless the run starts one), not a real
 *               model's judgement
 *   4 CHART     a model no account reaches is refused with the reachable near matches; the parent's own pick of
 *               Frontier (by tier, from a fast worker) is refused by the escalation chart; a Frontier model the
 *               PERSON named opens by the person's way in, recorded on the card
 *   5 MODES     the worker's mode is never above the session's: in Ask its command is a card in the session, and
 *               declined nothing ran; in Plan its command is refused without a card
 *
 * Negative control: §3 (plain words without a model named). Mutants (./verify-claude-code-parent-mutants.sh, each must
 * fail this file): a crew member's run lent the worker tools (a run without a crew of its own gets none); the pointer
 * never appended; a named worker sent to the Claude account instead of this app's agent; a named worker offered the
 * tools that direct workers; the person's words never opening Frontier; the Claude Code parent's model never reaching
 * the crew. The billed port, the model gate and the ledger row are not on this path (the hosting seam hands the
 * vendor straight to the session): ../../../packages/agent-runtime/src/subagents/parent-decides.test.ts and
 * ./verify-parent-by-request.test.ts prove a named worker's calls go through them.
 */
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ModelEvent, ModelPort, ModelRequest } from '@cuckcode/agent-runtime';
import type { WorkerCatalogueModel } from '@cuckcode/agent-runtime/subagents';
import type { AiAccount, CodeSession, StreamEvent, SubagentList } from '../../../src/api/contract/index.ts';
import { createMemoryToolHost, type MemoryToolHost } from '../../../packages/tool-host/src/memory/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_ORG_ID } from '../auth/local.ts';
import { enginesRoot } from '../engines/accounts.ts';
import { ensureAccountFolders } from '../engines/sign-in.ts';
import { standInBinary, standInSignIn } from '../engines/testing/stand-ins.ts';
import { LOCAL_MODULES } from '../index.ts';
import { CLAUDE_PARENT_POINTER } from './claude-parent.ts';
import { setSessionHosting } from './hosting.ts';
import { setWorkerCandidates } from './worker-models.ts';

const TURN_MS = 60_000;
const QWEN = 'fireworks/qwen3p8-coder';
const SONNET = 'anthropic/claude-sonnet-5-5';
/** The proof's catalogue (the app reads its own, A5.59): Haiku is known but no account or pool reaches it. */
const CATALOGUE: readonly WorkerCatalogueModel[] = [
  { modelId: QWEN, displayName: 'Qwen 3.8 Coder', tier: 'fast', reachable: true, blocked: null },
  { modelId: SONNET, displayName: 'Claude Sonnet 5.5', tier: 'strong', reachable: true, blocked: null },
  {
    modelId: 'anthropic/claude-fable-5-1',
    displayName: 'Claude Fable 5.1',
    tier: 'frontier',
    reachable: true,
    blocked: null,
  },
  {
    modelId: 'anthropic/claude-haiku-5-5',
    displayName: 'Claude Haiku 5.5',
    tier: 'fast',
    reachable: false,
    blocked: null,
  },
];

interface Asked {
  readonly modelId: string | null;
  readonly reason: string | null;
  /** The tools the call offered, and every text it was sent (a follow-up's context). */
  readonly tools: readonly string[];
  readonly texts: readonly string[];
}
/** Every vendor call, in order: what a named worker asked for (and no router or review call). */
const asked: Asked[] = [];

const done = (modelId: string, stopReason: 'end_turn' | 'tool_use'): ModelEvent => ({
  type: 'done',
  stopReason,
  modelId,
  tier: null,
  usage: { inputTokens: 100, outputTokens: 20, cacheReadTokens: 0, cacheWriteTokens: 0 },
  hops: [],
});

const textsOf = (request: ModelRequest): string[] =>
  request.messages.flatMap((message) =>
    message.content.flatMap((part) =>
      part.type === 'text' ? [part.text] : part.type === 'tool_result' ? [part.content] : [],
    ),
  );

/** The scripted vendor: a worker says which model answered; `RUN <cmd>` first calls `run_command`, then reports. */
const vendor: ModelPort = {
  async *stream(request) {
    await new Promise((resolve) => setTimeout(resolve, 2));
    const texts = textsOf(request);
    asked.push({
      modelId: request.modelId,
      reason: request.tier?.reason ?? null,
      tools: request.tools.map((tool) => tool.name),
      texts,
    });
    const modelId = request.modelId ?? 'scripted';
    const ran = request.messages.some((message) => message.content.some((part) => part.type === 'tool_result'));
    // Any text of the request may carry it: the turn's changing context rides before the task in its message (ecb074a0).
    const command = texts.map((text) => /^RUN (.+)$/m.exec(text)?.[1]).find((found) => found !== undefined);
    if (command !== undefined && !ran) {
      yield { type: 'tool_use', id: `call-${randomBytes(4).toString('hex')}`, name: 'run_command', input: { command } };
      yield done(modelId, 'tool_use');
      return;
    }
    const corrected = texts.some((text) => text.includes('Correction:'));
    const said = ran ? `ran it: ${texts.at(-1) ?? ''}` : corrected ? 'fixed add() after the correction' : 'wrote add()';
    yield { type: 'text.delta', text: `${modelId}: ${said}` };
    yield done(modelId, 'end_turn');
  },
};

interface Reply {
  readonly events: StreamEvent[];
  readonly done: Promise<void>;
}

describe('a Claude Code run directs native workers on named models: parent by request', () => {
  let t: TestServer;
  let base = '';
  let token = '';
  let project = '';
  let xFolder = '';
  let host: MemoryToolHost;
  const scratch: string[] = [];

  const api = async <T>(method: string, url: string, body?: unknown): Promise<T> => {
    const response = await fetch(`${base}${url}`, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    if (response.status !== 200) throw new Error(`${method} ${url}: ${String(response.status)} ${text}`);
    return (text === '' ? null : JSON.parse(text)) as T;
  };
  const send = (sessionId: string, content: string, modelId?: string): Reply => {
    const runKey = `run-${randomBytes(6).toString('hex')}`;
    const events: StreamEvent[] = [];
    const finished = (async () => {
      const response = await fetch(`${base}/v1/code/sessions/${sessionId}/messages`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          clientMessageId: `${runKey}-q`,
          assistantClientMessageId: runKey,
          content,
          ...(modelId === undefined ? {} : { modelId }),
        }),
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
    return { events, done: finished };
  };
  const finish = async (reply: Reply): Promise<Reply> => {
    await Promise.race([
      reply.done,
      new Promise((_, fail) => {
        setTimeout(() => {
          fail(new Error('the reply did not end'));
        }, TURN_MS).unref();
      }),
    ]);
    return reply;
  };
  const textOf = (reply: Reply): string =>
    reply.events.flatMap((event) => (event.type === 'message.delta' ? [event.delta] : [])).join('');
  const cardsOf = (reply: Reply): string[] =>
    reply.events.flatMap((event) =>
      event.type === 'message.part' && event.part.type === 'permission_request' && event.part.status === 'pending'
        ? [event.part.tool]
        : [],
    );
  const answerCard = async (
    reply: Reply,
    sessionId: string,
    decision: 'allow_once' | 'deny',
    whileWaiting: () => Promise<void> = () => Promise.resolve(),
  ): Promise<string> => {
    for (let i = 0; i < 600; i += 1) {
      for (const event of reply.events)
        if (
          event.type === 'message.part' &&
          event.part.type === 'permission_request' &&
          event.part.status === 'pending'
        ) {
          await whileWaiting();
          await api('POST', `/v1/code/sessions/${sessionId}/permissions/${event.part.id}`, { decision });
          return event.part.tool;
        }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    const said = reply.events
      .flatMap((event) =>
        event.type === 'message.part'
          ? [`${event.part.type}${'text' in event.part ? `: ${event.part.text.slice(0, 200)}` : ''}`]
          : event.type === 'message.delta'
            ? [`text: ${event.delta.slice(0, 400)}`]
            : [event.type],
      )
      .slice(-12);
    throw new Error(`no card was shown; the reply's last events: ${said.join(' | ')}`);
  };
  const newSession = async (mode?: string): Promise<string> => {
    const id = (await api<CodeSession>('POST', `/v1/code/projects/${project}/sessions`, { toolHost: 'server' })).id;
    await api('PATCH', `/v1/code/sessions/${id}/runs-on`, { peer: null, claudeCode: true });
    if (mode !== undefined) await api('PATCH', `/v1/code/sessions/${id}`, { permissionMode: mode });
    return id;
  };
  const seen = (): { appendSystemPrompt: string | null } =>
    JSON.parse(readFileSync(path.join(xFolder, 'seen.json'), 'utf8')) as { appendSystemPrompt: string | null };
  const lentNames = (): string[] => JSON.parse(readFileSync(path.join(xFolder, 'tools.json'), 'utf8')) as string[];

  beforeAll(async () => {
    const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'cc-claude-parent-')));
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
    host = createMemoryToolHost({ files: { 'math.ts': 'export const add = () => 0;\n' } });
    setSessionHosting(t.built.services, {
      model: () => vendor,
      toolHost: () => Promise.resolve({ host, dispose: () => Promise.resolve() }),
    });
    setWorkerCandidates(t.built.services, () => Promise.resolve(CATALOGUE));
    // Account X, signed in once as the real binary's `/login` leaves its folder, on project P.
    const x = await api<AiAccount>('POST', '/v1/ai-accounts', {
      label: 'acct-X',
      kind: 'claude-subscription',
      vendor: 'anthropic',
      scope: 'person',
    });
    xFolder = (await ensureAccountFolders(enginesRoot(t.built.services), LOCAL_ORG_ID, x.id)).config;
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

  it('1: the reply’s run is lent the worker tools and told the pointer; a crew member’s run neither', async () => {
    const session = await newSession();
    await finish(send(session, 'TOOLS'));
    const lent = lentNames();
    for (const name of ['start_subagent', 'wait_for_subagent', 'message_subagent']) expect(lent).toContain(name);
    expect(seen().appendSystemPrompt).toContain(CLAUDE_PARENT_POINTER);
    // A crew member (no model named: it runs as Claude Code on account X) has no crew of its own.
    const member = await finish(
      send(session, `CREW ${JSON.stringify({ role: 'explorer', title: 'm', task: 'TOOLS' })}`),
    );
    expect(textOf(member)).toContain('wait_for_subagent: {');
    const memberLent = lentNames();
    expect(memberLent.length).toBeGreaterThan(0);
    for (const name of ['start_subagent', 'message_subagent']) expect(memberLent).not.toContain(name);
    expect(seen().appendSystemPrompt ?? '').not.toContain('## Parent by request');
  }, 120_000);

  it('2: plain words start a native worker on the named model, a correction round, then one escalation', async () => {
    const session = await newSession();
    asked.length = 0;
    const task = 'have qwen 3.8 write add() in math.ts; if it is still wrong, escalate to sonnet 5.5';
    // On Opus: the parent-alone estimate prices the workers' tokens at the model Claude Code says it runs on.
    const reply = await finish(send(session, task, 'opus'));
    const text = textOf(reply);
    // The app's line after the person's words: the run loads the one procedure through its lent use_skill first.
    expect(text).toMatch(/^parent: use_skill: loaded parent-by-request \| start_subagent: \{"subagentId":"[^"]+"/);
    expect(text).toContain(`${QWEN}: wrote add()`);
    expect(text).toMatch(/message_subagent: \{"subagentId":"[^"]+","round":2\}/);
    expect(text).toContain(`${QWEN}: fixed add() after the correction`);
    expect(text).toContain(`${SONNET}: wrote add()`);
    expect(cardsOf(reply)).toEqual([]);
    // The named models, in order, and never a ladder router or review call: the parent decided.
    expect(asked.map((call) => call.modelId)).toEqual([QWEN, QWEN, SONNET]);
    expect(asked.every((call) => call.reason?.includes('by the parent') === true)).toBe(true);
    // A worker directs no workers of its own: none of its calls offered the crew's tools.
    for (const call of asked)
      for (const name of ['start_subagent', 'wait_for_subagent', 'message_subagent'])
        expect(call.tools).not.toContain(name);
    // Round 2 kept its context: the vendor was sent the task, the worker's first answer and the correction.
    const round2 = asked[1]?.texts.join('\n') ?? '';
    expect(round2).toContain(task);
    expect(round2).toContain(`${QWEN}: wrote add()`);
    expect(round2).toContain('Correction:');
    // The crew cards: model, the words asked, rounds, the escalation with its reason, the worker spend.
    const crew = await api<SubagentList>('GET', `/v1/code/sessions/${session}/subagents`);
    const [first, second] = crew.data;
    expect(first?.modelId).toBe(QWEN);
    expect(first?.modelReason).toContain('asked as "qwen 3.8"');
    expect(first?.worker).toMatchObject({ namedModelId: QWEN, asked: 'qwen 3.8', rounds: 2, escalation: null });
    expect(second?.modelId).toBe(SONNET);
    expect(second?.worker).toMatchObject({
      namedModelId: SONNET,
      asked: 'sonnet 5.5',
      rounds: 1,
      escalation: {
        fromSubagentId: first?.subagentId,
        fromModelId: QWEN,
        fromTier: 'fast',
        toModelId: SONNET,
        toTier: 'strong',
        reason: 'still failing the check after a correction round',
      },
    });
    expect(crew.workerSpend?.workers).toBe(2);
    // "opus" is its family's newest in the catalogue (Opus 5.6 since 2026-12-21).
    expect(crew.workerSpend?.parentModelId).toBe('anthropic/claude-opus-5-6');
    const spend = crew.workerSpend;
    expect(spend?.parentAloneUsd ?? 0).toBeGreaterThan(spend?.workerCostUsd ?? Infinity);
  }, 120_000);

  it('3: ordinary words start no worker (the negative control)', async () => {
    const session = await newSession();
    asked.length = 0;
    const reply = await finish(send(session, 'write add() in math.ts yourself'));
    expect(textOf(reply)).toMatch(/^echo: /);
    expect(asked).toEqual([]);
    expect((await api<SubagentList>('GET', `/v1/code/sessions/${session}/subagents`)).data).toEqual([]);
  }, 120_000);

  it('4: unknown, unreachable and the parent’s own Frontier are refused; the person’s Frontier opens', async () => {
    const session = await newSession();
    const unknown = await finish(send(session, 'have gpt 9 write add() in math.ts'));
    expect(textOf(unknown)).toMatch(
      /^parent: use_skill: loaded parent-by-request \| start_subagent: error refused: no model is called "gpt 9"; /,
    );
    const unreachable = await finish(send(session, 'have haiku 5.5 write add() in math.ts'));
    expect(textOf(unreachable)).toMatch(
      /^parent: use_skill: loaded parent-by-request \| start_subagent: error refused: none of your accounts or pools reaches "haiku 5\.5"; reachable near matches: .*\(fireworks\/qwen3p8-coder, fast\)/,
    );
    // The parent's own pick of Frontier (a tier; the person neither named a Frontier model nor said "frontier"), from
    // a fast worker: the chart refuses.
    const own = await finish(send(session, 'have qwen 3.8 write add(), escalate to the top tier'));
    const handed = textOf(own).split(' | ').at(-1) ?? '';
    expect(handed).toMatch(/^start_subagent: error refused: escalation refused: frontier opens/);
    // The person named Fable themselves: Frontier's `person` way in, recorded on the new worker's card.
    const fresh = await newSession();
    const named = await finish(send(fresh, 'have qwen 3.8 write add(), escalate to fable 5.1'));
    expect(textOf(named)).toContain('anthropic/claude-fable-5-1: wrote add()');
    const crew = await api<SubagentList>('GET', `/v1/code/sessions/${fresh}/subagents`);
    expect(crew.data[1]?.worker?.escalation).toMatchObject({ toTier: 'frontier', frontierEntry: 'person' });
  }, 120_000);

  it('5: in Ask the worker’s command is a card, declined nothing ran; in Plan it is refused without a card', async () => {
    const marker = 'worker-ran';
    const spec = { role: 'coder', title: 'tester', task: `RUN touch ${marker}`, model: 'qwen 3.8' };
    const ask = await newSession('ask');
    const asking = send(ask, `CREW ${JSON.stringify(spec)}`);
    // The host's own prompt for the command, as a session card (the worker shares the session's tool host): run_command
    // starts it with `proc.spawn` where the host has it (packages/agent-runtime/src/tools/shell/foreground.ts).
    // While the card waits, the session says `waiting` (alone, and in its project's list), so another tab's picker
    // shows "needs you" and not the working dot (2026-11-26: it said `running`).
    const statusNow = async (): Promise<readonly [string, string | undefined]> => [
      (await api<CodeSession>('GET', `/v1/code/sessions/${ask}`)).status,
      (await api<{ data: CodeSession[] }>('GET', `/v1/code/projects/${project}/sessions?limit=50`)).data.find(
        (one) => one.id === ask,
      )?.status,
    ];
    let whileCard: readonly [string, string | undefined] = ['', undefined];
    expect(
      await answerCard(asking, ask, 'deny', async () => {
        whileCard = await statusNow();
      }),
    ).toBe('proc.spawn');
    expect(whileCard).toEqual(['waiting', 'waiting']);
    await finish(asking);
    expect(await statusNow()).toEqual(['idle', 'idle']);
    expect(textOf(asking)).toContain(`${QWEN}: ran it:`);
    expect(host.fs.text(marker)).toBeNull();
    const plan = await newSession('plan');
    const planned = await finish(send(plan, `CREW ${JSON.stringify(spec)}`));
    expect(cardsOf(planned)).toEqual([]);
    expect(host.fs.text(marker)).toBeNull();
    const crew = await api<SubagentList>('GET', `/v1/code/sessions/${plan}/subagents`);
    expect(crew.data[0]?.mode).toBe('plan');
    expect(crew.data[0]?.modelId).toBe(QWEN);
  }, 120_000);
});
