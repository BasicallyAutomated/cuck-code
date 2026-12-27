/**
 * A reply's reasoning, live and saved (2026-11-22, the owner). Two causes: every reasoning delta went out as a NEW one-word
 * `thinking` part (a view that shows the reply's reasoning showed the newest word), and no step kept the reasoning, so
 * a reloaded reply had none. Now a model call's reasoning grows ONE part (`ReasoningFold`) and its model step keeps it
 * (`Step.thinking`).
 *
 * Through the real routes (local mode, SQLite), a scripted model that reasons in many small deltas over TWO model
 * calls with a tool call between them:
 *
 *  C  a Code session (`sendCodeMessage`): the live stream has exactly two thinking parts, each sent again at its index
 *     as it grows (fewer sends than deltas: a line or so at a time), each ending with the call's whole reasoning and a
 *     `durationMs`; `message.completed` carries them; GET …/messages (the saved turn) returns the same two parts; a
 *     client re-attaching with `resumeAfter: 0` (the app-link relay's path) gets the same two parts;
 *  A  the assistant chat (it runs on the same engine): the same two parts live, and the stored reply (GET
 *     /v1/conversations/:id/messages) keeps them whole.
 *
 * Mutants (each caught, LEDGER.md): the fold appending a new part per delta (C's and A's "two parts" fail), and the loop
 * not keeping `thinking` on its model step (C's saved parts fail).
 */
import type { ModelEvent as RuntimeModelEvent, ModelPort } from '@cuckcode/agent-runtime';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createMemoryToolHost } from '../../../packages/tool-host/src/memory/index.ts';
import type {
  CodeSession,
  Conversation,
  CursorPage,
  Message,
  MessagePart,
  StreamEvent,
} from '../../../src/api/contract/index.ts';
import type { ModelEvent as VendorEvent, ModelRequest } from '../../core/llm/types.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { ENV_ACCOUNT_IDS } from '../accounts/env-accounts.ts';
import { LOCAL_USER_ID } from '../auth/local.ts';
import { chatBillingSeam } from '../chat/billing.ts';
import { LOCAL_MODULES } from '../index.ts';
import { setSessionHosting } from './hosting.ts';

/** Each call's reasoning, streamed a word (or a line break) at a time. */
const FIRST =
  'The person wants the notes file read.\nI should open notes.md first, then answer from what it says, ' +
  'quoting the line that matters and nothing else.';
const SECOND =
  'The file says the build is green.\nSo the answer is short: it passed, and I can say which line told me so ' +
  'without guessing beyond it.';
const deltasOf = (text: string): string[] => text.split(/(?<=[\s])/);
const DELTAS = deltasOf(FIRST).length + deltasOf(SECOND).length;

const usage = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };
const done = (stopReason: 'end_turn' | 'tool_use'): RuntimeModelEvent => ({
  type: 'done',
  stopReason,
  modelId: 'scripted',
  tier: 'standard',
  usage,
  hops: [],
});

/** The Code session's model: reason, read notes.md; then reason again and answer. */
const model: ModelPort = {
  async *stream(request) {
    const results = request.messages.flatMap((m) => m.content).filter((part) => part.type === 'tool_result');
    const reasoning = results.length === 0 ? FIRST : SECOND;
    for (const text of deltasOf(reasoning)) {
      await new Promise((resolve) => setTimeout(resolve, 1));
      yield { type: 'thinking.delta', text };
    }
    if (results.length === 0) {
      yield { type: 'tool_use', id: 'call-read', name: 'read_file', input: { path: 'notes.md' } };
      yield done('tool_use');
    } else {
      yield { type: 'text.delta', text: 'It passed.' };
      yield done('end_turn');
    }
  },
};

/** The assistant chat's vendor: the same script, in the provider's own events. */
function vendorScript(request: ModelRequest): VendorEvent[] {
  const result = request.messages.at(-1)?.content.find((part) => part.type === 'tool_result');
  const reasoning = deltasOf(result === undefined ? FIRST : SECOND).map((text): VendorEvent => ({
    type: 'thinking',
    text,
  }));
  return result === undefined
    ? [
        ...reasoning,
        { type: 'tool_call', id: 'call-machines', name: 'list_machines', input: '{}' },
        { type: 'done', reason: 'tool_calls' },
      ]
    : [...reasoning, { type: 'text', text: 'It passed.' }, { type: 'done', reason: 'stop' }];
}

async function* vendorStream(events: readonly VendorEvent[]): AsyncGenerator<VendorEvent> {
  for (const event of events) {
    await new Promise((resolve) => setTimeout(resolve, 1));
    yield event;
  }
}

/** The events of a `text/event-stream` body. */
const eventsOf = (body: string): StreamEvent[] =>
  body
    .split('\n')
    .filter((line) => line.startsWith('data: '))
    .map((line) => JSON.parse(line.slice('data: '.length)) as StreamEvent);

type Thinking = Extract<MessagePart, { type: 'thinking' }>;
const thinkingOf = (parts: readonly MessagePart[] | undefined): Thinking[] =>
  (parts ?? []).filter((part): part is Thinking => part.type === 'thinking');

/** The live thinking sends, by index: each index's texts in order. */
function liveThinking(events: readonly StreamEvent[]): Map<number, Thinking[]> {
  const byIndex = new Map<number, Thinking[]>();
  for (const event of events) {
    if (event.type !== 'message.part' || event.part.type !== 'thinking') continue;
    byIndex.set(event.index, [...(byIndex.get(event.index) ?? []), event.part]);
  }
  return byIndex;
}

/** Two growing parts, each ending whole and timed; sent coarsely (fewer sends than deltas). */
function expectTwoGrowingParts(events: readonly StreamEvent[]): void {
  const live = liveThinking(events);
  expect([...live.keys()]).toHaveLength(2);
  const [first, second] = [...live.values()];
  for (const [sends, whole] of [
    [first, FIRST],
    [second, SECOND],
  ] as const) {
    // Each send is the part so far: the next one only adds to it.
    for (let at = 1; at < (sends?.length ?? 0); at += 1)
      expect(sends?.[at]?.text.startsWith(sends[at - 1]?.text ?? '\u0000')).toBe(true);
    expect(sends?.at(-1)?.text).toBe(whole);
    expect(typeof sends?.at(-1)?.durationMs).toBe('number');
    // It grows while it streams (each call's text holds a line break), not only at its first word and its end.
    const first = sends?.[0]?.text;
    expect(sends?.some((send) => send.text !== first && send.text !== whole)).toBe(true);
  }
  const sends = (first?.length ?? 0) + (second?.length ?? 0);
  expect(sends).toBeLessThan(DELTAS);
}

function expectSavedParts(parts: readonly MessagePart[] | undefined): void {
  const thinking = thinkingOf(parts);
  expect(thinking.map((part) => part.text)).toEqual([FIRST, SECOND]);
  for (const part of thinking) expect(typeof part.durationMs).toBe('number');
}

describe('a reply’s reasoning, live and saved (local mode)', () => {
  const TOKEN = randomBytes(24).toString('hex');
  let t: TestServer;
  let root: string;

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-reasoning-'));
    t = await testServer(
      { LOCAL_TOKEN: TOKEN, PROJECTS_ROOT: root, LLM_FAKE_DELAY_MS: '1', ANTHROPIC_API_KEY: 'sk-ant-reasoning-test' },
      LOCAL_MODULES,
    );
    const host = createMemoryToolHost({ files: { 'notes.md': 'the build is green\n' } });
    setSessionHosting(t.built.services, {
      model: () => model,
      toolHost: () => Promise.resolve({ host, dispose: () => Promise.resolve() }),
    });
    chatBillingSeam.providerFor = () => ({
      id: 'fake',
      stream: (request: ModelRequest) => vendorStream(vendorScript(request)),
    });
    const pool = await t.request('PUT', '/v1/ai-pools', {
      token: TOKEN,
      body: { level: 'person', ownerId: LOCAL_USER_ID, accountIds: [ENV_ACCOUNT_IDS.anthropic], borrowFrom: null },
    });
    expect(pool.statusCode, pool.body).toBe(200);
  });
  afterAll(async () => {
    setSessionHosting(t.built.services, null);
    chatBillingSeam.providerFor = undefined;
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  async function call<T>(method: string, url: string, body?: unknown): Promise<T> {
    const response = await t.request(method, url, { token: TOKEN, ...(body === undefined ? {} : { body }) });
    expect(response.statusCode, response.body).toBe(200);
    return response.json<T>();
  }

  it('C: a Code session streams two growing parts, and the saved and re-attached reply carry them whole', async () => {
    const project = await call<{ id: string }>('POST', '/v1/code/projects', {
      name: 'Reasons',
      source: { kind: 'empty' },
    });
    const session = await call<CodeSession>('POST', `/v1/code/projects/${project.id}/sessions`, {
      toolHost: 'server',
      permissionMode: 'ask',
    });
    const replyId = randomUUID();
    const send = (resumeAfter?: number) =>
      t.request('POST', `/v1/code/sessions/${session.id}/messages`, {
        token: TOKEN,
        body: {
          clientMessageId: randomUUID(),
          assistantClientMessageId: replyId,
          content: 'Is the build green?',
          ...(resumeAfter === undefined ? {} : { resumeAfter }),
        },
      });
    const response = await send();
    expect(response.statusCode, response.body).toBe(200);
    const events = eventsOf(response.body);
    expectTwoGrowingParts(events);
    const completed = events.find((event) => event.type === 'message.completed');
    expect(completed?.type === 'message.completed' ? completed.message.content : '').toBe('It passed.');
    expectSavedParts(completed?.type === 'message.completed' ? completed.message.parts : undefined);

    const saved = (await call<CursorPage<Message>>('GET', `/v1/code/sessions/${session.id}/messages?limit=50`)).data;
    const reply = saved.filter((message) => message.role === 'assistant').at(-1);
    expect(reply?.status).toBe('complete');
    expectSavedParts(reply?.parts);
    // In their place among the steps (cards such as the turn's checkpoint come first): each call's reasoning before
    // its calls.
    expect(
      reply?.parts?.flatMap((part) =>
        part.type === 'thinking' || part.type === 'tool_call' || part.type === 'tool_result' ? [part.type] : [],
      ),
    ).toEqual(['thinking', 'tool_call', 'tool_result', 'thinking']);

    // A client re-attaching to the finished reply (the hub's relay, `resumeAfter`) gets the same two parts.
    const again = await send(0);
    expect(again.statusCode, again.body).toBe(200);
    expectTwoGrowingParts(eventsOf(again.body));
  });

  it('A: the assistant chat streams two growing parts and stores them whole', async () => {
    const conversation = await call<Conversation>('POST', '/v1/conversations', {});
    const response = await t.request('POST', `/v1/conversations/${conversation.id}/messages`, {
      token: TOKEN,
      body: { clientMessageId: randomUUID(), assistantClientMessageId: randomUUID(), content: 'what computers?' },
    });
    expect(response.statusCode, response.body).toBe(200);
    const events = eventsOf(response.body);
    expectTwoGrowingParts(events);
    const stored = (
      await call<CursorPage<Message>>('GET', `/v1/conversations/${conversation.id}/messages?limit=50`)
    ).data
      .filter((message) => message.role === 'assistant')
      .at(-1);
    expect(stored?.status).toBe('complete');
    expectSavedParts(stored?.parts);
  });
});
