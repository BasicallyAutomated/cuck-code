/**
 * A page re-attaching to a reply gets it as it stands, then only what comes after (2026-11-29, the owner). A page
 * that opened a chat whose reply was running followed the reply from its first event: the reply it had drawn emptied
 * and grew back event by event (a live reply had sent 5,543 of them, 61.7 MB, to the reply's 0.4 MB).
 *
 * Through the real routes (local mode, SQLite), a scripted model reasons and says a few words, reads a file, then
 * starts its answer and waits mid-sentence. A second request re-attaches with `snapshot` while it waits; the model
 * then finishes. The re-attached stream must open with ONE head holding the reply so far (the first call's whole
 * reasoning, its words, the call and its result, the open sentence), then the open sentence's part again (its words
 * stream on into its document), then only the later events (no reasoning or words from before the head); built up as
 * a page builds it, it ends as the original stream ends. Without `snapshot` (the hub relay's `resumeAfter: 0`) the
 * events are still sent one by one from the first.
 *
 * Negative control: the server ignoring `snapshot` (the head carries no part, every earlier delta is sent again) fails
 * the head and the later-events checks.
 */
import type { ModelEvent as RuntimeModelEvent, ModelPort } from '@cuckcode/agent-runtime';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createMemoryToolHost } from '../../../packages/tool-host/src/memory/index.ts';
import type { CodeSession, MessagePart, StreamEvent } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { ENV_ACCOUNT_IDS } from '../accounts/env-accounts.ts';
import { LOCAL_USER_ID } from '../auth/local.ts';
import { LOCAL_MODULES } from '../index.ts';
import { setSessionHosting } from './hosting.ts';
import { liveTurnsOf } from './live.ts';

const REASONING =
  'The person wants to know whether the build is green.\nThe notes file says so, so I read it first and then ' +
  'answer from the line that matters, quoting it.';
const OPENING = 'Reading the notes first.';
const BEFORE = 'The build ';
const AFTER = 'is green, the notes say so.';
const words = (text: string): string[] => text.split(/(?<=\s)/);

const usage = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };
const done = (stopReason: 'end_turn' | 'tool_use'): RuntimeModelEvent => ({
  type: 'done',
  stopReason,
  modelId: 'scripted',
  tier: 'standard',
  usage,
  hops: [],
});

/** Resolved once the model is mid-sentence in its second call; `release` lets it finish. */
let midSentence: () => void = () => undefined;
let release: () => void = () => undefined;

const model: ModelPort = {
  async *stream(request) {
    const results = request.messages.flatMap((m) => m.content).filter((part) => part.type === 'tool_result');
    if (results.length === 0) {
      for (const text of words(REASONING)) {
        await new Promise((resolve) => setTimeout(resolve, 1));
        yield { type: 'thinking.delta', text };
      }
      for (const text of words(OPENING)) yield { type: 'text.delta', text };
      yield { type: 'tool_use', id: 'call-read', name: 'read_file', input: { path: 'notes.md' } };
      yield done('tool_use');
      return;
    }
    for (const text of words(BEFORE)) yield { type: 'text.delta', text };
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    midSentence();
    await gate;
    for (const text of words(AFTER)) yield { type: 'text.delta', text };
    yield done('end_turn');
  },
};

/** The events of a `text/event-stream` body. */
const eventsOf = (body: string): StreamEvent[] =>
  body
    .split('\n')
    .filter((line) => line.startsWith('data: '))
    .map((line) => JSON.parse(line.slice('data: '.length)) as StreamEvent);

/** The reply as a page builds it from a stream: the head's parts, each part at its index, deltas into the newest text. */
function built(events: readonly StreamEvent[]): { parts: MessagePart[]; content: string } {
  const parts: MessagePart[] = [];
  let content = '';
  for (const event of events) {
    if (event.type === 'message.created') {
      parts.push(...(event.message.parts ?? []));
      content = event.message.content;
    } else if (event.type === 'message.part') parts[event.index] = event.part;
    else if (event.type === 'message.delta') {
      content += event.delta;
      const at = parts.findLastIndex((part) => part.type === 'text');
      const open = parts[at];
      if (open?.type === 'text') parts[at] = { type: 'text', text: open.text + event.delta };
    }
  }
  return { parts, content };
}

describe('re-attaching to a reply with `snapshot` (local mode)', () => {
  const TOKEN = randomBytes(24).toString('hex');
  let t: TestServer;
  let root: string;

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-reattach-'));
    t = await testServer(
      { LOCAL_TOKEN: TOKEN, PROJECTS_ROOT: root, LLM_FAKE_DELAY_MS: '1', ANTHROPIC_API_KEY: 'sk-ant-reattach-test' },
      LOCAL_MODULES,
    );
    const host = createMemoryToolHost({ files: { 'notes.md': 'the build is green\n' } });
    setSessionHosting(t.built.services, {
      model: () => model,
      toolHost: () => Promise.resolve({ host, dispose: () => Promise.resolve() }),
    });
    const pool = await t.request('PUT', '/v1/ai-pools', {
      token: TOKEN,
      body: { level: 'person', ownerId: LOCAL_USER_ID, accountIds: [ENV_ACCOUNT_IDS.anthropic], borrowFrom: null },
    });
    expect(pool.statusCode, pool.body).toBe(200);
  });
  afterAll(async () => {
    setSessionHosting(t.built.services, null);
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  async function call<T>(method: string, url: string, body?: unknown): Promise<T> {
    const response = await t.request(method, url, { token: TOKEN, ...(body === undefined ? {} : { body }) });
    expect(response.statusCode, response.body).toBe(200);
    return response.json<T>();
  }

  it('sends the reply as it stands in one head, then only what comes after', async () => {
    const project = await call<{ id: string }>('POST', '/v1/code/projects', {
      name: 'Reattach',
      source: { kind: 'empty' },
    });
    const session = await call<CodeSession>('POST', `/v1/code/projects/${project.id}/sessions`, {
      toolHost: 'server',
      permissionMode: 'ask',
    });
    const replyId = randomUUID();
    const url = `/v1/code/sessions/${session.id}/messages`;
    const reached = new Promise<void>((resolve) => {
      midSentence = resolve;
    });
    const original = t.request('POST', url, {
      token: TOKEN,
      body: { clientMessageId: randomUUID(), assistantClientMessageId: replyId, content: 'Is the build green?' },
    });
    await reached;

    // The re-attach reads what the run recorded; the model finishes once it has (or after a while, on a server that
    // never reads it so).
    const live = liveTurnsOf(t.built.services);
    const read = live.snapshot.bind(live);
    let taken: () => void = () => undefined;
    const snapshotTaken = new Promise<void>((resolve) => {
      taken = resolve;
    });
    const spy = vi.spyOn(live, 'snapshot').mockImplementation(async (...args) => {
      const events = await read(...args);
      taken();
      return events;
    });
    const reattach = t.request('POST', url, {
      token: TOKEN,
      body: {
        clientMessageId: `${replyId}:reattach`,
        assistantClientMessageId: replyId,
        content: '',
        liveActivity: true,
        snapshot: true,
      },
    });
    await Promise.race([snapshotTaken, new Promise((resolve) => setTimeout(resolve, 3_000))]);
    release();
    const [first, again] = await Promise.all([original, reattach]);
    spy.mockRestore();
    expect(first.statusCode, first.body).toBe(200);
    expect(again.statusCode, again.body).toBe(200);
    const whole = eventsOf(first.body);
    const events = eventsOf(again.body);

    // ONE head with the reply so far: the first call's whole reasoning, its words, the call and its result, the open
    // sentence's words so far.
    const head = events[0];
    expect(head?.type).toBe('message.created');
    const parts = head?.type === 'message.created' ? (head.message.parts ?? []) : [];
    expect(parts.find((part) => part.type === 'thinking')?.text).toBe(REASONING);
    expect(parts.some((part) => part.type === 'tool_call')).toBe(true);
    expect(parts.some((part) => part.type === 'tool_result')).toBe(true);
    const texts = parts.flatMap((part) => (part.type === 'text' ? [part.text] : []));
    expect(texts[0]).toBe(OPENING);
    expect(texts.at(-1)?.endsWith(BEFORE)).toBe(true);
    expect(head?.type === 'message.created' ? head.message.content : '').toContain(OPENING);

    // Then the open sentence's part again, whole so far, at its index: its words stream on into its document.
    const reopen = events[1];
    const openAt = parts.findLastIndex((part) => part.type === 'text');
    expect(reopen).toMatchObject({ type: 'message.part', index: openAt, part: { type: 'text' } });
    const opened = parts[openAt];
    expect(reopen?.type === 'message.part' && reopen.part.type === 'text' ? reopen.part.text : '').toBe(
      opened?.type === 'text' ? opened.text : null,
    );

    // Only what came after: none of the earlier reasoning or words is sent again.
    const later = events.slice(1);
    expect(later.some((event) => event.type === 'message.part' && event.part.type === 'thinking')).toBe(false);
    const deltas = later.flatMap((event) => (event.type === 'message.delta' ? [event.delta] : [])).join('');
    expect(deltas).toBe(AFTER);

    // Built up as a page builds it, it ends as the original stream ends.
    const end = events.at(-1);
    const ended = whole.at(-1);
    expect(end?.type).toBe('message.completed');
    expect(ended?.type).toBe('message.completed');
    const page = built(events);
    if (end?.type === 'message.completed' && ended?.type === 'message.completed') {
      expect(end.message.parts).toEqual(ended.message.parts);
      expect(page.parts).toEqual(ended.message.parts);
      expect(page.content).toBe(ended.message.content);
    }

    // Without `snapshot` (the hub relay's `resumeAfter: 0`) the events are still sent one by one from the first.
    const relay = await t.request('POST', url, {
      token: TOKEN,
      body: { clientMessageId: randomUUID(), assistantClientMessageId: replyId, content: '', resumeAfter: 0 },
    });
    expect(relay.statusCode, relay.body).toBe(200);
    const relayed = eventsOf(relay.body);
    const relayHead = relayed[0];
    expect(relayHead?.type === 'message.created' ? relayHead.message.parts : null).toEqual([]);
    const deltasOf = (stream: readonly StreamEvent[]): string =>
      stream.flatMap((event) => (event.type === 'message.delta' ? [event.delta] : [])).join('');
    expect(deltasOf(relayed)).toBe(deltasOf(whole));
  });
});
