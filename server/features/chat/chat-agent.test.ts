/**
 * An assistant chat runs on the same agent as a Code session (./agent.ts, decided 2026-11-20, "Full agent"),
 * in local mode on SQLite, through the real routes, with a scripted stand-in model behind the chat's payer
 * (`chatBillingSeam.providerFor`, the app's pools, the ledger):
 *
 *  1. asked what computers it has, the model calls `list_machines` (offered: a new chat has no project,
 *     2026-11-24, so no folder tools such as `run_command`, but the person's machines); the tool's result reaches the
 *     NEXT model request, the reply cites it, and the stored transcript keeps the call and its result as the reply's
 *     parts;
 *  2. moved into a project (, `moveProjectlessChat` on the agent session), the chat has the
 *     project's tools; under Ask first (a chat's default mode), a `run_command` call PARKS: its permission card is
 *     saved on the reply while it waits (a page opened now draws it), the conversation's context names the agent
 *     session, and the card is answered as the Code tab answers it (`respondCodePermission` on that session); denied,
 *     the command never runs, the denial reaches the model, and the reply completes with the card stored as denied;
 *  3. the session behind the chat is never learned from as a session (the chat is the source, under its rules).
 *
 * Negative control: on the code before the agent (cc/afterfix) the chat calls no tool at all: step 1's tool call
 * never happens (the model is offered no tools), so the test fails there.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Conversation, ConversationContext, CursorPage, Message } from '../../../src/api/contract/index.ts';
import type { ModelEvent, ModelMessage, ModelRequest } from '../../core/llm/types.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { ENV_ACCOUNT_IDS } from '../accounts/env-accounts.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID } from '../auth/local.ts';
import { serverExclusions } from '../memory/learning/sources.ts';
import { chatBillingSeam } from './billing.ts';

/** The text of a model message (its text parts, and its tool traffic as `[result: …]`). */
const textOf = (message: ModelMessage | undefined): string =>
  (message?.content ?? [])
    .map((part) =>
      part.type === 'text' ? part.text : part.type === 'tool_result' ? `[result: ${part.content}]` : `[${part.type}]`,
    )
    .join(' ');

/** The scripted model: each request's answer is chosen by what the last message says. */
function script(request: ModelRequest): ModelEvent[] {
  const last = request.messages.at(-1);
  const result = last?.content.find((part) => part.type === 'tool_result');
  if (result?.type === 'tool_result') {
    return [
      { type: 'text', text: `The tool said: ${result.isError ? 'refused' : 'ok'} ${result.content.slice(0, 200)}` },
      { type: 'done', reason: 'stop' },
    ];
  }
  const asked = textOf(last);
  if (asked.includes('what computers')) {
    return [
      { type: 'tool_call', id: 'call-machines', name: 'list_machines', input: '{}' },
      { type: 'done', reason: 'tool_calls' },
    ];
  }
  if (asked.includes('run the build')) {
    return [
      { type: 'tool_call', id: 'call-shell', name: 'run_command', input: JSON.stringify({ command: 'touch ran.txt' }) },
      { type: 'done', reason: 'tool_calls' },
    ];
  }
  return [
    { type: 'text', text: 'Plain answer.' },
    { type: 'done', reason: 'stop' },
  ];
}

/** A scripted answer as a vendor's stream. */
async function* streamOf(events: readonly ModelEvent[]): AsyncGenerator<ModelEvent> {
  for (const event of events) {
    await Promise.resolve();
    yield event;
  }
}

describe('an assistant chat runs on the Code session agent (local mode)', () => {
  let t: TestServer;
  const requests: ModelRequest[] = [];
  beforeAll(async () => {
    t = await testServer({
      LLM_FAKE_DELAY_MS: '1',
      ANTHROPIC_API_KEY: 'sk-ant-chat-agent-test',
      ANTHROPIC_BASE_URL: 'http://127.0.0.1:9',
    });
    chatBillingSeam.providerFor = () => ({
      id: 'fake',
      stream(request: ModelRequest) {
        requests.push(request);
        return streamOf(script(request));
      },
    });
    const pool = await t.request('PUT', '/v1/ai-pools', {
      body: { level: 'person', ownerId: LOCAL_USER_ID, accountIds: [ENV_ACCOUNT_IDS.anthropic], borrowFrom: null },
    });
    expect(pool.statusCode, pool.body).toBe(200);
  });
  afterAll(async () => {
    chatBillingSeam.providerFor = undefined;
    await t.close();
  });

  const call = async <T>(method: string, url: string, body?: Record<string, unknown>): Promise<T> => {
    const response = await t.request(method, url, body === undefined ? {} : { body });
    expect(response.statusCode, `${method} ${url}: ${response.body}`).toBe(200);
    return response.json<T>();
  };
  const send = (conversationId: string, content: string) =>
    t.request('POST', `/v1/conversations/${conversationId}/messages`, {
      body: { clientMessageId: randomUUID(), assistantClientMessageId: randomUUID(), content },
    });
  const reply = async (conversationId: string): Promise<Message | undefined> =>
    (await call<CursorPage<Message>>('GET', `/v1/conversations/${conversationId}/messages?limit=50`)).data
      .filter((message) => message.role === 'assistant')
      .at(-1);

  it('calls a machines tool, and its result reaches the next model request and the stored reply', async () => {
    const conversation = await call<Conversation>('POST', '/v1/conversations', {});
    requests.length = 0;
    const response = await send(conversation.id, 'Are you able to tell me what computers you have access to?');
    expect(response.statusCode, response.body).toBe(200);
    expect(response.body).toContain('message.completed');

    // The first request offered the Code session's tools; the second carried list_machines' result back.
    const [first, second] = requests;
    expect(first?.tools?.map((tool) => tool.name)).toEqual(expect.arrayContaining(['list_machines']));
    // A new chat has no project: none of a folder's tools.
    expect(first?.tools?.map((tool) => tool.name)).not.toContain('run_command');
    const context = await call<ConversationContext>('GET', `/v1/conversations/${conversation.id}/context`);
    expect(context.agent?.projectless).toBe(true);
    const carried = second?.messages.at(-1)?.content.find((part) => part.type === 'tool_result');
    expect(carried?.type === 'tool_result' && carried.content.length > 0).toBe(true);

    const stored = await reply(conversation.id);
    expect(stored?.status).toBe('complete');
    expect(stored?.content).toContain('The tool said: ok');
    const parts = stored?.parts ?? [];
    expect(parts.find((part) => part.type === 'tool_call')).toMatchObject({ name: 'list_machines' });
    expect(parts.find((part) => part.type === 'tool_result')).toMatchObject({ isError: false });
  });

  it('moved into a project, parks a command for approval under Ask first; denied on its card, it never runs', async () => {
    const conversation = await call<Conversation>('POST', '/v1/conversations', {});
    expect((await send(conversation.id, 'Hello there')).statusCode).toBe(200);
    const before = await call<ConversationContext>('GET', `/v1/conversations/${conversation.id}/context`);
    const agentSession = before.agent?.sessionId ?? '';
    expect(before.agent?.projectless).toBe(true);
    await call('POST', `/v1/code/chats/${agentSession}/move`, { to: 'new', name: 'Build chat' });
    const after = await call<ConversationContext>('GET', `/v1/conversations/${conversation.id}/context`);
    expect(after.agent?.projectless).toBe(false);
    expect(after.agent?.sessionId).toBe(agentSession);
    const sending = send(conversation.id, 'Please run the build');

    // The pending card is saved on the reply while it waits (what a page opened now draws).
    let pending: { id: string } | undefined;
    for (let attempt = 0; attempt < 200 && pending === undefined; attempt += 1) {
      const parts = (await reply(conversation.id))?.parts ?? [];
      const card = parts.find((part) => part.type === 'permission_request');
      if (card?.type === 'permission_request' && card.status === 'pending') pending = { id: card.id };
      else await new Promise((resolve) => setTimeout(resolve, 50));
    }
    expect(pending, 'no pending permission card on the reply').toBeDefined();

    // The context names the agent session (Ask first), and the card is answered as the Code tab answers it.
    const context = await call<ConversationContext>('GET', `/v1/conversations/${conversation.id}/context`);
    expect(context.agent?.permissionMode).toBe('ask');
    const sessionId = context.agent?.sessionId ?? '';
    expect(sessionId).not.toBe('');
    await call('POST', `/v1/code/sessions/${sessionId}/permissions/${pending?.id ?? ''}`, { decision: 'deny' });

    const response = await sending;
    expect(response.statusCode, response.body).toBe(200);
    expect(response.body).toContain('message.completed');
    const stored = await reply(conversation.id);
    expect(stored?.content).toContain('The tool said: refused');
    const card = stored?.parts?.find((part) => part.type === 'permission_request');
    expect(card).toMatchObject({ status: 'denied', action: 'execute' });
    expect(card?.type === 'permission_request' ? card.target : '').toContain('touch ran.txt');
    expect(stored?.parts?.find((part) => part.type === 'tool_result')).toMatchObject({ isError: true });

    // 3: the session is learned from only through its chat.
    const excluded = await serverExclusions(t.handle.db, LOCAL_ORG_ID).excluded({
      kind: 'session',
      id: sessionId,
      personId: LOCAL_USER_ID,
    });
    expect(excluded).toMatch(/through its chat/);
  });
});
