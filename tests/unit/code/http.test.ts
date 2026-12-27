/**
 * The coding workspace over HTTP: request shapes, response validation, the agent's SSE stream (agent parts and
 * `tool.request` accepted only where the contract allows) and its cancel endpoint.
 */
import { describe, expect, it } from 'vitest';
import type { StreamEvent, StreamLifecycleEvent } from '../../../src/api/contract/index.ts';
import { SAMPLE_PROJECT, SAMPLE_SESSION, SAMPLE_SESSION_MESSAGES } from '../../../src/mocks/code.mock.ts';
import * as http from '../api/http-harness.ts';

const sse = (events: readonly StreamEvent[]): Response =>
  new Response(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(''), {
    status: 200,
    headers: { 'content-type': 'text/event-stream' },
  });

const welcome = SAMPLE_SESSION_MESSAGES[0];
if (!welcome) throw new Error('no sample message');
const assistant = { ...welcome, id: 'm2', status: 'streaming' as const, content: '' };
const created: StreamEvent = { type: 'message.created', message: { ...assistant, parts: [] } };
const plan: StreamEvent = {
  type: 'message.part',
  messageId: 'm2',
  index: 0,
  part: { type: 'plan', id: 'p1', todos: [{ id: 't1', content: 'Fix it', status: 'in_progress' }] },
};
const toolRequest: StreamEvent = {
  type: 'tool.request',
  messageId: 'm2',
  call: { id: 'c1', tool: 'fs.read', input: { path: 'src/a.ts' }, protocol: '1.0' },
};
const completed: StreamEvent = {
  type: 'message.completed',
  message: { ...assistant, status: 'complete', content: 'Done.' },
};

function start(sessionId: string) {
  return {
    kind: 'code' as const,
    sessionId,
    streamId: 's1',
    request: { clientMessageId: 'u1', assistantClientMessageId: 'a1', content: 'Fix the failing test' },
  };
}

describe('code (HttpBackend)', () => {
  it('builds each request from the endpoint table and validates the answer', async () => {
    const { backend, calls } = http.setup(() => http.json(SAMPLE_PROJECT));
    await expect(backend.getCodeProject('p1', http.ctx())).resolves.toEqual(SAMPLE_PROJECT);
    expect(calls[0]?.url.pathname).toBe('/prefix/v1/code/projects/p1');
    const file = http.data.endpoints.readCodeFile.populated;
    const read = http.setup(() => http.json(file));
    await read.backend.readCodeFile('p1', { path: 'src/a b.ts', startLine: 3 }, http.ctx());
    expect(read.calls[0]?.url.search).toBe('?path=src%2Fa+b.ts&startLine=3');
    const write = http.setup(() => http.json({ path: 'a', etag: 'sha256:1', size: 1, created: true }));
    await write.backend.writeCodeFile('p1', { path: 'a', content: 'x', baseEtag: null }, http.ctx());
    expect(write.calls[0]?.init.method).toBe('PUT');
    expect(JSON.parse(write.calls[0]?.init.body as string)).toEqual({ path: 'a', content: 'x', baseEtag: null });
    const bad = http.setup(() => http.json({ ...SAMPLE_SESSION, toolHost: 'elsewhere' }));
    expect(await http.failure(bad.backend.getCodeSession('s1', http.ctx()))).toMatchObject({ code: 'unknown' });
  });

  it('routes every card action through one client method', async () => {
    const part = http.data.endpoints.respondCodePermission.success;
    const { backend, calls } = http.setup(() => http.json(part));
    await backend.actOnCodePart(
      's1',
      { kind: 'permission', requestId: 'perm 1', decision: 'allow_session' },
      http.ctx(),
    );
    expect(calls[0]?.url.pathname).toBe('/prefix/v1/code/sessions/s1/permissions/perm%201');
    expect(JSON.parse(calls[0]?.init.body as string)).toEqual({ decision: 'allow_session' });
    const edit = http.setup(() => http.json(http.data.endpoints.decideCodeEdit.success));
    await edit.backend.actOnCodePart(
      's1',
      { kind: 'edit', editId: 'e1', hunks: [{ index: 0, decision: 'rejected' }] },
      http.ctx(),
    );
    expect(edit.calls[0]?.url.pathname).toBe('/prefix/v1/code/sessions/s1/edits/e1');
    await expect(edit.backend.actOnCodePart('s1', { kind: 'stop' }, http.ctx())).resolves.toBeNull();
  });

  it('a review action decides one hunk by its card (backlog per-hunk-review)', async () => {
    const card = {
      type: 'review_hunk',
      id: 'e1.hunk-0',
      path: 'src/a.ts',
      hunk: { oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines: ['-a', '+b'] },
      by: 'person',
      verdict: 'changes_requested',
      comment: 'keep it',
    };
    const { backend, calls } = http.setup(() => http.json(card));
    await expect(
      backend.actOnCodePart(
        's1',
        { kind: 'review', partId: 'e1.hunk-0', verdict: 'changes_requested', comment: 'keep it' },
        http.ctx(),
      ),
    ).resolves.toEqual(card);
    expect(calls[0]?.init.method).toBe('POST');
    expect(calls[0]?.url.pathname).toBe('/prefix/v1/code/sessions/s1/reviews/e1.hunk-0');
    expect(JSON.parse(calls[0]?.init.body as string)).toEqual({ verdict: 'changes_requested', comment: 'keep it' });
  });

  it('streams an agent reply: parts and tool requests reach onEvent, then the terminal message', async () => {
    const { backend, calls } = http.setup(() => sse([created, plan, toolRequest, completed]));
    const events: StreamLifecycleEvent[] = [];
    const outcome = await backend.startStream(start('s1'), { ...http.ctx(), onEvent: (event) => events.push(event) });
    expect(outcome.kind).toBe('completed');
    expect(calls[0]?.url.pathname).toBe('/prefix/v1/code/sessions/s1/messages');
    expect(events.map((event) => event.type)).toEqual([
      'message.created',
      'message.part',
      'tool.request',
      'message.completed',
    ]);
  });

  it('refuses a tool request in a chat stream (only coding sessions run client tools)', async () => {
    const { backend } = http.setup(() => sse([created, toolRequest, completed]));
    const outcome = await backend.startStream(
      {
        kind: 'send',
        conversationId: 'c1',
        streamId: 's2',
        request: { clientMessageId: 'u', assistantClientMessageId: 'a', content: 'hi' },
      },
      { ...http.ctx(), onEvent: () => undefined },
    );
    expect(outcome.kind).toBe('error');
  });

  it('stops a reply with the coding cancel endpoint', async () => {
    let release: () => void = () => undefined;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(created)}\n\n`));
        release = () => {
          controller.enqueue(
            new TextEncoder().encode(
              `data: ${JSON.stringify({ type: 'message.stopped', message: { ...assistant, status: 'stopped' } })}\n\n`,
            ),
          );
          controller.close();
        };
      },
    });
    const { backend, calls } = http.setup(({ url }) =>
      url.pathname.endsWith('/cancel')
        ? (release(), http.json(null))
        : new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } }),
    );
    const events: StreamLifecycleEvent[] = [];
    const done = backend.startStream(start('s9'), { ...http.ctx(), onEvent: (event) => events.push(event) });
    await expect.poll(() => events.length).toBe(1);
    await backend.cancelStream('s1', http.ctx());
    expect((await done).kind).toBe('stopped');
    expect(calls[1]?.url.pathname).toBe('/prefix/v1/code/sessions/s9/messages/m2/cancel');
  });
});
