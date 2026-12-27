/**
 * The core ApiClient surface over the mock backend (in-process, the same handlers api.worker runs):
 * `subscribe` (realtime status, simulated incoming messages, session changes), `upload` (progress,
 * outcome, cancel), and the groundwork endpoints (auth, notifications) with their mock behaviour.
 */
import { afterEach, describe, expect, it } from 'vitest';
import type { ApiEvent, UploadProgress } from '../../../src/api/contract/index.ts';
import { createInProcessApiClient, type ApiClientHandle } from '../../../src/api/index.ts';
import { MOCK_SESSION } from '../../../src/mocks/auth.mock.ts';
import { MOCK_DIRECT_CONVERSATION, MOCK_DIRECT_PERSON, MOCK_INCOMING_LINES } from '../../../src/mocks/realtime.mock.ts';
import { DEFAULT_SCENARIO, parseMockScenario } from '../../../src/mocks/scenario.ts';

const handles: ApiClientHandle[] = [];

function start(mock?: string) {
  const handle = createInProcessApiClient({
    scenario: mock === undefined ? DEFAULT_SCENARIO : parseMockScenario(mock).scenario,
    seed: 1,
    latencyScale: 0,
    deltaSink: () => undefined,
  });
  handles.push(handle);
  const events: ApiEvent[] = [];
  return { handle, client: handle.client, events, listen: () => handle.client.subscribe((e) => events.push(e)) };
}

afterEach(() => {
  for (const handle of handles.splice(0)) handle.dispose();
});

const statuses = (events: readonly ApiEvent[]) =>
  events.flatMap((event) => (event.type === 'realtime.status' ? [event.status] : []));

describe('subscribe and the mock realtime connection', () => {
  it('opens while anyone is subscribed and closes with the last listener', async () => {
    const t = start();
    const offFirst = t.listen();
    const second: ApiEvent[] = [];
    const offSecond = t.client.subscribe((event) => second.push(event));
    await expect.poll(() => statuses(t.events)).toEqual(['connecting', 'open']);
    offFirst();
    expect(statuses(second)).toEqual(['connecting', 'open']);
    offSecond();
    // Closed (the new listener may still see that), then opened again from scratch.
    const third: ApiEvent[] = [];
    t.client.subscribe((event) => third.push(event));
    await expect.poll(() => statuses(third).filter((status) => status !== 'offline')).toEqual(['connecting', 'open']);
  });

  it('`?mock=realtime:error` keeps reconnecting', async () => {
    const t = start('realtime:error');
    t.listen();
    await expect.poll(() => statuses(t.events)).toEqual(['connecting', 'reconnecting']);
  });
});

describe('mock realtime (through the facade dev hook)', () => {
  it('plays typing → message.created → conversation.updated in the direct conversation', async () => {
    const { createInProcessTransport } = await import('../../../src/api/in-process.ts');
    const { createApiFacade } = await import('../../../src/api/facade.ts');
    const loaded = createInProcessTransport({
      scenario: DEFAULT_SCENARIO,
      seed: 1,
      latencyScale: 0,
      deltaSink: () => undefined,
    });
    const facade = createApiFacade(loaded.transport);
    const events: ApiEvent[] = [];
    facade.client.subscribe((event) => events.push(event));
    try {
      await expect.poll(() => statuses(events).at(-1)).toBe('open');
      await facade.simulateIncoming(null);
      const types = events.filter((event) => event.type !== 'realtime.status').map((event) => event.type);
      expect(types).toEqual(['typing', 'typing', 'message.created', 'conversation.updated']);
      const created = events.find((event) => event.type === 'message.created');
      expect(created).toMatchObject({
        message: {
          conversationId: MOCK_DIRECT_CONVERSATION.id,
          content: MOCK_INCOMING_LINES[0],
          author: { kind: 'user', id: MOCK_DIRECT_PERSON.id },
          position: 1,
        },
      });
      // Stored like any message: the conversation is listed and its thread has it.
      const conversation = await facade.client.getConversation(MOCK_DIRECT_CONVERSATION.id);
      expect(conversation).toMatchObject({ kind: 'direct', messageCount: 1, unreadCount: 1 });
      const page = await facade.client.listMessages(MOCK_DIRECT_CONVERSATION.id, { limit: 10 });
      expect(page.data.map((message) => message.content)).toEqual([MOCK_INCOMING_LINES[0]]);
    } finally {
      facade.dispose();
      loaded.dispose();
    }
  });
});

describe('upload', () => {
  const file = new File([new Uint8Array(1_000)], 'notes.txt', { type: 'text/plain' });

  it('reports progress and completes with an attachment bound to the file', async () => {
    const t = start();
    const progress: UploadProgress[] = [];
    const handle = t.client.upload(file, { onProgress: (p) => progress.push(p) });
    const outcome = await handle.done;
    expect(outcome).toMatchObject({
      kind: 'completed',
      attachment: { name: 'notes.txt', mimeType: 'text/plain', sizeBytes: 1_000 },
    });
    expect(progress.length).toBeGreaterThanOrEqual(4);
    expect(progress.at(-1)).toEqual({ uploadId: handle.uploadId, loadedBytes: 1_000, totalBytes: 1_000 });
  });

  it('an uploaded file can be attached to a message', async () => {
    const t = start();
    const outcome = await t.client.upload(file).done;
    if (outcome.kind !== 'completed') throw new Error('upload failed');
    const accepted: unknown[] = [];
    const stream = t.client.sendMessage(
      'conv-welcome',
      {
        clientMessageId: 'u-1',
        assistantClientMessageId: 'a-1',
        content: 'See attached',
        attachmentIds: [outcome.attachment.id],
      },
      { onEvent: (event) => accepted.push(event) },
    );
    await stream.done;
    expect(accepted[0]).toMatchObject({
      type: 'message.accepted',
      message: {
        parts: [
          { type: 'text', text: 'See attached' },
          { type: 'attachment', attachment: outcome.attachment },
        ],
      },
    });
  });

  it('`createUpload:error` is an error outcome; cancel is `cancelled`', async () => {
    const failing = start('createUpload:error');
    expect(await failing.client.upload(file).done).toMatchObject({ kind: 'error', error: { code: 'validation' } });
    const pending = start('createUpload:loading');
    const handle = pending.client.upload(file);
    handle.cancel();
    expect(await handle.done).toEqual({ kind: 'cancelled' });
  });
});

describe('the session (mock)', () => {
  it('answers the one local person; `getSession:empty` answers none (L.11: no sign-in)', async () => {
    expect(await start().client.getSession()).toEqual(MOCK_SESSION);
    expect(await start('getSession:empty').client.getSession()).toBeNull();
  });
});

describe('notifications (mock)', () => {
  it('lists, counts and marks read', async () => {
    const t = start();
    const page = await t.client.listNotifications({ limit: 50 });
    const unread = page.data.filter((item) => item.readAt === null);
    expect(unread.length).toBeGreaterThan(0);
    expect(await t.client.getNotificationCount()).toEqual({ unreadCount: unread.length });
    const first = unread[0];
    if (!first) throw new Error('no unread notification');
    expect(await t.client.markNotificationsRead({ ids: [first.id] })).toEqual({ unreadCount: unread.length - 1 });
    expect(await t.client.markNotificationsRead({ all: true })).toEqual({ unreadCount: 0 });
  });
});
