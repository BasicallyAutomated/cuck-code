/**
 * The chat power endpoints on the MockBackend: models, rename / pin / delete, search, ratings, the branch table
 * (seeded versions, regenerate, edit, select) and the reasoning script's `message.part` events. Every served shape
 * also passes its HTTP schema (the real backend's contract).
 */
import { afterEach, describe, expect, it } from 'vitest';
import type { Id, StreamLifecycleEvent, StreamOutcome } from '../../../../src/api/contract/index.ts';
import type { StreamStartParams } from '../../../../src/api/protocol.ts';
import {
  conversationSchema,
  listModelsResultSchema,
  selectMessageVersionResultSchema,
  streamEventSchema,
} from '../../../../src/api/worker/http/chat.ts';
import { CANVAS_REPLY, MOCK_CONVERSATION_IDS, MOCK_MODELS, REASONING_REPLY } from '../../../../src/mocks/chat.mock.ts';
import { backend, ctx, data, disposeMockBackends, failure, walk } from '../../api/mock-harness.ts';

afterEach(() => {
  disposeMockBackends();
});

function events() {
  const seen: StreamLifecycleEvent[] = [];
  return { seen, ctx: { ...ctx(), onEvent: (event: StreamLifecycleEvent) => seen.push(event) } };
}

function send(conversationId: Id, modelId?: Id): StreamStartParams {
  return {
    streamId: `s-${conversationId}`,
    kind: 'send',
    conversationId,
    request: {
      clientMessageId: 'user-1',
      assistantClientMessageId: 'doc-1',
      content: 'Explain it briefly.',
      ...(modelId === undefined ? {} : { modelId }),
    },
  };
}

describe('models', () => {
  it('lists the models and the default', async () => {
    const api = backend();
    const result = await api.listModels(ctx());
    expect(listModelsResultSchema.parse(result)).toEqual(result);
    expect(result.models.map((model) => model.id)).toEqual(MOCK_MODELS.map((model) => model.id));
    expect(result.models.some((model) => !model.available)).toBe(true);
  });
});

describe('conversation actions and search', () => {
  it('renames and pins; pinned stays in the record, the title trims', async () => {
    const api = backend();
    const id = MOCK_CONVERSATION_IDS.welcome;
    const renamed = await api.updateConversation(id, { title: '  Release notes  ', pinned: true }, ctx());
    expect(conversationSchema.parse(renamed)).toEqual(renamed);
    expect(renamed).toMatchObject({ title: 'Release notes', pinned: true });
    await expect(api.getConversation(id, ctx())).resolves.toMatchObject({ title: 'Release notes', pinned: true });
    expect(await failure(api.updateConversation(id, { title: '   ' }, ctx()))).toEqual(
      data.endpoints.updateConversation.error.error,
    );
  });

  it('deletes a conversation with its thread', async () => {
    const api = backend();
    const id = MOCK_CONVERSATION_IDS.longAnswer;
    await expect(api.deleteConversation(id, ctx())).resolves.toEqual({ id });
    expect(await failure(api.getConversation(id, ctx()))).toEqual(data.errors.conversationNotFound.error);
    const all = await walk((query) => api.listConversations(query, ctx()));
    expect(all.some((summary) => summary.id === id)).toBe(false);
  });

  it('filters the list by every search word (title or preview), and pages the result', async () => {
    const api = backend();
    const matches = await walk((query) => api.listConversations({ ...query, q: 'swallows MIGRATE' }, ctx()), 1);
    expect(matches.map((summary) => summary.id)).toEqual([MOCK_CONVERSATION_IDS.research]);
    const none = await api.listConversations({ limit: 10, q: 'zzz-nothing' }, ctx());
    expect(none.data).toEqual([]);
  });
});

describe('ratings', () => {
  it('stores a rating on the message (a reason only with thumbs down) and clears it', async () => {
    const api = backend();
    const id = MOCK_CONVERSATION_IDS.welcome;
    const reply = (await api.listMessages(id, { limit: 10 }, ctx())).data.at(-1);
    if (!reply) throw new Error('no reply');
    await expect(api.setMessageFeedback(id, reply.id, { value: 'up', reason: 'inaccurate' }, ctx())).resolves.toEqual({
      messageId: reply.id,
      value: 'up',
      reason: null,
    });
    await api.setMessageFeedback(id, reply.id, { value: 'down', reason: 'inaccurate' }, ctx());
    let stored = (await api.listMessages(id, { limit: 10 }, ctx())).data.at(-1);
    expect(stored?.feedback).toEqual({ value: 'down', reason: 'inaccurate' });
    await api.setMessageFeedback(id, reply.id, { value: null }, ctx());
    stored = (await api.listMessages(id, { limit: 10 }, ctx())).data.at(-1);
    expect(stored?.feedback).toBeUndefined();
  });
});

describe('versions', () => {
  it('serves the seeded third version and swaps in the others', async () => {
    const api = backend();
    const id = MOCK_CONVERSATION_IDS.versions;
    const [, reply] = (await api.listMessages(id, { limit: 10 }, ctx())).data;
    expect(reply?.versions).toEqual({ ids: [`${id}-m2-v0`, `${id}-m2-v1`, `${id}-m2`], index: 2 });
    const first = await api.selectMessageVersion(id, `${id}-m2-v0`, ctx());
    expect(selectMessageVersionResultSchema.parse(first)).toEqual(first);
    expect(first.messages[0]?.content).toContain('Drift');
    expect(first.messages[0]?.versions?.index).toBe(0);
    const [, now] = (await api.listMessages(id, { limit: 10 }, ctx())).data;
    expect(now?.id).toBe(`${id}-m2-v0`);
    expect(await failure(api.selectMessageVersion(id, 'nope', ctx()))).toEqual(data.errors.messageNotFound.error);
  });

  it('edit: the edited copy is a new version of the user message, the reply after it a new path', async () => {
    const api = backend();
    const id = MOCK_CONVERSATION_IDS.research;
    const { seen, ctx: streamCtx } = events();
    const outcome = await api.startStream(
      {
        streamId: 'edit-1',
        kind: 'edit',
        conversationId: id,
        messageId: `${id}-m1`,
        request: { clientMessageId: 'user-edit', assistantClientMessageId: 'doc-edit', content: 'Only the route.' },
      },
      streamCtx,
    );
    expect(outcome.kind).toBe('completed');
    const accepted = seen.find((event) => event.type === 'message.accepted');
    expect(accepted).toMatchObject({
      message: { content: 'Only the route.', position: 1, versions: { index: 1 }, clientMessageId: 'user-edit' },
    });
    const thread = (await api.listMessages(id, { limit: 10 }, ctx())).data;
    expect(thread.map((message) => message.position)).toEqual([1, 2]);
    // Back to the original: its whole path (4 messages) returns.
    const back = await api.selectMessageVersion(id, `${id}-m1`, ctx());
    expect(back.messages).toHaveLength(4);
    expect(back.messageCount).toBe(4);
    expect(
      await failure(
        api.startStream(
          { ...send(id), kind: 'edit', messageId: `${id}-m2`, streamId: 'edit-2' } as StreamStartParams,
          streamCtx,
        ),
      ),
    ).toEqual(data.errors.notEditable.error);
  });
});

describe('reasoning replies', () => {
  it('a reasoning model streams its thinking, a tool call and citations as parts; the reply keeps them', async () => {
    const api = backend();
    const conversation = await api.createConversation({}, ctx());
    const { seen, ctx: streamCtx } = events();
    const outcome = await api.startStream(send(conversation.id, 'kestrel-2'), streamCtx);
    for (const event of seen) expect(streamEventSchema.parse(event)).toEqual(event);
    const parts = seen.flatMap((event) => (event.type === 'message.part' ? [event.part.type] : []));
    expect(parts).toEqual([
      'thinking',
      'thinking',
      'thinking',
      'thinking',
      'tool_call',
      'tool_result',
      'citation',
      'citation',
    ]);
    if (outcome.kind !== 'completed') throw new Error('completes');
    expect(outcome.message.model).toBe('kestrel-2');
    expect(outcome.message.parts?.map((part) => part.type)).toEqual([
      'thinking',
      'tool_call',
      'tool_result',
      'citation',
      'citation',
      'text',
    ]);
    expect(outcome.message.content).toBe(REASONING_REPLY.text.replace('{appName}', 'Brandname'));
  });

  it('the default model streams text only', async () => {
    const api = backend();
    const conversation = await api.createConversation({}, ctx());
    const { seen, ctx: streamCtx } = events();
    const outcome = await api.startStream(send(conversation.id), streamCtx);
    expect(seen.some((event) => event.type === 'message.part')).toBe(false);
    expect(outcome.kind === 'completed' ? outcome.message.parts : 'none').toBeUndefined();
  });
});

describe('the chat canvas replies', () => {
  function ask(conversationId: Id, content: string, at: number, documentId?: Id): StreamStartParams {
    return {
      streamId: `canvas-${String(at)}`,
      kind: 'send',
      conversationId,
      request: {
        clientMessageId: `user-${String(at)}`,
        assistantClientMessageId: `reply-${String(at)}`,
        content,
        ...(documentId === undefined ? {} : { documentId }),
      },
    };
  }

  const documentPart = (outcome: StreamOutcome) => {
    const message = outcome.kind === 'error' ? outcome.partial : outcome.message;
    const part = message?.parts?.find((candidate) => candidate.type === 'document');
    if (part?.type !== 'document') throw new Error('no document part');
    return part;
  };

  it('a draft writes a document; asking to shorten the one in context adds a version', async () => {
    const api = backend();
    const conversation = await api.createConversation({}, ctx());
    const { seen, ctx: streamCtx } = events();
    const drafted = await api.startStream(ask(conversation.id, 'Draft a launch plan', 1), streamCtx);
    for (const event of seen) expect(streamEventSchema.parse(event)).toEqual(event);
    const created = documentPart(drafted);
    expect(created).toMatchObject({ action: 'created', title: CANVAS_REPLY.title, version: 1 });
    expect(created.documentId).not.toBe(CANVAS_REPLY.templateDocumentId);
    // The streamed part and the terminal message's part name the same document.
    expect(seen.find((event) => event.type === 'message.part')).toMatchObject({ part: created });
    await expect(api.getDocument(created.documentId, ctx())).resolves.toMatchObject({ body: CANVAS_REPLY.body });

    // The user saves once (version 2), then asks for a shorter one.
    await api.updateDocument(created.documentId, { body: 'Mine', version: 1 }, ctx());
    const shortened = await api.startStream(
      ask(conversation.id, 'Make it shorter', 2, created.documentId),
      events().ctx,
    );
    expect(documentPart(shortened)).toMatchObject({ action: 'edited', documentId: created.documentId, version: 3 });
    await expect(api.getDocument(created.documentId, ctx())).resolves.toMatchObject({
      body: CANVAS_REPLY.shorterBody,
      version: 3,
    });
    // Every version stays readable.
    await expect(api.getDocumentVersion(created.documentId, 1, ctx())).resolves.toMatchObject({
      body: CANVAS_REPLY.body,
    });
    await expect(api.getDocumentVersion(created.documentId, 2, ctx())).resolves.toMatchObject({ body: 'Mine' });
    // The version list says who wrote each: the canvas steps through the assistant's, however old the reply.
    const listed = await api.listDocumentVersions(created.documentId, ctx());
    expect(listed.documentId).toBe(created.documentId);
    expect(listed.items.map(({ version, author, action }) => ({ version, author, action }))).toEqual([
      { version: 1, author: 'assistant', action: 'created' },
      { version: 2, author: 'user', action: undefined },
      { version: 3, author: 'assistant', action: 'edited' },
    ]);
    expect(listed.items[2]?.summary).toBe(documentPart(shortened).summary);
  });

  it('shorter with no document in context, or anything else, is an ordinary reply', async () => {
    const api = backend();
    const conversation = await api.createConversation({}, ctx());
    for (const [at, content] of ['Make it shorter', 'Explain it briefly.'].entries()) {
      const outcome = await api.startStream(ask(conversation.id, content, at + 10), events().ctx);
      const parts = outcome.kind === 'error' ? undefined : outcome.message.parts;
      expect(parts?.some((part) => part.type === 'document') ?? false).toBe(false);
    }
  });
});
